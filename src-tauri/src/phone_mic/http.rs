use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

const MAX_HEAD_BYTES: usize = 8 * 1024;
const MAX_HEADERS: usize = 32;

pub const WORKLET_JS: &str = include_str!("page/worklet.js");
/// The phone page is the `phone.html` entry of the app's own frontend build.
pub const PAGE_PATH: &str = "phone.html";
const MAX_ASSET_NAME: usize = 128;

const SECURITY_HEADERS: &str = "X-Content-Type-Options: nosniff\r\n\
Referrer-Policy: no-referrer\r\n\
Content-Security-Policy: default-src 'self'; img-src 'self' data: blob:; connect-src 'self' wss:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; object-src 'none'; frame-ancestors 'none'\r\n";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Caching {
    Never,
    /// Build output with a content hash in its name.
    Forever,
    Day,
}

impl Caching {
    fn header(self) -> &'static str {
        match self {
            Self::Never => "no-store",
            Self::Forever => "public, max-age=31536000, immutable",
            Self::Day => "max-age=86400",
        }
    }
}

pub const LIBRARY_ART_PREFIX: &str = "library-";

#[derive(Debug, PartialEq, Eq)]
pub enum Route {
    Worklet,
    /// A file of the frontend build: the page or one of `assets/`.
    Page {
        path: String,
    },
    /// Cover art by the key a streaming listing carries, or `library-<hash>`.
    Art {
        key: String,
    },
    WebSocket {
        key: String,
    },
    NotFound,
}

fn asset_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= MAX_ASSET_NAME
        && !name.starts_with('.')
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
}

/// A streaming art key is a SHA-256; a library one names the song.
fn art_key(key: &str) -> bool {
    match key.strip_prefix(LIBRARY_ART_PREFIX) {
        Some(hash) => {
            !hash.is_empty()
                && hash.len() <= MAX_ASSET_NAME
                && hash.bytes().all(|b| b.is_ascii_alphanumeric())
        }
        None => key.len() == 64 && key.bytes().all(|b| b.is_ascii_hexdigit()),
    }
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
    if let Some(name) = path.strip_prefix("/assets/") {
        return Ok(if asset_name(name) {
            Route::Page {
                path: format!("assets/{name}"),
            }
        } else {
            Route::NotFound
        });
    }
    if let Some(key) = path.strip_prefix("/art/") {
        return Ok(if art_key(key) {
            Route::Art {
                key: key.to_owned(),
            }
        } else {
            Route::NotFound
        });
    }
    Ok(match path {
        "/" | "/index.html" => Route::Page {
            path: PAGE_PATH.to_owned(),
        },
        "/worklet.js" => Route::Worklet,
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

pub async fn write_body<S: AsyncWrite + Unpin>(
    stream: &mut S,
    content_type: &str,
    body: &[u8],
    caching: Caching,
) -> std::io::Result<()> {
    let head = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: {}\r\n{SECURITY_HEADERS}Connection: close\r\n\r\n",
        body.len(),
        caching.header()
    );
    stream.write_all(head.as_bytes()).await?;
    stream.write_all(body).await?;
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
    fn serves_the_page_its_build_files_and_art() {
        let route = |path: &str| {
            parse_route(format!("GET {path} HTTP/1.1\r\nHost: a\r\n\r\n").as_bytes()).unwrap()
        };
        let page = |path: &str| Route::Page {
            path: path.to_owned(),
        };
        assert_eq!(route("/"), page("phone.html"));
        assert_eq!(route("/index.html?x=1"), page("phone.html"));
        assert_eq!(route("/assets/phone-Ab_1.js"), page("assets/phone-Ab_1.js"));
        assert_eq!(route("/worklet.js"), Route::Worklet);
        let key = "a".repeat(64);
        assert_eq!(route(&format!("/art/{key}")), Route::Art { key });
        let key = "library-a1b2".to_owned();
        assert_eq!(route(&format!("/art/{key}")), Route::Art { key });
        for bad in [
            "/assets/",
            "/assets/../x.js",
            "/assets/a/b.js",
            "/assets/.hidden",
            "/art/abc",
            "/art/library-",
            "/art/library-..",
            "/app.js",
        ] {
            assert_eq!(route(bad), Route::NotFound, "{bad}");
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
