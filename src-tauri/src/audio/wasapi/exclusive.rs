//! Exclusive-mode setup: the app talks to the driver directly, without the
//! Windows mixer, at the device's shortest practical period. Other apps lose
//! sound on that device while it is open (ADR 0053).

use super::{CoFormat, Event};
use std::time::Duration;
use windows::core::{GUID, HSTRING};
use windows::Win32::Media::Audio::{
    eConsole, EDataFlow, IAudioClient, IMMDevice, IMMDeviceEnumerator, MMDeviceEnumerator,
    AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED, AUDCLNT_SHAREMODE_EXCLUSIVE,
    AUDCLNT_STREAMFLAGS_EVENTCALLBACK, WAVEFORMATEX, WAVEFORMATEXTENSIBLE, WAVEFORMATEXTENSIBLE_0,
};
use windows::Win32::Media::KernelStreaming::{KSDATAFORMAT_SUBTYPE_PCM, WAVE_FORMAT_EXTENSIBLE};
use windows::Win32::Media::Multimedia::KSDATAFORMAT_SUBTYPE_IEEE_FLOAT;
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};

const HNS_PER_SECOND: i64 = 10_000_000;
const FALLBACK_RATES: [u32; 2] = [48_000, 44_100];

/// How one sample sits in the device buffer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum SampleKind {
    F32,
    /// 32-bit container, also used for 24 valid bits in 32.
    I32,
    /// Packed 3 bytes.
    I24,
    I16,
}

impl SampleKind {
    pub(crate) fn bytes(self) -> usize {
        match self {
            SampleKind::F32 | SampleKind::I32 => 4,
            SampleKind::I24 => 3,
            SampleKind::I16 => 2,
        }
    }

    /// `bytes` must be exactly one sample long.
    pub(crate) fn decode(self, bytes: &[u8]) -> f32 {
        match self {
            SampleKind::F32 => f32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]),
            SampleKind::I32 => {
                i32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) as f32
                    / 2_147_483_648.0
            }
            SampleKind::I24 => {
                i32::from_le_bytes([0, bytes[0], bytes[1], bytes[2]]) as f32 / 2_147_483_648.0
            }
            SampleKind::I16 => f32::from(i16::from_le_bytes([bytes[0], bytes[1]])) / 32_768.0,
        }
    }

    /// `bytes` must be exactly one sample long.
    pub(crate) fn encode(self, sample: f32, bytes: &mut [u8]) {
        let clipped = sample.clamp(-1.0, 1.0);
        // The float-to-int casts saturate, so +1.0 stays at full scale.
        match self {
            SampleKind::F32 => bytes.copy_from_slice(&sample.to_le_bytes()),
            SampleKind::I32 => {
                bytes.copy_from_slice(&((clipped * 2_147_483_648.0) as i32).to_le_bytes())
            }
            SampleKind::I24 => {
                bytes.copy_from_slice(&((clipped * 2_147_483_648.0) as i32).to_le_bytes()[1..])
            }
            SampleKind::I16 => bytes.copy_from_slice(&((clipped * 32_768.0) as i16).to_le_bytes()),
        }
    }
}

/// Formats to offer, best first: (sample layout, valid bits).
const SAMPLE_FORMATS: [(SampleKind, u16); 5] = [
    (SampleKind::F32, 32),
    (SampleKind::I32, 32),
    (SampleKind::I32, 24),
    (SampleKind::I24, 24),
    (SampleKind::I16, 16),
];

/// An initialized, not yet started, exclusive event-driven stream.
pub(crate) struct ExclusiveStream {
    pub(crate) client: IAudioClient,
    pub(crate) event: Event,
    pub(crate) sample: SampleKind,
    pub(crate) sample_rate: u32,
    pub(crate) channels: u16,
    /// Frames exchanged per event: the whole buffer.
    pub(crate) frames: u32,
    pub(crate) latency: Duration,
}

impl ExclusiveStream {
    /// One period plus what the driver reports, for the delay log.
    pub(crate) fn delay(&self) -> Duration {
        Duration::from_secs_f64(f64::from(self.frames) / f64::from(self.sample_rate)) + self.latency
    }

    pub(crate) fn frame_bytes(&self) -> usize {
        self.sample.bytes() * usize::from(self.channels)
    }
}

/// The endpoint with this WASAPI id, or the default one for `flow`.
pub(crate) fn endpoint(flow: EDataFlow, id: Option<&str>) -> Result<IMMDevice, String> {
    // SAFETY: COM is initialized on this thread by the worker, and the id
    // string outlives the call.
    unsafe {
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                .map_err(|e| format!("device enumerator: {e}"))?;
        match id {
            Some(id) => enumerator.GetDevice(&HSTRING::from(id)),
            None => enumerator.GetDefaultAudioEndpoint(flow, eConsole),
        }
        .map_err(|e| format!("audio device: {e}"))
    }
}

