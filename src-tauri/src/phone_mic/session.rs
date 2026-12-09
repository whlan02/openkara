use super::pairing;
use crate::audio::mic::{Latency, MicBus};
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use std::sync::atomic::{AtomicBool, Ordering};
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

/// `MicRing` has one producer, so only one phone may sing at a time.
static PHONE_ACTIVE: AtomicBool = AtomicBool::new(false);

pub fn phone_connected() -> bool {
    PHONE_ACTIVE.load(Ordering::Acquire)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Hello {
    #[serde(rename = "type")]
    kind: String,
    version: u32,
    token: String,
    sample_rate: u32,
}

#[derive(Debug, PartialEq, Eq)]
enum Refusal {
    Version,
    Token,
    Format,
    Busy,
}

impl Refusal {
    fn reason(&self) -> &'static str {
        match self {
            Refusal::Version => "version",
            Refusal::Token => "token",
            Refusal::Format => "format",
            Refusal::Busy => "busy",
        }
    }
}

fn check_hello(text: &str, token_ok: impl Fn(&str) -> bool) -> Result<u32, Refusal> {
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
    if !SAMPLE_RATES.contains(&hello.sample_rate) {
        return Err(Refusal::Format);
    }
    Ok(hello.sample_rate)
}

/// Holds the single phone slot and the `MicBus` producer role.
struct ActivePhone {
    owner: u64,
}

impl ActivePhone {
    fn claim(sample_rate: u32) -> Option<Self> {
        PHONE_ACTIVE
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .ok()?;
        let owner = MicBus::global().attach_input(sample_rate, Latency::NETWORK);
        Some(Self { owner })
    }

    fn push_pcm(&self, bytes: &[u8]) {
        MicBus::global().push_input(self.owner, decode_pcm16(bytes));
    }
}

impl Drop for ActivePhone {
    fn drop(&mut self) {
        MicBus::global().detach_input(self.owner);
        PHONE_ACTIVE.store(false, Ordering::Release);
    }
}

fn decode_pcm16(bytes: &[u8]) -> impl Iterator<Item = f32> + '_ {
    bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| f32::from(i16::from_le_bytes(*pair)) / 32_768.0)
}

pub async fn run<S>(
    stream: S,
    mut stopped: watch::Receiver<bool>,
    mut renewed: watch::Receiver<u64>,
) where
    S: AsyncRead + AsyncWrite + Unpin,
{
    let config = WebSocketConfig::default()
        .max_message_size(Some(MAX_MESSAGE_BYTES))
        .max_frame_size(Some(MAX_MESSAGE_BYTES));
    let mut socket = WebSocketStream::from_raw_socket(stream, Role::Server, Some(config)).await;
    renewed.mark_unchanged();

    let phone = match tokio::time::timeout(HELLO_TIMEOUT, socket.next()).await {
        Ok(Some(Ok(Message::Text(text)))) => check_hello(&text, pairing::token_matches)
            .and_then(|rate| ActivePhone::claim(rate).ok_or(Refusal::Busy)),
        _ => Err(Refusal::Format),
    };
    let phone = match phone {
        Ok(phone) => phone,
        Err(refusal) => {
            let message = format!(r#"{{"type":"error","reason":"{}"}}"#, refusal.reason());
            let _ = socket.send(Message::text(message)).await;
            close(&mut socket, CloseCode::Policy).await;
            return;
        }
    };
    if socket
        .send(Message::text(r#"{"type":"ready"}"#))
        .await
        .is_err()
    {
        return;
    }
    tracing::info!("phone microphone is live");

    loop {
        tokio::select! {
            message = socket.next() => match message {
                Some(Ok(Message::Binary(bytes))) => phone.push_pcm(&bytes),
                Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                Some(Ok(_)) => {}
            },
            _ = renewed.changed() => {
                let _ = socket.send(Message::text(r#"{"type":"error","reason":"token"}"#)).await;
                break;
            }
            _ = stopped.changed() => break,
        }
    }
    drop(phone);
    close(&mut socket, CloseCode::Normal).await;
    tracing::info!("phone microphone disconnected");
}

async fn close<S>(socket: &mut WebSocketStream<S>, code: CloseCode)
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
    use super::{check_hello, decode_pcm16, Refusal, PROTOCOL_VERSION};

    fn hello(version: u32, token: &str, rate: u32) -> String {
        format!(r#"{{"type":"hello","version":{version},"token":"{token}","sampleRate":{rate}}}"#)
    }

    #[test]
    fn hello_is_checked_for_version_token_and_rate() {
        let token = "secret";
        let ok = |candidate: &str| candidate == token;
        assert_eq!(
            check_hello(&hello(PROTOCOL_VERSION, token, 48_000), ok),
            Ok(48_000)
        );
        assert_eq!(
            check_hello(&hello(PROTOCOL_VERSION + 1, token, 48_000), ok),
            Err(Refusal::Version)
        );
        assert_eq!(
            check_hello(&hello(PROTOCOL_VERSION, "wrong", 48_000), ok),
            Err(Refusal::Token)
        );
        assert_eq!(
            check_hello(&hello(PROTOCOL_VERSION, token, 1_000_000), ok),
            Err(Refusal::Format)
        );
        assert_eq!(check_hello("not json", ok), Err(Refusal::Format));
    }

    #[test]
    fn pcm16_little_endian_maps_to_unit_floats() {
        let bytes = [0x00, 0x80, 0x00, 0x00, 0xff, 0x7f, 0x01];
        let samples: Vec<f32> = decode_pcm16(&bytes).collect();
        assert_eq!(samples.len(), 3);
        assert_eq!(samples[0], -1.0);
        assert_eq!(samples[1], 0.0);
        assert!((samples[2] - 0.99997).abs() < 1e-4);
    }
}
