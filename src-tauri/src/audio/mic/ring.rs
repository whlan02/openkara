use std::sync::atomic::{AtomicU32, AtomicUsize, Ordering};

/// Single-producer single-consumer ring of mono `f32` samples shared between
/// the microphone input callback and the realtime output callback (ADR 0005).
pub struct MicRing {
    slots: Box<[AtomicU32]>,
    mask: usize,
    write: AtomicUsize,
    read: AtomicUsize,
}

impl MicRing {
    pub fn with_capacity_pow2(capacity: usize) -> Self {
        let capacity = capacity.max(2).next_power_of_two();
        let slots = (0..capacity).map(|_| AtomicU32::new(0)).collect();
        Self {
            slots,
            mask: capacity - 1,
            write: AtomicUsize::new(0),
            read: AtomicUsize::new(0),
        }
    }

    pub fn capacity(&self) -> usize {
        self.mask + 1
    }

    pub fn available(&self) -> usize {
        let write = self.write.load(Ordering::Acquire);
        let read = self.read.load(Ordering::Acquire);
        write.wrapping_sub(read)
    }

    pub fn push(&self, samples: impl IntoIterator<Item = f32>) -> usize {
        let write = self.write.load(Ordering::Relaxed);
        let read = self.read.load(Ordering::Acquire);
        let free = self.capacity() - write.wrapping_sub(read);
        let mut written = 0;
        for sample in samples.into_iter().take(free) {
            self.slots[write.wrapping_add(written) & self.mask]
                .store(sample.to_bits(), Ordering::Relaxed);
            written += 1;
        }
        self.write
            .store(write.wrapping_add(written), Ordering::Release);
        written
    }

    pub fn pop(&self) -> Option<f32> {
        let read = self.read.load(Ordering::Relaxed);
        let write = self.write.load(Ordering::Acquire);
        if read == write {
            return None;
        }
        let bits = self.slots[read & self.mask].load(Ordering::Relaxed);
        self.read.store(read.wrapping_add(1), Ordering::Release);
        Some(f32::from_bits(bits))
    }

    /// Consumer-side: drop the oldest `count` samples.
    pub fn skip(&self, count: usize) {
        let read = self.read.load(Ordering::Relaxed);
        let write = self.write.load(Ordering::Acquire);
        let count = count.min(write.wrapping_sub(read));
        self.read.store(read.wrapping_add(count), Ordering::Release);
    }

    /// Consumer-side: discard everything queued.
    pub fn clear(&self) {
        let write = self.write.load(Ordering::Acquire);
        self.read.store(write, Ordering::Release);
    }
}

#[cfg(test)]
mod tests {
    use super::MicRing;

    #[test]
    fn push_then_pop_preserves_order() {
        let ring = MicRing::with_capacity_pow2(8);
        assert_eq!(ring.push([0.1, 0.2, 0.3]), 3);
        assert_eq!(ring.available(), 3);
        assert_eq!(ring.pop(), Some(0.1));
        assert_eq!(ring.pop(), Some(0.2));
        assert_eq!(ring.pop(), Some(0.3));
        assert_eq!(ring.pop(), None);
    }

    #[test]
    fn push_drops_samples_that_do_not_fit() {
        let ring = MicRing::with_capacity_pow2(4);
        assert_eq!(ring.push([1.0; 6]), 4);
        assert_eq!(ring.available(), 4);
    }

    #[test]
    fn skip_and_clear_bound_the_backlog() {
        let ring = MicRing::with_capacity_pow2(16);
        ring.push((0..10).map(|i| i as f32));
        ring.skip(7);
        assert_eq!(ring.pop(), Some(7.0));
        ring.clear();
        assert_eq!(ring.available(), 0);
        ring.skip(100);
        assert_eq!(ring.available(), 0);
    }

    #[test]
    fn wraps_around_the_buffer() {
        let ring = MicRing::with_capacity_pow2(4);
        for round in 0..10 {
            let base = round as f32 * 10.0;
            ring.push([base, base + 1.0, base + 2.0]);
            assert_eq!(ring.pop(), Some(base));
            assert_eq!(ring.pop(), Some(base + 1.0));
            assert_eq!(ring.pop(), Some(base + 2.0));
        }
    }
}
