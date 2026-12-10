use super::{mic, pairing, remote};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::sync::watch;
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
use tokio_tungstenite::tungstenite::protocol::{CloseFrame, Role, WebSocketConfig};
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::WebSocketStream;

/// Bump when the page/socket contract changes; old pages are then refused
/// instead of playing noise.
pub const PROTOCOL_VERSION: u32 = 1;
const HELLO_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_MESSAGE_BYTES: usize = 64 * 1024;
const SAMPLE_RATES: std::ops::RangeInclusive<u32> = 8_000..=192_000;

pub type Socket<S> = WebSocketStream<S>;

/// Signals that end a session: the server stopped, or a new QR code was made.
pub struct Endings {
    pub stopped: watch::Receiver<bool>,
    pub renewed: watch::Receiver<u64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Hello {
    #[serde(rename = "type")]
    kind: String,
    version: u32,
    token: String,
    role: String,
    #[serde(default)]
    sample_rate: u32,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Refusal {
    Version,
    Token,
    Format,
    Busy,
    Off,
}

impl Refusal {
    fn reason(&self) -> &'static str {
        match self {
            Refusal::Version => "version",
            Refusal::Token => "token",
            Refusal::Format => "format",
            Refusal::Busy => "busy",
            Refusal::Off => "off",
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
enum Accepted {
    Mic { sample_rate: u32 },
    Remote,
}

fn check_hello(text: &str, token_ok: impl Fn(&str) -> bool) -> Result<Accepted, Refusal> {
    let hello: Hello = serde_json::from_str(text).map_err(|_| Refusal::Format)?;
    if hello.kind != "hello" {
        return Err(Refusal::Format);
    }
    if hello.version != PROTOCOL_VERSION {
        return Err(Refusal::Version);
    }
    if !token_ok(&hello.token) {
        return Err(Refusal::Token);
    }
    match hello.role.as_str() {
        "mic" if SAMPLE_RATES.contains(&hello.sample_rate) => Ok(Accepted::Mic {
            sample_rate: hello.sample_rate,
        }),
        "remote" => Ok(Accepted::Remote),
        _ => Err(Refusal::Format),
    }
}

pub async fn run<S>(stream: S, stopped: watch::Receiver<bool>, mut renewed: watch::Receiver<u64>)
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    let config = WebSocketConfig::default()
        .max_message_size(Some(MAX_MESSAGE_BYTES))
        .max_frame_size(Some(MAX_MESSAGE_BYTES));
    let mut socket = WebSocketStream::from_raw_socket(stream, Role::Server, Some(config)).await;
    renewed.mark_unchanged();
    let endings = Endings { stopped, renewed };

    let accepted = match tokio::time::timeout(HELLO_TIMEOUT, socket.next()).await {
        Ok(Some(Ok(Message::Text(text)))) => check_hello(&text, pairing::token_matches),
        _ => Err(Refusal::Format),
    };
    let result = match accepted {
        Ok(Accepted::Mic { sample_rate }) => mic::run(&mut socket, sample_rate, endings).await,
        Ok(Accepted::Remote) => remote::run(&mut socket, endings).await,
        Err(refusal) => Err(refusal),
    };
    match result {
        Ok(()) => close(&mut socket, CloseCode::Normal).await,
        Err(refusal) => refuse(&mut socket, refusal).await,
    }
}

pub async fn send_text<S>(socket: &mut Socket<S>, text: String) -> bool
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    socket.send(Message::text(text)).await.is_ok()
}

async fn refuse<S>(socket: &mut Socket<S>, refusal: Refusal)
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    let message = format!(r#"{{"type":"error","reason":"{}"}}"#, refusal.reason());
    send_text(socket, message).await;
    close(socket, CloseCode::Policy).await;
}

async fn close<S>(socket: &mut Socket<S>, code: CloseCode)
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    let frame = CloseFrame {
        code,
        reason: "".into(),
    };
    let _ = socket.close(Some(frame)).await;
}

#[cfg(test)]
mod tests {
    use super::{check_hello, Accepted, Refusal, PROTOCOL_VERSION};

    fn hello(version: u32, token: &str, role: &str, rate: u32) -> String {
        format!(
            r#"{{"type":"hello","version":{version},"token":"{token}","role":"{role}","sampleRate":{rate}}}"#
        )
    }

    #[test]
    fn hello_is_checked_for_version_token_role_and_rate() {
        let token = "secret";
        let ok = |candidate: &str| candidate == token;
        let v = PROTOCOL_VERSION;
        assert_eq!(
            check_hello(&hello(v, token, "mic", 48_000), ok),
            Ok(Accepted::Mic {
                sample_rate: 48_000
            })
        );
        assert_eq!(
            check_hello(&hello(v, token, "remote", 0), ok),
            Ok(Accepted::Remote)
        );
        assert_eq!(
            check_hello(&hello(v + 1, token, "mic", 48_000), ok),
            Err(Refusal::Version)
        );
        assert_eq!(
            check_hello(&hello(v, "wrong", "remote", 0), ok),
            Err(Refusal::Token)
        );
        assert_eq!(
            check_hello(&hello(v, token, "mic", 1_000_000), ok),
            Err(Refusal::Format)
        );
        assert_eq!(
            check_hello(&hello(v, token, "admin", 0), ok),
            Err(Refusal::Format)
        );
        assert_eq!(check_hello("not json", ok), Err(Refusal::Format));
    }
}
