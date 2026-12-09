use super::session::{send_text, Endings, Refusal, Socket};
use crate::audio::mic::{Latency, MicBus};
use futures_util::StreamExt;
use std::sync::atomic::{AtomicBool, Ordering};
use tokio::io::{AsyncRead, AsyncWrite};
use tokio_tungstenite::tungstenite::Message;

/// `MicRing` has one producer, so only one phone may sing at a time.
static PHONE_ACTIVE: AtomicBool = AtomicBool::new(false);
/// Set while Phone Microphone is the selected and enabled source.
static ACCEPTING: AtomicBool = AtomicBool::new(false);

pub fn phone_connected() -> bool {
    PHONE_ACTIVE.load(Ordering::Acquire)
}

pub fn set_accepting(accepting: bool) {
    ACCEPTING.store(accepting, Ordering::Release);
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
    socket: &mut Socket<S>,
    sample_rate: u32,
    mut endings: Endings,
) -> Result<(), Refusal>
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    if !ACCEPTING.load(Ordering::Acquire) {
        return Err(Refusal::Off);
    }
    let phone = ActivePhone::claim(sample_rate).ok_or(Refusal::Busy)?;
    if !send_text(socket, r#"{"type":"ready"}"#.to_owned()).await {
        return Ok(());
    }
    tracing::info!("phone microphone is live");
    loop {
        tokio::select! {
            message = socket.next() => match message {
                Some(Ok(Message::Binary(bytes))) => phone.push_pcm(&bytes),
                Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                Some(Ok(_)) => {}
            },
            _ = endings.renewed.changed() => return Err(Refusal::Token),
            _ = endings.stopped.changed() => break,
            _ = wait_until_off() => return Err(Refusal::Off),
        }
    }
    tracing::info!("phone microphone disconnected");
    Ok(())
}

/// Resolves once Phone Microphone stops accepting audio, so that switching
/// the source to the computer microphone ends the phone session.
async fn wait_until_off() {
    while ACCEPTING.load(Ordering::Acquire) {
        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
    }
}

#[cfg(test)]
mod tests {
    use super::decode_pcm16;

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
