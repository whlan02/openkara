use super::pop_filter::PopFilter;
use super::reverb::Reverb;
use super::ring::MicRing;
use super::{Latency, MicBus};
use crate::audio::eq::soft_limit;

/// How long the backlog's low point is watched before deciding it carries
/// latency the jitter margin does not need.
const DRIFT_WINDOW_MS: u64 = 250;
/// Playback speed-up while draining excess backlog: 3% is inaudible on voice
/// and drains 30 ms of excess in about a second.
const CATCH_UP_RATE: f64 = 1.03;
/// Margin added after each dropout: the input arrived later than the margin
/// allowed for, so wait a little longer from now on.
const MARGIN_BUMP_MS: u32 = 4;
/// Dropout-free time after which the margin shrinks by 1 ms again.
const MARGIN_RELAX_MS: u64 = 8_000;

/// Output-callback side of the microphone path. Owned by the realtime
/// closure; every buffer it touches is allocated in `new`.
pub struct MicMixer {
    pop_filter: PopFilter,
    reverb: Reverb,
    output_rate: u32,
    position: f64,
    previous: f32,
    current: f32,
    primed: bool,
    active: bool,
    window_frames: u64,
    window_min: usize,
    catching_up: bool,
    /// Adaptive jitter margin; 0 until the first primed callback sets it to
    /// the source's floor.
    margin_ms: u32,
    stable_frames: u64,
}

