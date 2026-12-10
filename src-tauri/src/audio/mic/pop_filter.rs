//! Removes the low thump a close microphone picks up on "p" and "b": a
//! high-pass whose cutoff jumps up, with the level ducked, while the signal
//! is mostly low end. A burst is short, so one that stays is a sung note and
//! the filter lets go of it. Sample by sample with no lookahead, so it adds
//! no buffering delay.

use std::f32::consts::{PI, SQRT_2};

/// Cutoff while singing normally: below most sung notes.
const REST_HZ: f32 = 90.0;
/// Cutoff at the height of a pop.
const POP_HZ: f32 = 400.0;
/// The detector listens below this.
const DETECT_HZ: f32 = 110.0;
/// Low end quieter than this (-40 dBFS) is never treated as a pop.
const FLOOR: f32 = 0.01;
/// Share of the peak level below `DETECT_HZ` where the filter starts to act.
const RATIO_START: f32 = 0.4;
/// Further share over which it acts fully.
const RATIO_SPAN: f32 = 0.3;
/// Level taken off the whole signal at the height of a pop (about -8 dB).
const DUCK: f32 = 0.6;
const ATTACK_MS: f32 = 0.5;
const RELEASE_MS: f32 = 80.0;
/// Smoothing of the "has been acting" measure that tells notes from bursts.
const HOLD_MS: f32 = 120.0;
/// That measure where the filter starts to let go, and the span until it has.
const HOLD_START: f32 = 0.55;
const HOLD_SPAN: f32 = 0.2;

/// Second-order state variable filter, stable while its cutoff moves.
#[derive(Default)]
struct Svf {
    s1: f32,
    s2: f32,
}

impl Svf {
    /// Returns `(low, high)` for the input at the prewarped cutoff `g`.
    fn split(&mut self, input: f32, g: f32) -> (f32, f32) {
        let a1 = 1.0 / (1.0 + g * (g + SQRT_2));
        let a2 = g * a1;
        let v3 = input - self.s2;
        let band = a1 * self.s1 + a2 * v3;
        let low = self.s2 + a2 * self.s1 + g * a2 * v3;
        self.s1 = 2.0 * band - self.s1;
        self.s2 = 2.0 * low - self.s2;
        (low, input - SQRT_2 * band - low)
    }
}

pub struct PopFilter {
    /// Two cascaded sections each, for 24 dB per octave.
    detector: [Svf; 2],
    filter: [Svf; 2],
    detect_g: f32,
    rest_g: f32,
    pop_g: f32,
    attack: f32,
    release: f32,
    hold: f32,
    held: f32,
    low_level: f32,
    full_level: f32,
}

impl PopFilter {
    pub fn new(sample_rate: u32) -> Self {
        let rate = sample_rate.max(1) as f32;
        let prewarp = |hz: f32| (PI * (hz / rate).min(0.45)).tan();
        let smoothing = |ms: f32| 1.0 - (-1000.0 / (ms * rate)).exp();
        Self {
            detector: Default::default(),
            filter: Default::default(),
            detect_g: prewarp(DETECT_HZ),
            rest_g: prewarp(REST_HZ),
            pop_g: prewarp(POP_HZ),
            attack: smoothing(ATTACK_MS),
            release: smoothing(RELEASE_MS),
            hold: smoothing(HOLD_MS),
            held: 0.0,
            low_level: 0.0,
            full_level: 0.0,
        }
    }

    pub fn process(&mut self, input: f32) -> f32 {
        let input = if input.is_finite() { input } else { 0.0 };
        let mut low = input;
        for section in &mut self.detector {
            low = section.split(low, self.detect_g).0;
        }
        self.low_level = self.follow(self.low_level, low.abs());
        self.full_level = self.follow(self.full_level, input.abs());
        let mut amount = if self.low_level > FLOOR {
            let ratio = self.low_level / self.full_level.max(self.low_level);
            ((ratio - RATIO_START) / RATIO_SPAN).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let acting = if amount > 0.05 { 1.0 } else { 0.0 };
        self.held += (acting - self.held) * self.hold;
        amount *= 1.0 - ((self.held - HOLD_START) / HOLD_SPAN).clamp(0.0, 1.0);

        let g = self.rest_g + (self.pop_g - self.rest_g) * amount;
        let mut output = input;
        for section in &mut self.filter {
            output = section.split(output, g).1;
        }
        output * (1.0 - DUCK * amount)
    }

    pub fn reset(&mut self) {
        self.detector = Default::default();
        self.filter = Default::default();
        self.held = 0.0;
        self.low_level = 0.0;
        self.full_level = 0.0;
    }

    fn follow(&self, level: f32, input: f32) -> f32 {
        let coefficient = if input > level {
            self.attack
        } else {
            self.release
        };
        level + (input - level) * coefficient
    }
}

#[cfg(test)]
mod tests {
    use super::PopFilter;
    use std::f32::consts::TAU;

    const RATE: u32 = 48_000;

    /// Peak output over the second half of a one second tone.
    fn settled_peak(hz: f32, amplitude: f32) -> f32 {
        let mut filter = PopFilter::new(RATE);
        (0..RATE)
            .map(|n| filter.process(amplitude * (TAU * hz * n as f32 / RATE as f32).sin()))
            .skip(RATE as usize / 2)
            .fold(0.0, |peak, sample| peak.max(sample.abs()))
    }

    #[test]
    fn voice_range_passes_through() {
        assert!(settled_peak(220.0, 0.5) > 0.47);
        assert!(settled_peak(1_000.0, 0.5) > 0.49);
    }

    #[test]
    fn rumble_is_cut_hard() {
        let peak = settled_peak(40.0, 0.8);
        assert!(peak < 0.08, "peak {peak}");
    }

    #[test]
    fn a_thump_loses_most_of_its_level() {
        let mut filter = PopFilter::new(RATE);
        let peak = (0..RATE / 5)
            .map(|n| {
                let t = n as f32 / RATE as f32;
                filter.process(0.8 * (-t / 0.025).exp() * (TAU * 90.0 * t).sin())
            })
            .fold(0.0f32, |peak, sample| peak.max(sample.abs()));
        // The unfiltered burst peaks near 0.72.
        assert!(peak < 0.32, "peak {peak}");
    }

    #[test]
    fn a_held_low_note_is_let_through() {
        // About -4 dB from the resting high-pass, and no ducking on top.
        assert!(settled_peak(110.0, 0.5) > 0.28);
    }

    #[test]
    fn the_cutoff_comes_back_down_after_a_pop() {
        let mut filter = PopFilter::new(RATE);
        for n in 0..RATE / 20 {
            filter.process(0.8 * (TAU * 40.0 * n as f32 / RATE as f32).sin());
        }
        let peak = (0..RATE)
            .map(|n| filter.process(0.5 * (TAU * 220.0 * n as f32 / RATE as f32).sin()))
            .skip(RATE as usize / 2)
            .fold(0.0f32, |peak, sample| peak.max(sample.abs()));
        assert!(peak > 0.47, "peak {peak}");
    }
}
