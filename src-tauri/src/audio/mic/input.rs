use super::{Latency, MicBus};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{
    BufferSize, DeviceId, Sample, SampleFormat, SizedSample, Stream, StreamConfig,
    SupportedBufferSize,
};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::Duration;

const PREFERRED_BUFFER_FRAMES: u32 = 256;
const POLL_INTERVAL: Duration = Duration::from_millis(200);
const REOPEN_INTERVAL: Duration = Duration::from_secs(1);

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct MicInputDevice {
    pub id: String,
    pub name: String,
    pub is_default: bool,
}

pub fn list_input_devices() -> Vec<MicInputDevice> {
    let host = cpal::default_host();
    let default_id = host
        .default_input_device()
        .and_then(|device| device.id().ok());
    let Ok(devices) = host.input_devices() else {
        return Vec::new();
    };
    devices
        .filter_map(|device| {
            let id = device.id().ok()?;
            Some(MicInputDevice {
                name: device.to_string(),
                is_default: default_id.as_ref() == Some(&id),
                id: id.to_string(),
            })
        })
        .collect()
}

enum Command {
    Open {
        device_id: Option<String>,
        reply: mpsc::Sender<Result<String, String>>,
    },
    Close,
}

/// Owns the capture stream on a dedicated thread (cpal streams are not
/// `Send` on every host) and reopens it when the device drops out.
#[derive(Default)]
pub struct MicInput {
    sender: Mutex<Option<mpsc::Sender<Command>>>,
}

impl MicInput {
    pub fn open(&self, device_id: Option<String>) -> Result<String, String> {
        let (reply, response) = mpsc::channel();
        self.send(Command::Open { device_id, reply })?;
        response
            .recv_timeout(Duration::from_secs(5))
            .map_err(|_| "timed out opening the microphone".to_owned())?
    }

    pub fn close(&self) {
        let _ = self.send(Command::Close);
    }

    fn send(&self, command: Command) -> Result<(), String> {
        let mut guard = self
            .sender
            .lock()
            .map_err(|_| "microphone control lock was poisoned".to_owned())?;
        if let Some(sender) = guard.as_ref() {
            if let Err(mpsc::SendError(command)) = sender.send(command) {
                let sender = spawn_input_thread();
                let result = sender.send(command).map_err(|e| e.to_string());
                *guard = Some(sender);
                return result;
            }
            return Ok(());
        }
        let sender = spawn_input_thread();
        sender.send(command).map_err(|e| e.to_string())?;
        *guard = Some(sender);
        Ok(())
    }
}

