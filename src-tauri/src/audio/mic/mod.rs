//! Live microphone monitoring: a singer's input device is captured on its
//! own stream and mixed into the speaker output after the music render, so
//! key/tempo changes never touch the voice and AirPlay never carries it.

mod input;
mod mixer;
mod reverb;
mod ring;

use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::LazyLock;

pub use input::{list_input_devices, MicInput, MicInputDevice};
pub use mixer::MicMixer;
use ring::MicRing;

const RING_CAPACITY: usize = 1 << 16;
pub const MAX_GAIN: f32 = 2.0;

pub struct MicBus {
    ring: MicRing,
    input_rate: AtomicU32,
    enabled: AtomicBool,
    gain_bits: AtomicU32,
    reverb_bits: AtomicU32,
    reset_requested: AtomicBool,
}

impl MicBus {
    pub(crate) fn new() -> Self {
        Self {
            ring: MicRing::with_capacity_pow2(RING_CAPACITY),
            input_rate: AtomicU32::new(0),
            enabled: AtomicBool::new(false),
            gain_bits: AtomicU32::new(1.0f32.to_bits()),
            reverb_bits: AtomicU32::new(0.3f32.to_bits()),
            reset_requested: AtomicBool::new(false),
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

    pub(crate) fn attach_input(&self, sample_rate: u32) {
        self.reset_requested.store(true, Ordering::Release);
        self.input_rate.store(sample_rate, Ordering::Release);
    }

    pub(crate) fn detach_input(&self) {
        self.input_rate.store(0, Ordering::Release);
        self.reset_requested.store(true, Ordering::Release);
    }

    pub(crate) fn input_rate(&self) -> u32 {
        self.input_rate.load(Ordering::Acquire)
    }

    pub(crate) fn push_input(&self, samples: impl IntoIterator<Item = f32>) {
        if self.enabled() {
            self.ring.push(samples);
        }
    }

    pub(crate) fn take_reset(&self) -> bool {
        self.reset_requested.swap(false, Ordering::AcqRel)
    }

    pub(crate) fn ring(&self) -> &MicRing {
        &self.ring
    }
}
