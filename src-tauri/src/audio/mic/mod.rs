//! Live microphone monitoring: a singer's input device is captured on its
//! own stream and mixed into the speaker output after the music render, so
//! key/tempo changes never touch the voice and AirPlay never carries it.

mod input;
mod mixer;
mod pop_filter;
mod reverb;
mod ring;
#[cfg(windows)]
mod wasapi_exclusive;

use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::LazyLock;
use std::time::Duration;

pub use input::{list_input_devices, MicInput, MicInputDevice};
pub use mixer::MicMixer;
use ring::MicRing;

const RING_CAPACITY: usize = 1 << 16;
/// +12 dB: phone microphones deliver speech far below full scale.
pub const MAX_GAIN: f32 = 4.0;

/// Jitter buffer bounds for one input source, in milliseconds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Latency {
    pub target_ms: u32,
    pub max_ms: u32,
}

impl Latency {
    /// `target_ms` is the floor of the adaptive jitter margin kept at the
    /// backlog's low point: the mixer grows it after dropouts, relaxes it back
    /// on a steady link and drains anything standing above it.
    pub const WIRED: Latency = Latency {
        target_ms: 3,
        max_ms: 40,
    };
    /// Wi-Fi jitter and TCP head-of-line blocking need more room (ADR 0053).
    pub const NETWORK: Latency = Latency {
        target_ms: 8,
        max_ms: 120,
    };
}

pub struct MicBus {
    ring: MicRing,
    input_rate: AtomicU32,
    owner: AtomicU64,
    next_owner: AtomicU64,
    target_ms: AtomicU32,
    max_ms: AtomicU32,
    enabled: AtomicBool,
    exclusive: AtomicBool,
    pop_filter: AtomicBool,
    gain_bits: AtomicU32,
    reverb_bits: AtomicU32,
    reset_requested: AtomicBool,
    input_delay_us: AtomicU32,
    output_delay_us: AtomicU32,
    margin_ms: AtomicU32,
    dropouts: AtomicU32,
}

impl MicBus {
    pub(crate) fn new() -> Self {
        Self {
            ring: MicRing::with_capacity_pow2(RING_CAPACITY),
            input_rate: AtomicU32::new(0),
            owner: AtomicU64::new(0),
            next_owner: AtomicU64::new(1),
            target_ms: AtomicU32::new(Latency::WIRED.target_ms),
            max_ms: AtomicU32::new(Latency::WIRED.max_ms),
            enabled: AtomicBool::new(false),
            exclusive: AtomicBool::new(false),
            pop_filter: AtomicBool::new(true),
            gain_bits: AtomicU32::new(1.0f32.to_bits()),
            reverb_bits: AtomicU32::new(0.3f32.to_bits()),
            reset_requested: AtomicBool::new(false),
            input_delay_us: AtomicU32::new(0),
            output_delay_us: AtomicU32::new(0),
            margin_ms: AtomicU32::new(0),
            dropouts: AtomicU32::new(0),
        }
    }

