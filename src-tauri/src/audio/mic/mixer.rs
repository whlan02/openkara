use super::reverb::Reverb;
use super::ring::MicRing;
use super::{Latency, MicBus};
use crate::audio::eq::soft_limit;

/// Output-callback side of the microphone path. Owned by the realtime
/// closure; every buffer it touches is allocated in `new`.
pub struct MicMixer {
    reverb: Reverb,
    output_rate: u32,
    position: f64,
    previous: f32,
    current: f32,
    primed: bool,
    active: bool,
}

impl MicMixer {
    pub fn new(output_rate: u32) -> Self {
        Self {
            reverb: Reverb::new(output_rate),
            output_rate,
            position: 1.0,
            previous: 0.0,
            current: 0.0,
            primed: false,
            active: false,
        }
    }

    pub fn mix_into(&mut self, bus: &MicBus, output: &mut [f32], channels: usize) {
        if bus.take_reset() {
            bus.ring().clear();
            self.restart();
        }
        let input_rate = bus.input_rate();
        if !bus.enabled() || input_rate == 0 || channels == 0 || self.output_rate == 0 {
            if self.active {
                self.restart();
                self.active = false;
            }
            return;
        }
        self.active = true;

        let ring = bus.ring();
        self.bound_latency(ring, input_rate, bus.latency());
        let step = f64::from(input_rate) / f64::from(self.output_rate);
        let gain = bus.gain();
        let wet_amount = bus.reverb();

        for frame in output.chunks_exact_mut(channels) {
            let dry = if self.primed {
                self.next_sample(ring, step).unwrap_or_else(|| {
                    self.primed = false;
                    0.0
                })
            } else {
                0.0
            };
            let voice = dry * gain;
            let sample = voice + self.reverb.process(voice) * wet_amount;
            if sample == 0.0 {
                continue;
            }
            for out in frame {
                *out = soft_limit(*out + sample);
            }
        }
    }

    fn bound_latency(&mut self, ring: &MicRing, input_rate: u32, latency: Latency) {
        let target = (u64::from(input_rate) * u64::from(latency.target_ms) / 1000) as usize;
        let max = (u64::from(input_rate) * u64::from(latency.max_ms) / 1000) as usize;
        let available = ring.available();
        if !self.primed && available >= target {
            self.primed = true;
        }
        if available > max {
            ring.skip(available - target);
        }
    }

    fn next_sample(&mut self, ring: &MicRing, step: f64) -> Option<f32> {
        while self.position >= 1.0 {
            let next = ring.pop()?;
            self.previous = self.current;
            self.current = next;
            self.position -= 1.0;
        }
        let sample = self.previous + (self.current - self.previous) * self.position as f32;
        self.position += step;
        Some(sample)
    }

    fn restart(&mut self) {
        self.reverb.reset();
        self.position = 1.0;
        self.previous = 0.0;
        self.current = 0.0;
        self.primed = false;
    }
}

#[cfg(test)]
mod tests {
    use super::MicMixer;
    use crate::audio::mic::{Latency, MicBus};

    const OWNER: u64 = 1;

    fn bus_with_input(rate: u32) -> MicBus {
        bus_with_latency(rate, Latency::WIRED)
    }

    fn bus_with_latency(rate: u32, latency: Latency) -> MicBus {
        let bus = MicBus::new();
        bus.set_enabled(true);
        bus.set_reverb(0.0);
        assert_eq!(bus.attach_input(rate, latency), OWNER);
        bus
    }

    #[test]
    fn disabled_bus_leaves_music_untouched() {
        let bus = MicBus::new();
        bus.attach_input(48_000, Latency::WIRED);
        bus.push_input(OWNER, [0.5; 4_800]);
        let mut mixer = MicMixer::new(48_000);
        let mut output = vec![0.1f32; 256];
        mixer.mix_into(&bus, &mut output, 2);
        assert!(output.iter().all(|&s| s == 0.1));
    }

