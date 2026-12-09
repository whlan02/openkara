use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

const MAX_HEAD_BYTES: usize = 8 * 1024;
const MAX_HEADERS: usize = 32;

const INDEX_HTML: &str = include_str!("page/index.html");
const APP_JS: &str = include_str!("page/app.js");
const WORKLET_JS: &str = include_str!("page/worklet.js");

const SECURITY_HEADERS: &str = "Cache-Control: no-store\r\n\
X-Content-Type-Options: nosniff\r\n\
Referrer-Policy: no-referrer\r\n\
Content-Security-Policy: default-src 'self'; connect-src 'self' wss:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'\r\n";

#[derive(Debug, PartialEq, Eq)]
pub enum Route {
    Asset {
        content_type: &'static str,
        body: &'static str,
    },
    WebSocket {
        key: String,
    },
    NotFound,
}

/// Reads one request head. Only `GET` is served; there is no request body.
pub async fn read_route<S: AsyncRead + Unpin>(stream: &mut S) -> Result<Route, String> {
    let mut buffer = Vec::with_capacity(1024);
    let mut chunk = [0u8; 1024];
    loop {
        let read = stream
            .read(&mut chunk)
            .await
            .map_err(|e| format!("read failed: {e}"))?;
        if read == 0 {
            return Err("connection closed".to_owned());
        }
        buffer.extend_from_slice(&chunk[..read]);
        if buffer.windows(4).any(|window| window == b"\r\n\r\n") {
            return parse_route(&buffer);
        }
        if buffer.len() > MAX_HEAD_BYTES {
            return Err("request head is too large".to_owned());
        }
    }
}

fn parse_route(head: &[u8]) -> Result<Route, String> {
    let mut headers = [httparse::EMPTY_HEADER; MAX_HEADERS];
    let mut request = httparse::Request::new(&mut headers);
    request
        .parse(head)
        .map_err(|e| format!("bad request: {e}"))?;
    if request.method != Some("GET") {
        return Ok(Route::NotFound);
    }
    let path = request.path.unwrap_or("/");
    let path = path.split('?').next().unwrap_or(path);
    let header = |name: &str| {
        request
            .headers
            .iter()
            .find(|h| h.name.eq_ignore_ascii_case(name))
            .and_then(|h| std::str::from_utf8(h.value).ok())
    };
    Ok(match path {
        "/" | "/index.html" => Route::Asset {
            content_type: "text/html; charset=utf-8",
            body: INDEX_HTML,
        },
        "/app.js" => Route::Asset {
            content_type: "text/javascript; charset=utf-8",
            body: APP_JS,
        },
        "/worklet.js" => Route::Asset {
            content_type: "text/javascript; charset=utf-8",
            body: WORKLET_JS,
        },
        "/ws" => {
            let upgrade = header("upgrade").is_some_and(|v| v.eq_ignore_ascii_case("websocket"));
            match header("sec-websocket-key") {
                Some(key) if upgrade => Route::WebSocket {
                    key: key.trim().to_owned(),
                },
                _ => Route::NotFound,
            }
        }
        _ => Route::NotFound,
    })
}

pub async fn write_asset<S: AsyncWrite + Unpin>(
    stream: &mut S,
    content_type: &str,
    body: &str,
) -> std::io::Result<()> {
    let head = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\n{SECURITY_HEADERS}Connection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(head.as_bytes()).await?;
    stream.write_all(body.as_bytes()).await?;
    stream.flush().await
}

pub async fn write_not_found<S: AsyncWrite + Unpin>(stream: &mut S) -> std::io::Result<()> {
    stream
        .write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
        .await?;
    stream.flush().await
}

pub async fn write_upgrade<S: AsyncWrite + Unpin>(
    stream: &mut S,
    key: &str,
) -> std::io::Result<()> {
    let accept = tokio_tungstenite::tungstenite::handshake::derive_accept_key(key.as_bytes());
    let head = format!(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n"
    );
    stream.write_all(head.as_bytes()).await?;
    stream.flush().await
}

#[cfg(test)]
mod tests {
    use super::{parse_route, Route};

    #[test]
    fn serves_the_page_and_its_scripts() {
        for path in ["/", "/index.html?x=1", "/app.js", "/worklet.js"] {
            let head = format!("GET {path} HTTP/1.1\r\nHost: a\r\n\r\n");
            assert!(matches!(
                parse_route(head.as_bytes()).unwrap(),
                Route::Asset { .. }
            ));
        }
    }

    #[test]
    fn websocket_needs_upgrade_and_key() {
        let head = b"GET /ws HTTP/1.1\r\nHost: a\r\nUpgrade: WebSocket\r\nSec-WebSocket-Key: abc==\r\n\r\n";
        assert_eq!(
            parse_route(head).unwrap(),
            Route::WebSocket {
                key: "abc==".to_owned()
            }
        );
        let head = b"GET /ws HTTP/1.1\r\nHost: a\r\n\r\n";
        assert_eq!(parse_route(head).unwrap(), Route::NotFound);
    }

    #[test]
    fn other_paths_and_methods_are_not_found() {
        let head = b"POST / HTTP/1.1\r\nHost: a\r\n\r\n";
        assert_eq!(parse_route(head).unwrap(), Route::NotFound);
        let head = b"GET /../secret HTTP/1.1\r\nHost: a\r\n\r\n";
        assert_eq!(parse_route(head).unwrap(), Route::NotFound);
    }
}
