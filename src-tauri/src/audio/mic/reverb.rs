//! Small Schroeder/Freeverb-style mono reverb for the live microphone. All
//! delay lines are allocated up front so `process` is allocation-free.

const COMB_TUNING: [usize; 8] = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const ALLPASS_TUNING: [usize; 4] = [556, 441, 341, 225];
const REFERENCE_RATE: f32 = 44_100.0;
const ROOM_FEEDBACK: f32 = 0.82;
const DAMPING: f32 = 0.3;
const ALLPASS_FEEDBACK: f32 = 0.5;
const INPUT_GAIN: f32 = 0.03;

struct Comb {
    buffer: Vec<f32>,
    index: usize,
    filter_store: f32,
}

impl Comb {
    fn new(length: usize) -> Self {
        Self {
            buffer: vec![0.0; length.max(1)],
            index: 0,
            filter_store: 0.0,
        }
    }

    fn process(&mut self, input: f32) -> f32 {
        let output = self.buffer[self.index];
        self.filter_store = output * (1.0 - DAMPING) + self.filter_store * DAMPING;
        self.buffer[self.index] = input + self.filter_store * ROOM_FEEDBACK;
        self.index = (self.index + 1) % self.buffer.len();
        output
    }

    fn reset(&mut self) {
        self.buffer.fill(0.0);
        self.filter_store = 0.0;
    }
}

struct Allpass {
    buffer: Vec<f32>,
    index: usize,
}

impl Allpass {
    fn new(length: usize) -> Self {
        Self {
            buffer: vec![0.0; length.max(1)],
            index: 0,
        }
    }

    fn process(&mut self, input: f32) -> f32 {
        let buffered = self.buffer[self.index];
        self.buffer[self.index] = input + buffered * ALLPASS_FEEDBACK;
        self.index = (self.index + 1) % self.buffer.len();
        buffered - input
    }

    fn reset(&mut self) {
        self.buffer.fill(0.0);
    }
}

pub struct Reverb {
    combs: Vec<Comb>,
    allpasses: Vec<Allpass>,
}

impl Reverb {
    pub fn new(sample_rate: u32) -> Self {
        let scale = sample_rate.max(1) as f32 / REFERENCE_RATE;
        let scaled = |length: usize| ((length as f32) * scale).round() as usize;
        Self {
            combs: COMB_TUNING.iter().map(|&n| Comb::new(scaled(n))).collect(),
            allpasses: ALLPASS_TUNING
                .iter()
                .map(|&n| Allpass::new(scaled(n)))
                .collect(),
        }
    }

    /// Returns the wet signal only.
    pub fn process(&mut self, input: f32) -> f32 {
        let excitation = input * INPUT_GAIN;
        let mut wet = 0.0;
        for comb in &mut self.combs {
            wet += comb.process(excitation);
        }
        for allpass in &mut self.allpasses {
            wet = allpass.process(wet);
        }
        wet
    }

    pub fn reset(&mut self) {
        self.combs.iter_mut().for_each(Comb::reset);
        self.allpasses.iter_mut().for_each(Allpass::reset);
    }
}

#[cfg(test)]
mod tests {
    use super::Reverb;

    #[test]
    fn silence_in_silence_out() {
        let mut reverb = Reverb::new(48_000);
        assert!((0..4_800).all(|_| reverb.process(0.0) == 0.0));
    }

    #[test]
    fn impulse_produces_a_bounded_decaying_tail() {
        let mut reverb = Reverb::new(48_000);
        reverb.process(1.0);
        let tail: Vec<f32> = (0..96_000).map(|_| reverb.process(0.0)).collect();
        assert!(tail.iter().all(|s| s.is_finite() && s.abs() < 1.0));
        let early: f32 = tail[..4_800].iter().map(|s| s.abs()).sum();
        let late: f32 = tail[91_200..].iter().map(|s| s.abs()).sum();
        assert!(early > 0.0);
        assert!(late < early * 0.05);
    }

    #[test]
    fn reset_clears_the_tail() {
        let mut reverb = Reverb::new(44_100);
        for _ in 0..2_000 {
            reverb.process(0.5);
        }
        reverb.reset();
        assert!((0..2_000).all(|_| reverb.process(0.0) == 0.0));
    }
}
