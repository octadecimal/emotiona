//! The one client for requests the service sends: to a member's model provider
//! and to the owner's worker.

use axum::{body::Bytes, http};
use emotiona_contract::chat::REPLY_BYTES;
use http_body_util::{BodyExt as _, Full, LengthLimitError, Limited};
use hyper_rustls::{HttpsConnector, HttpsConnectorBuilder};
use hyper_util::{
    client::legacy::{Client, connect::HttpConnector},
    rt::{TokioExecutor, TokioTimer},
};
use rustls::{ClientConfig, RootCertStore, crypto::CryptoProvider};
use std::{io, sync::Arc, time::Duration};
use tokio::sync::Semaphore;

/// Requests under way at once. The chat's own limits stay below it.
const CONNECTIONS: usize = 16;
/// Connections kept open to one host for the next request.
const IDLE_PER_HOST: usize = 2;
const IDLE_TIME: Duration = Duration::from_secs(30);

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum OutboundError {
    /// No connection was made: the address, the network or the certificate.
    Unreachable,
    /// The reply is over the size limit.
    ReplyTooLarge,
    /// The connection broke before the reply was whole.
    Broken,
}

/// *ring* builds on every host we use with only a C compiler. rustls marks it
/// deprecated for lacking post-quantum key exchange, which these requests do
/// not need; aws-lc-rs would add a much longer native build.
#[expect(deprecated, reason = "see above")]
fn provider() -> Arc<CryptoProvider> {
    Arc::new(rustls::crypto::ring::default_provider())
}

/// Plain `http` is for the owner's worker on the tailnet; everything else is
/// `https`, checked against the system's certificates. It follows no redirect,
/// uses no proxy and stops reading a reply over [`REPLY_BYTES`], or over the
/// limit its caller gives.
#[derive(Debug)]
pub(crate) struct Outbound {
    client: Client<HttpsConnector<HttpConnector>, Full<Bytes>>,
    connections: Semaphore,
}

impl Outbound {
    /// `connect` is how long to wait for a connection.
    pub(crate) fn new(connect: Duration) -> io::Result<Self> {
        let mut roots = RootCertStore::empty();
        let found = rustls_native_certs::load_native_certs();
        if roots.add_parsable_certificates(found.certs).0 == 0 {
            return Err(io::Error::other("the system has no root certificates"));
        }
        Ok(Self::with_roots(roots, connect, CONNECTIONS))
    }

    fn with_roots(roots: RootCertStore, connect: Duration, connections: usize) -> Self {
        let tls = ClientConfig::builder_with_provider(provider())
            .with_safe_default_protocol_versions()
            .expect("ring supports the default protocol versions")
            .with_root_certificates(roots)
            .with_no_client_auth();
        let mut tcp = HttpConnector::new();
        tcp.set_connect_timeout(Some(connect));
        tcp.enforce_http(false);
        let connector = HttpsConnectorBuilder::new()
            .with_tls_config(tls)
            .https_or_http()
            .enable_http1()
            .wrap_connector(tcp);
        let client = Client::builder(TokioExecutor::new())
            .pool_timer(TokioTimer::new())
            .pool_idle_timeout(IDLE_TIME)
            .pool_max_idle_per_host(IDLE_PER_HOST)
            .build(connector);
        Self {
            client,
            connections: Semaphore::new(connections),
        }
    }

    /// Sends one request and reads the whole reply, whatever its status. It
    /// has no time limit of its own: dropping the future ends the request.
    pub(crate) async fn send(
        &self,
        request: http::Request<Full<Bytes>>,
    ) -> Result<http::Response<Bytes>, OutboundError> {
        self.send_within(request, REPLY_BYTES).await
    }