impl MicMixer {
    pub fn new(output_rate: u32) -> Self {
        Self {
            pop_filter: PopFilter::new(output_rate),
            reverb: Reverb::new(output_rate),
            output_rate,
            position: 1.0,
            previous: 0.0,
            current: 0.0,
            primed: false,
            active: false,
            window_frames: 0,
            window_min: usize::MAX,
            catching_up: false,
            margin_ms: 0,
            stable_frames: 0,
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
        let latency = bus.latency();
        let frames = output.len() / channels;
        self.adapt_margin(latency, frames);
        // This callback takes `needed` input frames at once, so the margin is
        // what must still be queued after it: aiming at the margin alone would
        // drain into a dropout whenever the margin is shorter than a callback.
        let needed =
            (frames as u64 * u64::from(input_rate)).div_ceil(u64::from(self.output_rate)) as usize;
        let target = needed + frames_for(input_rate, self.margin_ms);
        self.bound_latency(
            ring,
            target,
            frames_for(input_rate, latency.max_ms).max(target),
        );
        self.track_drift(ring.available(), target, frames);
        let mut step = f64::from(input_rate) / f64::from(self.output_rate);
        if self.catching_up {
            step *= CATCH_UP_RATE;
        }
        let gain = bus.gain();
        let wet_amount = bus.reverb();
        let pop_filtered = bus.pop_filter();

        for frame in output.chunks_exact_mut(channels) {
            let dry = if self.primed {
                self.next_sample(ring, step).unwrap_or_else(|| {
                    self.primed = false;
                    self.on_dropout(latency);
                    bus.record_dropout();
                    0.0
                })
            } else {
                0.0
            };
            // Runs either way so that switching it on mid-song does not click.
            let filtered = self.pop_filter.process(dry);
            let voice = if pop_filtered { filtered } else { dry } * gain;
            let sample = voice + self.reverb.process(voice) * wet_amount;
            if sample == 0.0 {
                continue;
            }
            for out in frame {
                *out = soft_limit(*out + sample);
            }
        }
        bus.record_margin(self.margin_ms);
    }

    /// Starts at the source's floor; grows after a dropout and relaxes after
    /// a quiet stretch, so a steady link earns the smallest safe delay.
    fn adapt_margin(&mut self, latency: Latency, frames: usize) {
        if self.margin_ms == 0 {
            self.margin_ms = latency.target_ms;
            self.stable_frames = 0;
        }
        if !self.primed {
            return;
        }
        self.stable_frames += frames as u64;
        if self.stable_frames * 1000 >= u64::from(self.output_rate) * MARGIN_RELAX_MS {
            self.stable_frames = 0;
            self.margin_ms = self.margin_ms.saturating_sub(1).max(latency.target_ms);
        }
    }

    fn on_dropout(&mut self, latency: Latency) {
        self.stable_frames = 0;
        self.margin_ms = (self.margin_ms + MARGIN_BUMP_MS).min(latency.max_ms / 2);
    }

    fn bound_latency(&mut self, ring: &MicRing, target: usize, max: usize) {
        let available = ring.available();
        if !self.primed && available >= target {
            self.primed = true;
        }
        if available > max {
            ring.skip(available - target);
        }
    }

    /// The backlog's low point over a window is latency no jitter used: when
    /// it sits above the target (clock drift, a burst that never drained),
    /// play slightly fast until it is back. Bursts alone never trigger this,
    /// because the low point ignores them.
    fn track_drift(&mut self, available: usize, target: usize, frames: usize) {
        if !self.primed {
            self.window_frames = 0;
            self.window_min = usize::MAX;
            self.catching_up = false;
            return;
        }
        self.window_min = self.window_min.min(available);
        if self.catching_up && available <= target {
            self.catching_up = false;
        }
        self.window_frames += frames as u64;
        if self.window_frames * 1000 >= u64::from(self.output_rate) * DRIFT_WINDOW_MS {
            if self.window_min > target {
                self.catching_up = true;
            }
            self.window_frames = 0;
            self.window_min = usize::MAX;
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
        self.pop_filter.reset();
        self.reverb.reset();
        self.position = 1.0;
        self.previous = 0.0;
        self.current = 0.0;
        self.primed = false;
        self.window_frames = 0;
        self.window_min = usize::MAX;
        self.catching_up = false;
        self.margin_ms = 0;
        self.stable_frames = 0;
    }
}

fn frames_for(rate: u32, ms: u32) -> usize {
    (u64::from(rate) * u64::from(ms) / 1000) as usize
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
        // The tests feed constant levels, which the high-pass would remove.
        bus.set_pop_filter(false);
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
        bus.push_input(OWNER, [0.25; 1_500]);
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
        assert!(bus.ring().available() <= 48_000 * 3 / 1000);
    }

    #[test]
    fn dropouts_grow_the_margin_and_quiet_relaxes_it() {
        let bus = bus_with_latency(48_000, Latency::NETWORK);
        let mut mixer = MicMixer::new(48_000);
        mixer.mix_into(&bus, &mut [0.0; 2], 2);
        assert_eq!(mixer.margin_ms, Latency::NETWORK.target_ms);
        for _ in 0..3 {
            // Enough to start playing, then nothing more arrives: a dropout.
            bus.push_input(OWNER, vec![0.1; 48_000 * 40 / 1000]);
            for _ in 0..5 {
                mixer.mix_into(&bus, &mut [0.0; 480 * 2], 2);
            }
        }
        let grown = mixer.margin_ms;
        assert_eq!(grown, Latency::NETWORK.target_ms + 3 * 4);
        let block = 480;
        for _ in 0..(48_000 * 9 / block) {
            bus.push_input(OWNER, vec![0.1; block]);
            mixer.mix_into(&bus, &mut vec![0.0; block * 2], 2);
        }
        assert_eq!(mixer.margin_ms, grown - 1);
    }

    #[test]
    fn a_callback_longer_than_the_margin_does_not_run_dry() {
        let bus = bus_with_input(48_000);
        let mut mixer = MicMixer::new(48_000);
        mixer.mix_into(&bus, &mut [0.0; 2], 2);
        // 10 ms packets against 10 ms callbacks, with the 3 ms floor.
        let block = 480;
        bus.push_input(OWNER, vec![0.1; block * 2]);
        for _ in 0..500 {
            mixer.mix_into(&bus, &mut vec![0.0; block * 2], 2);
            bus.push_input(OWNER, vec![0.1; block]);
        }
        assert_eq!(mixer.margin_ms, Latency::WIRED.target_ms);
        assert!(bus.ring().available() <= block * 2);
    }

    #[test]
    fn standing_backlog_drains_back_to_target() {
        let bus = bus_with_input(48_000);
        let mut mixer = MicMixer::new(48_000);
        mixer.mix_into(&bus, &mut [0.0; 2], 2);
        // 33 ms standing above the 3 ms floor, but under the 40 ms trim.
        let standing = 48_000 * 36 / 1000;
        bus.push_input(OWNER, vec![0.1; standing]);
        let block = 256;
        for _ in 0..(48_000 * 3 / block) {
            bus.push_input(OWNER, vec![0.1; block]);
            mixer.mix_into(&bus, &mut vec![0.0; block * 2], 2);
        }
        let left = bus.ring().available();
        assert!(left <= 48_000 * 3 / 1000 + block, "left {left}");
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
        bus.push_input(OWNER, [0.2; 600]);
        let mut output = vec![0.0f32; 600];
        mixer.mix_into(&bus, &mut output, 1);
        let consumed = 600 - bus.ring().available();
        assert!((195..=210).contains(&consumed), "consumed {consumed}");
    }

    #[test]
    fn network_source_keeps_a_larger_backlog() {
        let bus = bus_with_latency(48_000, Latency::NETWORK);
        let mut mixer = MicMixer::new(48_000);
        mixer.mix_into(&bus, &mut [0.0; 2], 2);
        bus.push_input(OWNER, [0.1; 4_000]);
        mixer.mix_into(&bus, &mut [0.0; 2], 2);
        assert!(bus.ring().available() > 48_000 * 3 / 1000);
        bus.push_input(OWNER, [0.1; 20_000]);
        mixer.mix_into(&bus, &mut [0.0; 2], 2);
        assert!(bus.ring().available() <= 48_000 * 8 / 1000);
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