/// The running capture, held so that dropping it stops it.
enum Capture {
    Cpal(#[expect(dead_code, reason = "held to keep the stream running")] Stream),
    #[cfg(windows)]
    Exclusive(
        #[expect(dead_code, reason = "held to keep the capture thread running")]
        crate::audio::wasapi::Worker,
    ),
}

struct OpenStream {
    _stream: Capture,
    lost: Arc<AtomicBool>,
    owner: u64,
}

impl Drop for OpenStream {
    fn drop(&mut self) {
        MicBus::global().detach_input(self.owner);
    }
}

fn spawn_input_thread() -> mpsc::Sender<Command> {
    let (sender, receiver) = mpsc::channel();
    thread::Builder::new()
        .name("openkara-mic-input".to_owned())
        .spawn(move || run_input_thread(receiver))
        .expect("failed to spawn microphone input thread");
    sender
}

fn run_input_thread(receiver: mpsc::Receiver<Command>) {
    let mut current: Option<OpenStream> = None;
    let mut wanted: Option<Option<String>> = None;
    loop {
        match receiver.recv_timeout(POLL_INTERVAL) {
            Ok(Command::Open { device_id, reply }) => {
                drop(current.take());
                let result = open_stream(device_id.clone());
                let reply_value = match result {
                    Ok((stream, name)) => {
                        current = Some(stream);
                        Ok(name)
                    }
                    Err(error) => Err(error),
                };
                wanted = Some(device_id);
                let _ = reply.send(reply_value);
            }
            Ok(Command::Close) => {
                drop(current.take());
                wanted = None;
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                reopen_if_lost(&mut current, wanted.as_ref());
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }
}

fn reopen_if_lost(current: &mut Option<OpenStream>, wanted: Option<&Option<String>>) {
    let lost = current
        .as_ref()
        .is_none_or(|stream| stream.lost.load(Ordering::SeqCst));
    let Some(device_id) = wanted else {
        return;
    };
    if !lost {
        return;
    }
    if current.take().is_some() {
        tracing::warn!("microphone input went away; reopening");
    }
    match open_stream(device_id.clone()) {
        Ok((stream, _)) => *current = Some(stream),
        Err(_) => thread::sleep(REOPEN_INTERVAL),
    }
}

fn open_stream(device_id: Option<String>) -> Result<(OpenStream, String), String> {
    let host = cpal::default_host();
    let device = match device_id.as_deref() {
        Some(id) => {
            let parsed: DeviceId = id
                .parse()
                .map_err(|e| format!("invalid microphone id: {e}"))?;
            host.device_by_id(&parsed)
                .ok_or_else(|| "the selected microphone is not connected".to_owned())?
        }
        None => host
            .default_input_device()
            .ok_or_else(|| "no microphone is available".to_owned())?,
    };
    let name = device.to_string();
    #[cfg(windows)]
    if MicBus::global().exclusive() {
        match open_exclusive(device_id.as_deref()) {
            Ok(stream) => return Ok((stream, name)),
            Err(error) => tracing::warn!("exclusive capture unavailable: {error}"),
        }
    }
    let supported = device
        .default_input_config()
        .map_err(|e| format!("failed to read microphone format: {e}"))?;
    let mut config = supported.config();
    // Shared-mode WASAPI reports `Unknown` yet honours a requested size, and
    // the default buffer there is several times larger than this one.
    config.buffer_size = BufferSize::Fixed(match supported.buffer_size() {
        SupportedBufferSize::Range { min, max } => PREFERRED_BUFFER_FRAMES.clamp(*min, *max),
        SupportedBufferSize::Unknown => PREFERRED_BUFFER_FRAMES,
    });
    let lost = Arc::new(AtomicBool::new(false));
    let bus = MicBus::global();
    let owner = bus.attach_input(config.sample_rate, Latency::WIRED);
    let started = build_for_format(&device, supported.sample_format(), config, &lost, owner)
        .or_else(|_| {
            let mut fallback = config;
            fallback.buffer_size = BufferSize::Default;
            build_for_format(&device, supported.sample_format(), fallback, &lost, owner)
        })
        .and_then(|stream| {
            stream
                .play()
                .map_err(|e| format!("failed to start microphone: {e}"))?;
            Ok(stream)
        });
    let stream = match started {
        Ok(stream) => stream,
        Err(error) => {
            bus.detach_input(owner);
            return Err(error);
        }
    };
    tracing::info!("microphone open: {name} at {} Hz", config.sample_rate);
    Ok((
        OpenStream {
            _stream: Capture::Cpal(stream),
            lost,
            owner,
        },
        name,
    ))
}

#[cfg(windows)]
fn open_exclusive(device_id: Option<&str>) -> Result<OpenStream, String> {
    // cpal ids read "wasapi:<endpoint id>".
    let endpoint = device_id.map(|id| id.split_once(':').map_or(id, |(_, rest)| rest).to_owned());
    let lost = Arc::new(AtomicBool::new(false));
    let (worker, owner) = super::wasapi_exclusive::start(endpoint, lost.clone())?;
    Ok(OpenStream {
        _stream: Capture::Exclusive(worker),
        lost,
        owner,
    })
}

fn build_for_format(
    device: &cpal::Device,
    format: SampleFormat,
    config: StreamConfig,
    lost: &Arc<AtomicBool>,
    owner: u64,
) -> Result<Stream, String> {
    match format {
        SampleFormat::F32 => build_stream::<f32>(device, config, lost.clone(), owner),
        SampleFormat::I16 => build_stream::<i16>(device, config, lost.clone(), owner),
        SampleFormat::I32 => build_stream::<i32>(device, config, lost.clone(), owner),
        SampleFormat::U16 => build_stream::<u16>(device, config, lost.clone(), owner),
        other => Err(format!("unsupported microphone sample format: {other:?}")),
    }
}

fn build_stream<T>(
    device: &cpal::Device,
    config: StreamConfig,
    lost: Arc<AtomicBool>,
    owner: u64,
) -> Result<Stream, String>
where
    T: SizedSample + Sample,
    f32: cpal::FromSample<T>,
{
    let channels = usize::from(config.channels).max(1);
    let scale = 1.0 / channels as f32;
    device
        .build_input_stream::<T, _, _>(
            config,
            move |data: &[T], info: &cpal::InputCallbackInfo| {
                let stamp = info.timestamp();
                MicBus::global().record_input_delay(stamp.callback.duration_since(stamp.capture));
                MicBus::global().push_input(
                    owner,
                    data.chunks_exact(channels).map(|frame| {
                        frame.iter().map(|&s| s.to_sample::<f32>()).sum::<f32>() * scale
                    }),
                );
            },
            move |error| {
                tracing::warn!("microphone stream error: {error}");
                if !matches!(
                    error.kind(),
                    cpal::ErrorKind::Xrun | cpal::ErrorKind::RealtimeDenied
                ) {
                    lost.store(true, Ordering::SeqCst);
                }
            },
            None,
        )
        .map_err(|e| format!("failed to open microphone stream: {e}"))
}