/// Opens `device` exclusively with a period of at least `floor` hundred-ns.
pub(crate) fn open(device: &IMMDevice, floor: i64) -> Result<ExclusiveStream, String> {
    // SAFETY: plain COM calls on interfaces this thread owns; every pointer
    // handed to WASAPI points at a live local.
    unsafe {
        let mut client: IAudioClient = device
            .Activate(CLSCTX_ALL, None)
            .map_err(|e| format!("audio client: {e}"))?;
        let (format, sample) = supported_format(&client)?;
        let sample_rate = format.Format.nSamplesPerSec;
        let channels = format.Format.nChannels;
        let format_ptr = std::ptr::addr_of!(format).cast::<WAVEFORMATEX>();

        let mut minimum = 0i64;
        client
            .GetDevicePeriod(None, Some(&mut minimum))
            .map_err(|e| format!("device period: {e}"))?;
        let mut period = minimum.max(floor);

        let mut aligned = false;
        loop {
            let result = client.Initialize(
                AUDCLNT_SHAREMODE_EXCLUSIVE,
                AUDCLNT_STREAMFLAGS_EVENTCALLBACK,
                period,
                period,
                format_ptr,
                None::<*const GUID>,
            );
            match result {
                Ok(()) => break,
                // The driver wants whole packets: ask for the size it rounded
                // to, on a fresh client as the API requires.
                Err(e) if e.code() == AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED && !aligned => {
                    aligned = true;
                    let frames = client.GetBufferSize().map_err(|e| format!("buffer: {e}"))?;
                    period = period_for(frames, sample_rate);
                    client = device
                        .Activate(CLSCTX_ALL, None)
                        .map_err(|e| format!("audio client: {e}"))?;
                }
                Err(e) => return Err(format!("initialize: {e}")),
            }
        }

        let event = Event::new()?;
        client
            .SetEventHandle(event.handle())
            .map_err(|e| format!("event handle: {e}"))?;
        let frames = client.GetBufferSize().map_err(|e| format!("buffer: {e}"))?;
        let latency = client
            .GetStreamLatency()
            .map(|hns| Duration::from_nanos(u64::try_from(hns).unwrap_or(0) * 100))
            .unwrap_or_default();
        Ok(ExclusiveStream {
            client,
            event,
            sample,
            sample_rate,
            channels,
            frames,
            latency,
        })
    }
}

fn period_for(frames: u32, sample_rate: u32) -> i64 {
    let rate = i64::from(sample_rate.max(1));
    (HNS_PER_SECOND * i64::from(frames) + rate / 2) / rate
}

/// The first format the driver takes as is: the mix rate and channel count
/// first, then common ones.
unsafe fn supported_format(
    client: &IAudioClient,
) -> Result<(WAVEFORMATEXTENSIBLE, SampleKind), String> {
    // SAFETY: `GetMixFormat` returns a valid header that `CoFormat` frees.
    let (mix_rate, mix_channels) = unsafe {
        let mix = CoFormat(
            client
                .GetMixFormat()
                .map_err(|e| format!("mix format: {e}"))?,
        );
        let header = *mix.0;
        (header.nSamplesPerSec, header.nChannels)
    };
    for rate in std::iter::once(mix_rate).chain(FALLBACK_RATES) {
        for channels in [mix_channels, 2, 1] {
            for (sample, valid_bits) in SAMPLE_FORMATS {
                let format = wave_format(sample, valid_bits, rate, channels);
                // SAFETY: a complete extensible format that outlives the call;
                // exclusive mode takes no closest-match pointer.
                let answer = unsafe {
                    client.IsFormatSupported(
                        AUDCLNT_SHAREMODE_EXCLUSIVE,
                        std::ptr::addr_of!(format).cast(),
                        None,
                    )
                };
                if answer.0 == 0 {
                    return Ok((format, sample));
                }
            }
        }
    }
    Err("the driver offers no usable exclusive format".to_owned())
}

fn wave_format(
    sample: SampleKind,
    valid_bits: u16,
    sample_rate: u32,
    channels: u16,
) -> WAVEFORMATEXTENSIBLE {
    let bytes = sample.bytes() as u16;
    let block = bytes * channels;
    WAVEFORMATEXTENSIBLE {
        Format: WAVEFORMATEX {
            wFormatTag: WAVE_FORMAT_EXTENSIBLE as u16,
            nChannels: channels,
            nSamplesPerSec: sample_rate,
            nAvgBytesPerSec: sample_rate * u32::from(block),
            nBlockAlign: block,
            wBitsPerSample: bytes * 8,
            cbSize: (std::mem::size_of::<WAVEFORMATEXTENSIBLE>()
                - std::mem::size_of::<WAVEFORMATEX>()) as u16,
        },
        Samples: WAVEFORMATEXTENSIBLE_0 {
            wValidBitsPerSample: valid_bits,
        },
        // Front center for mono, front left and right for stereo.
        dwChannelMask: match channels {
            1 => 0x4,
            2 => 0x3,
            _ => 0,
        },
        SubFormat: if sample == SampleKind::F32 {
            KSDATAFORMAT_SUBTYPE_IEEE_FLOAT
        } else {
            KSDATAFORMAT_SUBTYPE_PCM
        },
    }
}

#[cfg(test)]
mod tests {
    use super::{period_for, SampleKind};

    #[test]
    fn samples_survive_a_round_trip_in_every_layout() {
        for kind in [
            SampleKind::F32,
            SampleKind::I32,
            SampleKind::I24,
            SampleKind::I16,
        ] {
            let mut bytes = vec![0u8; kind.bytes()];
            for value in [-1.0f32, -0.5, 0.0, 0.25, 0.999] {
                kind.encode(value, &mut bytes);
                assert!(
                    (kind.decode(&bytes) - value).abs() < 1e-3,
                    "{kind:?} {value}"
                );
            }
            kind.encode(2.0, &mut bytes);
            assert!(kind.decode(&bytes) > 0.99 || kind == SampleKind::F32);
        }
    }

    #[test]
    fn a_period_covers_whole_frames() {
        assert_eq!(period_for(480, 48_000), 100_000);
        assert_eq!(period_for(448, 44_100), 101_587);
    }
}
