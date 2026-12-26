//! A program of its own, not a module of `suite`: these tests give the service a fixed time
//! to accept a request before they signal it, and other tests could slow it down.
#![cfg(unix)]

mod common;

use serde_json::Value;
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::{SocketAddr, TcpStream},
    process::{Child, Command, ExitStatus, Stdio},
    sync::{Arc, Mutex, mpsc},
    thread,
    time::{Duration, Instant},
};

const STUDY: &str = include_str!("../../../../docs/emotiona/solar-ridge/service/study.json");
const STEP: Duration = Duration::from_millis(25);

/// A running service. The process is killed if a test fails before it exits.
struct Server {
    _data: tempfile::TempDir,
    /// `Cookie` header value of a signed-in member.
    cookie: String,
    child: Child,
    address: SocketAddr,
    stderr: Arc<Mutex<String>>,
}

impl Server {
    fn start(drain_seconds: u32) -> Self {
        let data = tempfile::tempdir().unwrap();
        // Sessions live in the database, so this cookie works on the service.
        let cookie = {
            let auth = common::member_auth(data.path());
            tokio::runtime::Builder::new_current_thread()
                .build()
                .unwrap()
                .block_on(common::sign_in(
                    emotiona_api::app(emotiona_api::Config::new(auth)),
                    common::MEMBER,
                    common::PASSWORD,
                ))
        };
        let mut child = Command::new(env!("CARGO_BIN_EXE_emotiona-api"))
            .env("EMOTIONA_ADDR", "127.0.0.1:0")
            .env("EMOTIONA_DATA_DIR", data.path())
            .env("EMOTIONA_DRAIN_SECONDS", drain_seconds.to_string())
            .env_remove("EMOTIONA_STATIC_DIR")
            .env_remove("EMOTIONA_MAX_RUNS")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let stderr = Arc::new(Mutex::new(String::new()));
        let (found, listening) = mpsc::channel();
        let (pipe, log) = (child.stderr.take().unwrap(), stderr.clone());
        thread::spawn(move || {
            for line in BufReader::new(pipe).lines().map_while(Result::ok) {
                if let Some(rest) = line.split("listening on ").nth(1) {
                    let _ = found.send(rest.split_whitespace().next().unwrap().to_owned());
                }
                let mut log = log.lock().unwrap();
                log.push_str(&line);
                log.push('\n');
            }
        });
        let mut server = Self {
            _data: data,
            cookie,
            child,
            address: "127.0.0.1:0".parse().unwrap(),
            stderr,
        };
        let address = listening
            .recv_timeout(Duration::from_secs(20))
            .expect("the service never reported its address");
        server.address = address.parse().unwrap();
        server
    }

    fn signal(&self, name: &str) {
        let status = Command::new("kill")
            .args([name, &self.child.id().to_string()])
            .status()
            .unwrap();
        assert!(status.success(), "kill {name} failed");
    }

    fn wait_for_exit(&mut self, limit: Duration) -> ExitStatus {
        let start = Instant::now();
        loop {
            if let Some(status) = self.child.try_wait().unwrap() {
                return status;
            }
            assert!(
                start.elapsed() < limit,
                "the service kept running for {limit:?}; stderr:\n{}",
                self.log()
            );
            thread::sleep(STEP);
        }
    }

    /// Everything written to stderr so far, after giving the reader a moment to catch up.
    fn log(&self) -> String {
        thread::sleep(Duration::from_millis(100));
        self.stderr.lock().unwrap().clone()
    }

    fn connect(&self) -> std::io::Result<TcpStream> {
        connect(self.address)
    }
}

fn connect(address: SocketAddr) -> std::io::Result<TcpStream> {
    let stream = TcpStream::connect_timeout(&address, Duration::from_secs(2))?;
    stream.set_read_timeout(Some(Duration::from_secs(30)))?;
    stream.set_write_timeout(Some(Duration::from_secs(5)))?;
    Ok(stream)
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// The study's `initial` request: the largest run the contract allows.
fn run_body() -> String {
    let study: Vec<Value> = serde_json::from_str(STUDY).unwrap();
    study
        .iter()
        .find(|case| case["name"] == "initial")
        .expect("study.json has an initial case")["request"]["body"]
        .to_string()
}

fn run_headers(cookie: &str, body_length: usize) -> String {
    format!(
        "POST /api/v1/runs HTTP/1.1\r\nHost: localhost\r\nOrigin: http://localhost\r\n\
         Cookie: {cookie}\r\nConnection: close\r\n\
         Content-Type: application/json\r\nContent-Length: {body_length}\r\n\r\n"
    )
}

/// Reads the whole response until the server closes the connection.
fn read_response(mut stream: TcpStream) -> (String, Vec<u8>) {
    let mut raw = Vec::new();
    stream.read_to_end(&mut raw).unwrap();
    let split = raw
        .windows(4)
        .position(|window| window == b"\r\n\r\n")
        .expect("response has headers");
    let head = String::from_utf8(raw[..split].to_vec()).unwrap();
    (head, raw[split + 4..].to_vec())
}

#[test]
fn sigterm_lets_an_in_flight_run_finish_and_exits_cleanly() {
    let mut server = Server::start(20);
    // The request is in flight but unfinished: the body arrives after the signal.
    let body = run_body();
    let (first, rest) = body.split_at(body.len() / 2);
    let mut in_flight = server.connect().unwrap();
    in_flight
        .write_all(run_headers(&server.cookie, body.len()).as_bytes())
        .unwrap();
    in_flight.write_all(first.as_bytes()).unwrap();
    thread::sleep(Duration::from_millis(300));
    server.signal("-TERM");

    let start = Instant::now();
    loop {
        match server.connect() {
            Err(_) => break,
            Ok(_) => assert!(
                start.elapsed() < Duration::from_secs(5),
                "the service still accepts connections after SIGTERM"
            ),
        }
        thread::sleep(STEP);
    }

    in_flight.write_all(rest.as_bytes()).unwrap();
    let (head, body) = read_response(in_flight);
    assert!(head.starts_with("HTTP/1.1 200"), "{head}");
    let run: Value = serde_json::from_slice(&body).expect("the response body is complete JSON");
    assert_eq!(run["retained"]["count"], 100_000);

    let status = server.wait_for_exit(Duration::from_secs(20));
    assert_eq!(status.code(), Some(0), "stderr:\n{}", server.log());
    let log = server.log();
    assert!(log.contains("draining"), "{log}");
    assert!(!log.contains("drain timed out"), "{log}");
}

#[test]
fn a_stalled_request_makes_the_drain_time_out() {
    let mut server = Server::start(1);
    let mut stalled = server.connect().unwrap();
    stalled
        .write_all(
            format!(
                "POST /api/v1/runs HTTP/1.1\r\nHost: localhost\r\nOrigin: http://localhost\r\n\
                 Cookie: {}\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n",
                server.cookie
            )
            .as_bytes(),
        )
        .unwrap();
    thread::sleep(Duration::from_millis(300));

    let signalled = Instant::now();
    server.signal("-TERM");
    let status = server.wait_for_exit(Duration::from_secs(5));
    assert!(signalled.elapsed() >= Duration::from_millis(900));
    assert_eq!(status.code(), Some(1), "stderr:\n{}", server.log());
    let log = server.log();
    assert!(log.contains("draining"), "{log}");
    assert!(log.contains("drain timed out"), "{log}");
    drop(stalled);
}