    /// As [`Self::send`], for a reply of at most `limit` bytes.
    pub(crate) async fn send_within(
        &self,
        request: http::Request<Full<Bytes>>,
        limit: usize,
    ) -> Result<http::Response<Bytes>, OutboundError> {
        let _connection = self
            .connections
            .acquire()
            .await
            .expect("the semaphore is never closed");
        let response = self.client.request(request).await.map_err(|error| {
            if error.is_connect() {
                OutboundError::Unreachable
            } else {
                OutboundError::Broken
            }
        })?;
        let (head, body) = response.into_parts();
        let body = Limited::new(body, limit).collect().await.map_err(|error| {
            if error.is::<LengthLimitError>() {
                OutboundError::ReplyTooLarge
            } else {
                OutboundError::Broken
            }
        })?;
        Ok(http::Response::from_parts(head, body.to_bytes()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::{Request, StatusCode};
    use rustls::pki_types::PrivatePkcs8KeyDer;
    use tokio::{
        io::{AsyncReadExt as _, AsyncWriteExt as _},
        net::{TcpListener, TcpStream},
        sync::mpsc,
        time::timeout,
    };
    use tokio_rustls::TlsAcceptor;

    const WAIT: Duration = Duration::from_secs(10);

    async fn listen() -> (TcpListener, String) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap().to_string();
        (listener, address)
    }

    /// Reads one request's head, which is all these requests have.
    async fn read_head(stream: &mut (impl tokio::io::AsyncRead + Unpin)) {
        let mut head = Vec::new();
        while !head.ends_with(b"\r\n\r\n") {
            head.push(stream.read_u8().await.unwrap());
        }
    }

    /// A stand-in that answers every connection with `response` and closes.
    async fn answering(response: Vec<u8>) -> String {
        let (listener, address) = listen().await;
        tokio::spawn(async move {
            loop {
                let (mut stream, _) = listener.accept().await.unwrap();
                read_head(&mut stream).await;
                // The client may leave before the whole reply is written.
                let _ = stream.write_all(&response).await;
                let _ = stream.shutdown().await;
            }
        });
        address
    }

    fn response(body: &[u8]) -> Vec<u8> {
        let mut bytes = format!(
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        )
        .into_bytes();
        bytes.extend_from_slice(body);
        bytes
    }

    fn request(url: String) -> Request<Full<Bytes>> {
        Request::get(url).body(Full::default()).unwrap()
    }

    async fn get(
        client: &Outbound,
        url: String,
    ) -> Result<axum::http::Response<Bytes>, OutboundError> {
        timeout(WAIT, client.send(request(url))).await.unwrap()
    }

    fn client() -> Outbound {
        Outbound::new(Duration::from_secs(5)).unwrap()
    }

    #[tokio::test]
    async fn a_reply_at_the_limit_arrives_and_one_byte_more_is_refused() {
        let fits = answering(response(&vec![b'a'; REPLY_BYTES])).await;
        let reply = get(&client(), format!("http://{fits}/")).await.unwrap();
        assert_eq!(reply.status(), StatusCode::OK);
        assert_eq!(reply.body().len(), REPLY_BYTES);

        let over = answering(response(&vec![b'a'; REPLY_BYTES + 1])).await;
        assert_eq!(
            get(&client(), format!("http://{over}/")).await.unwrap_err(),
            OutboundError::ReplyTooLarge
        );
    }

    /// The limit applies while reading: a reply with no end still ends.
    #[tokio::test]
    async fn an_endless_reply_is_stopped_while_it_arrives() {
        let (listener, address) = listen().await;
        tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            read_head(&mut stream).await;
            stream
                .write_all(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n")
                .await
                .unwrap();
            let chunk = [b"1000\r\n".as_slice(), &[b'a'; 4096], b"\r\n"].concat();
            while stream.write_all(&chunk).await.is_ok() {}
        });
        assert_eq!(
            get(&client(), format!("http://{address}/"))
                .await
                .unwrap_err(),
            OutboundError::ReplyTooLarge
        );
    }

    #[tokio::test]
    async fn a_redirect_is_returned_and_never_followed() {
        let (target, other) = listen().await;
        let address = answering(
            format!(
                "HTTP/1.1 302 Found\r\nLocation: http://{other}/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            )
            .into_bytes(),
        )
        .await;
        let reply = get(&client(), format!("http://{address}/")).await.unwrap();
        assert_eq!(reply.status(), StatusCode::FOUND);
        assert!(
            timeout(Duration::from_millis(200), target.accept())
                .await
                .is_err()
        );
    }

    #[tokio::test]
    async fn a_certificate_no_root_vouches_for_is_refused() {
        let signed = rcgen::generate_simple_self_signed(["localhost".to_owned()]).unwrap();
        let certificate = signed.cert.der().clone();
        let server = rustls::ServerConfig::builder_with_provider(provider())
            .with_safe_default_protocol_versions()
            .unwrap()
            .with_no_client_auth()
            .with_single_cert(
                vec![certificate.clone()],
                PrivatePkcs8KeyDer::from(signed.signing_key.serialize_der()).into(),
            )
            .unwrap();
        let acceptor = TlsAcceptor::from(Arc::new(server));
        let (listener, address) = listen().await;
        tokio::spawn(async move {
            loop {
                let (stream, _) = listener.accept().await.unwrap();
                let acceptor = acceptor.clone();
                tokio::spawn(async move {
                    let Ok(mut stream) = acceptor.accept(stream).await else {
                        return;
                    };
                    read_head(&mut stream).await;
                    stream.write_all(&response(b"trusted")).await.unwrap();
                    let _ = stream.shutdown().await;
                });
            }
        });
        let url = format!("https://localhost:{}/", address.rsplit(':').next().unwrap());

        assert_eq!(
            get(&client(), url.clone()).await.unwrap_err(),
            OutboundError::Unreachable
        );
        let mut roots = RootCertStore::empty();
        roots.add(certificate).unwrap();
        let trusting = Outbound::with_roots(roots, Duration::from_secs(5), 1);
        assert_eq!(
            get(&trusting, url).await.unwrap().body().as_ref(),
            b"trusted"
        );
    }

    #[tokio::test]
    async fn requests_over_the_connection_limit_wait_their_turn() {
        let (listener, address) = listen().await;
        let (accepted, mut connections) = mpsc::unbounded_channel::<TcpStream>();
        tokio::spawn(async move {
            loop {
                let (mut stream, _) = listener.accept().await.unwrap();
                read_head(&mut stream).await;
                accepted.send(stream).unwrap();
            }
        });
        let client = Arc::new(Outbound::with_roots(
            RootCertStore::empty(),
            Duration::from_secs(5),
            1,
        ));
        let send = || {
            let (client, url) = (client.clone(), format!("http://{address}/"));
            tokio::spawn(async move { client.send(request(url)).await })
        };
        let first = send();
        let mut held = timeout(WAIT, connections.recv()).await.unwrap().unwrap();
        let second = send();
        assert!(
            timeout(Duration::from_millis(200), connections.recv())
                .await
                .is_err()
        );
        held.write_all(&response(b"one")).await.unwrap();
        assert!(timeout(WAIT, first).await.unwrap().unwrap().is_ok());
        let mut next = timeout(WAIT, connections.recv()).await.unwrap().unwrap();
        next.write_all(&response(b"two")).await.unwrap();
        assert!(timeout(WAIT, second).await.unwrap().unwrap().is_ok());
    }

    #[tokio::test]
    async fn nothing_listening_is_unreachable() {
        let (listener, address) = listen().await;
        drop(listener);
        assert_eq!(
            get(&client(), format!("http://{address}/"))
                .await
                .unwrap_err(),
            OutboundError::Unreachable
        );
    }
}