    #[test]
    fn voice_is_added_to_every_channel_after_prefill() {
        let bus = bus_with_input(48_000);
        let mut mixer = MicMixer::new(48_000);
        let mut output = vec![0.0f32; 4];
        mixer.mix_into(&bus, &mut output, 2);
        bus.push_input(OWNER, [0.25; 2_000]);
        let mut output = vec![0.0f32; 512];
        mixer.mix_into(&bus, &mut output, 2);
        let tail = &output[256..];
        assert!(tail.iter().all(|&s| (s - 0.25).abs() < 1e-4));
        assert!(output.as_chunks::<2>().0.iter().all(|f| f[0] == f[1]));
    }

    #[test]
    fn waits_for_prefill_before_playing_voice() {
        let bus = bus_with_input(48_000);
        let mut mixer = MicMixer::new(48_000);
        mixer.mix_into(&bus, &mut [0.0; 2], 2);
        bus.push_input(OWNER, [0.5; 100]);
        let mut output = vec![0.0f32; 64];
        mixer.mix_into(&bus, &mut output, 2);
        assert!(output.iter().all(|&s| s == 0.0));
    }

    #[test]
    fn backlog_is_trimmed_to_bound_latency() {
        let bus = bus_with_input(48_000);
        let mut mixer = MicMixer::new(48_000);
        mixer.mix_into(&bus, &mut [0.0; 2], 2);
        bus.push_input(OWNER, [0.1; 20_000]);
        mixer.mix_into(&bus, &mut [0.0; 2], 2);
        assert!(bus.ring().available() <= 48_000 * 15 / 1000);
    }

    #[test]
    fn gain_scales_the_voice_and_output_stays_limited() {
        let bus = bus_with_input(48_000);
        bus.set_gain(2.0);
        let mut mixer = MicMixer::new(48_000);
        mixer.mix_into(&bus, &mut [0.0; 2], 2);
        bus.push_input(OWNER, [0.9; 4_000]);
        let mut output = vec![0.9f32; 1_024];
        mixer.mix_into(&bus, &mut output, 2);
        assert!(output.iter().all(|s| s.is_finite() && s.abs() <= 1.0));
    }

    #[test]
    fn resamples_between_input_and_output_rates() {
        let bus = bus_with_input(16_000);
        let mut mixer = MicMixer::new(48_000);
        mixer.mix_into(&bus, &mut [0.0; 1], 1);
        bus.push_input(OWNER, [0.2; 900]);
        let mut output = vec![0.0f32; 600];
        mixer.mix_into(&bus, &mut output, 1);
        let consumed = 900 - bus.ring().available();
        assert!((195..=210).contains(&consumed), "consumed {consumed}");
    }

    #[test]
    fn network_source_keeps_a_larger_backlog() {
        let bus = bus_with_latency(48_000, Latency::NETWORK);
        let mut mixer = MicMixer::new(48_000);
        mixer.mix_into(&bus, &mut [0.0; 2], 2);
        bus.push_input(OWNER, [0.1; 4_000]);
        mixer.mix_into(&bus, &mut [0.0; 2], 2);
        assert!(bus.ring().available() > 48_000 * 15 / 1000);
        bus.push_input(OWNER, [0.1; 20_000]);
        mixer.mix_into(&bus, &mut [0.0; 2], 2);
        assert!(bus.ring().available() <= 48_000 * 40 / 1000);
    }

    #[test]
    fn only_the_current_owner_can_push_or_detach() {
        let bus = bus_with_input(48_000);
        let second = bus.attach_input(48_000, Latency::NETWORK);
        bus.push_input(OWNER, [0.5; 100]);
        assert_eq!(bus.ring().available(), 0);
        bus.detach_input(OWNER);
        assert_eq!(bus.input_rate(), 48_000);
        bus.push_input(second, [0.5; 100]);
        assert_eq!(bus.ring().available(), 100);
        bus.detach_input(second);
        assert_eq!(bus.input_rate(), 0);
    }
}
