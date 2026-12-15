use std::{
    env, io,
    net::{IpAddr, Ipv4Addr, SocketAddr},
};
use tokio::net::TcpListener;

const DEFAULT_ADDR: SocketAddr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 8080);

fn configured_address(value: Result<String, env::VarError>) -> io::Result<SocketAddr> {
    match value {
        Ok(address) => address.parse().map_err(|error| {
            io::Error::new(
                io::ErrorKind::InvalidInput,
                format!("invalid EMOTIONA_ADDR: {error}"),
            )
        }),
        Err(env::VarError::NotPresent) => Ok(DEFAULT_ADDR),
        Err(error) => Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("invalid EMOTIONA_ADDR: {error}"),
        )),
    }
}

#[tokio::main]
async fn main() -> io::Result<()> {
    let address = configured_address(env::var("EMOTIONA_ADDR"))?;
    let listener = TcpListener::bind(address).await?;
    eprintln!("Emotiona API listening on {}", listener.local_addr()?);
    axum::serve(listener, emotiona_api::router()).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_socket_addresses_and_rejects_invalid_overrides() {
        assert_eq!(
            configured_address(Err(env::VarError::NotPresent))
                .unwrap()
                .to_string(),
            "127.0.0.1:8080"
        );
        assert_eq!(
            configured_address(Ok("[::1]:8081".into()))
                .unwrap()
                .to_string(),
            "[::1]:8081"
        );
        for address in ["", "localhost:8080", "127.0.0.1", "127.0.0.1:65536"] {
            assert_eq!(
                configured_address(Ok(address.into())).unwrap_err().kind(),
                io::ErrorKind::InvalidInput
            );
        }
    }
}
