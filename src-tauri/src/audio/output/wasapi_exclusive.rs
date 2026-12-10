//! Exclusive-mode Windows output, the opt-in "ultra low latency" setting.

use super::cpal_stream::{make_renderer, OutputSources};
use crate::audio::mic::MicBus;
use crate::audio::wasapi::{self, exclusive, report_ready, ProAudio, Ready, Worker};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use windows::Win32::Media::Audio::{eRender, IAudioRenderClient};

/// 3 ms: shorter leaves the render (stems, pitch shift, EQ) too little time.
const PERIOD_FLOOR_HNS: i64 = 30_000;

/// Takes over the default output device. Fails, so the caller falls back to
/// the shared mode, when the driver refuses or another app holds it.
pub(super) fn start(
    sources: OutputSources,
    device_lost: Arc<AtomicBool>,
) -> Result<Worker, String> {
    Worker::spawn("wasapi-exclusive-output", device_lost, |stop, ready| {
        render_loop(sources, stop, ready)
    })
}

fn render_loop(sources: OutputSources, stop: &AtomicBool, ready: &mut Ready) -> Result<(), String> {
    let device = wasapi::exclusive::endpoint(eRender, None)?;
    let stream = exclusive::open(&device, PERIOD_FLOOR_HNS)?;
    // SAFETY: the client was initialized for rendering just above.
    let render_client: IAudioRenderClient =
        unsafe { stream.client.GetService() }.map_err(|e| format!("render client: {e}"))?;

    let mut render = make_renderer(sources, stream.sample_rate, stream.channels);
    let samples = stream.frames as usize * usize::from(stream.channels);
    let mut scratch = vec![0.0f32; samples];
    let _priority = ProAudio::join();

    // Fills the next whole buffer; WASAPI wants one before `Start` too.
    let mut fill = || -> Result<(), String> {
        // SAFETY: an exclusive event-driven stream hands out its whole buffer.
        let data = unsafe { render_client.GetBuffer(stream.frames) }
            .map_err(|e| format!("get buffer: {e}"))?;
        // SAFETY: `frames` frames of the negotiated layout, until
        // `ReleaseBuffer` below.
        let bytes = unsafe {
            std::slice::from_raw_parts_mut(data, stream.frames as usize * stream.frame_bytes())
        };
        render(&mut scratch);
        for (sample, out) in scratch
            .iter()
            .zip(bytes.chunks_exact_mut(stream.sample.bytes()))
        {
            stream.sample.encode(*sample, out);
        }
        // SAFETY: releases the buffer taken above.
        unsafe { render_client.ReleaseBuffer(stream.frames, 0) }
            .map_err(|e| format!("release buffer: {e}"))?;
        MicBus::global().record_output_delay(stream.delay());
        Ok(())
    };

    fill()?;
    // SAFETY: initialized, with an event handle set.
    unsafe { stream.client.Start() }.map_err(|e| format!("start: {e}"))?;
    tracing::info!(
        "exclusive output: {} frames per period at {} Hz, {} channels, {:?}",
        stream.frames,
        stream.sample_rate,
        stream.channels,
        stream.sample
    );
    report_ready(ready);

    // A wake this late means the device ran out: an audible click.
    let period = Duration::from_secs_f64(f64::from(stream.frames) / f64::from(stream.sample_rate));
    let mut woke = Instant::now();
    let mut late = 0u32;
    let result = (|| {
        while !stop.load(Ordering::SeqCst) {
            if stream.event.wait() {
                if woke.elapsed() > period * 2 {
                    late += 1;
                    if late.is_power_of_two() {
                        tracing::warn!("exclusive output woke late {late} times");
                    }
                }
                woke = Instant::now();
                fill()?;
            }
        }
        Ok(())
    })();
    // SAFETY: stops the stream started above.
    let _ = unsafe { stream.client.Stop() };
    result
}