    pub fn global() -> &'static MicBus {
        static BUS: LazyLock<MicBus> = LazyLock::new(MicBus::new);
        &BUS
    }

    pub fn set_enabled(&self, enabled: bool) {
        self.reset_requested.store(true, Ordering::Release);
        self.enabled.store(enabled, Ordering::Release);
    }

    pub fn enabled(&self) -> bool {
        self.enabled.load(Ordering::Acquire)
    }

    /// The opt-in to take the audio devices over while monitoring (Windows).
    pub fn set_exclusive(&self, exclusive: bool) {
        self.exclusive.store(exclusive, Ordering::Release);
    }

    pub fn exclusive(&self) -> bool {
        self.exclusive.load(Ordering::Acquire)
    }

    pub fn set_pop_filter(&self, enabled: bool) {
        self.pop_filter.store(enabled, Ordering::Release);
    }

    pub fn pop_filter(&self) -> bool {
        self.pop_filter.load(Ordering::Acquire)
    }

    pub fn set_gain(&self, gain: f32) {
        let gain = if gain.is_finite() {
            gain.clamp(0.0, MAX_GAIN)
        } else {
            1.0
        };
        self.gain_bits.store(gain.to_bits(), Ordering::Release);
    }

    pub fn gain(&self) -> f32 {
        f32::from_bits(self.gain_bits.load(Ordering::Acquire))
    }

    pub fn set_reverb(&self, amount: f32) {
        let amount = if amount.is_finite() {
            amount.clamp(0.0, 1.0)
        } else {
            0.0
        };
        self.reverb_bits.store(amount.to_bits(), Ordering::Release);
    }

    pub fn reverb(&self) -> f32 {
        f32::from_bits(self.reverb_bits.load(Ordering::Acquire))
    }

    /// Makes the caller the only producer of the ring. Returns an owner id;
    /// pushes and detaches from any older owner are ignored after this.
    pub(crate) fn attach_input(&self, sample_rate: u32, latency: Latency) -> u64 {
        let owner = self.next_owner.fetch_add(1, Ordering::AcqRel);
        self.owner.store(owner, Ordering::Release);
        self.target_ms.store(latency.target_ms, Ordering::Release);
        self.max_ms.store(latency.max_ms, Ordering::Release);
        self.reset_requested.store(true, Ordering::Release);
        self.input_rate.store(sample_rate, Ordering::Release);
        owner
    }

    pub(crate) fn detach_input(&self, owner: u64) {
        if self
            .owner
            .compare_exchange(owner, 0, Ordering::AcqRel, Ordering::Acquire)
            .is_ok()
        {
            self.input_rate.store(0, Ordering::Release);
            self.reset_requested.store(true, Ordering::Release);
        }
    }

    pub(crate) fn input_rate(&self) -> u32 {
        self.input_rate.load(Ordering::Acquire)
    }

    pub(crate) fn latency(&self) -> Latency {
        Latency {
            target_ms: self.target_ms.load(Ordering::Acquire),
            max_ms: self.max_ms.load(Ordering::Acquire),
        }
    }

    pub(crate) fn push_input(&self, owner: u64, samples: impl IntoIterator<Item = f32>) {
        if self.enabled() && self.owner.load(Ordering::Acquire) == owner {
            self.ring.push(samples);
        }
    }

    pub(crate) fn take_reset(&self) -> bool {
        self.reset_requested.swap(false, Ordering::AcqRel)
    }

    pub(crate) fn ring(&self) -> &MicRing {
        &self.ring
    }

    /// Capture-to-callback delay the input device reported, for the report.
    pub(crate) fn record_input_delay(&self, delay: Duration) {
        self.input_delay_us.store(micros(delay), Ordering::Relaxed);
    }

    /// Callback-to-speaker delay the output device reported, for the report.
    pub(crate) fn record_output_delay(&self, delay: Duration) {
        self.output_delay_us.store(micros(delay), Ordering::Relaxed);
    }

    pub(crate) fn record_margin(&self, margin_ms: u32) {
        self.margin_ms.store(margin_ms, Ordering::Relaxed);
    }

    pub(crate) fn record_dropout(&self) {
        self.dropouts.fetch_add(1, Ordering::Relaxed);
    }

    /// Where the monitoring delay sits right now, for diagnosing lag.
    pub(crate) fn delay_report(&self) -> Option<DelayReport> {
        let rate = self.input_rate();
        if !self.enabled() || rate == 0 {
            return None;
        }
        Some(DelayReport {
            input_ms: self.input_delay_us.load(Ordering::Relaxed) as f32 / 1000.0,
            backlog_ms: self.ring.available() as f32 * 1000.0 / rate as f32,
            output_ms: self.output_delay_us.load(Ordering::Relaxed) as f32 / 1000.0,
            margin_ms: self.margin_ms.load(Ordering::Relaxed),
            dropouts: self.dropouts.load(Ordering::Relaxed),
        })
    }
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct DelayReport {
    pub input_ms: f32,
    pub backlog_ms: f32,
    pub output_ms: f32,
    pub margin_ms: u32,
    /// Times the voice ran out since launch.
    pub dropouts: u32,
}

fn micros(delay: Duration) -> u32 {
    u32::try_from(delay.as_micros()).unwrap_or(u32::MAX)
}
