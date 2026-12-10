//! Exclusive-mode capture of a wired microphone on Windows.

use super::{Latency, MicBus};
use crate::audio::wasapi::{exclusive, report_ready, ProAudio, Ready, Worker};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use windows::Win32::Media::Audio::{eCapture, IAudioCaptureClient, AUDCLNT_BUFFERFLAGS_SILENT};

const PERIOD_FLOOR_HNS: i64 = 30_000;

/// Takes over the microphone with this WASAPI id (`None` for the default) and
/// feeds the bus as `owner`. Fails so the caller can fall back to cpal.
pub(super) fn start(id: Option<String>, lost: Arc<AtomicBool>) -> Result<(Worker, u64), String> {
    let (owner_tx, owner_rx) = std::sync::mpsc::sync_channel(1);
    let worker = Worker::spawn("wasapi-exclusive-input", lost, move |stop, ready| {
        capture_loop(id.as_deref(), &owner_tx, stop, ready)
    })?;
    let owner = owner_rx
        .recv()
        .map_err(|_| "the capture thread reported no owner".to_owned())?;
    Ok((worker, owner))
}

fn capture_loop(
    id: Option<&str>,
    owner_tx: &std::sync::mpsc::SyncSender<u64>,
    stop: &AtomicBool,
    ready: &mut Ready,
) -> Result<(), String> {
    let device = exclusive::endpoint(eCapture, id)?;
    let stream = exclusive::open(&device, PERIOD_FLOOR_HNS)?;
    // SAFETY: the client was initialized for capture just above.
    let capture: IAudioCaptureClient =
        unsafe { stream.client.GetService() }.map_err(|e| format!("capture client: {e}"))?;

    let channels = usize::from(stream.channels).max(1);
    let scale = 1.0 / channels as f32;
    let mut mono = vec![0.0f32; stream.frames as usize];
    let _priority = ProAudio::join();
    // SAFETY: initialized, with an event handle set.
    unsafe { stream.client.Start() }.map_err(|e| format!("start: {e}"))?;

    let bus = MicBus::global();
    let owner = bus.attach_input(stream.sample_rate, Latency::WIRED);
    let _ = owner_tx.send(owner);
    tracing::info!(
        "exclusive capture: {} frames per period at {} Hz, {} channels, {:?}",
        stream.frames,
        stream.sample_rate,
        stream.channels,
        stream.sample
    );
    report_ready(ready);

    let result = (|| {
        while !stop.load(Ordering::SeqCst) {
            if !stream.event.wait() {
                continue;
            }
            let (mut data, mut frames, mut flags) = (std::ptr::null_mut(), 0u32, 0u32);
            // SAFETY: live out pointers; released below.
            unsafe { capture.GetBuffer(&mut data, &mut frames, &mut flags, None, None) }
                .map_err(|e| format!("get buffer: {e}"))?;
            if frames > 0 {
                mono.resize(frames as usize, 0.0);
                if flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 {
                    mono.fill(0.0);
                } else {
                    // SAFETY: WASAPI hands out `frames` frames of the
                    // negotiated layout until `ReleaseBuffer`.
                    let bytes = unsafe {
                        std::slice::from_raw_parts(data, frames as usize * stream.frame_bytes())
                    };
                    for (frame, out) in bytes.chunks_exact(stream.frame_bytes()).zip(&mut mono) {
                        *out = frame
                            .chunks_exact(stream.sample.bytes())
                            .map(|s| stream.sample.decode(s))
                            .sum::<f32>()
                            * scale;
                    }
                }
                bus.record_input_delay(stream.delay());
                bus.push_input(owner, mono.iter().copied());
            }
            // SAFETY: releases the buffer taken above.
            unsafe { capture.ReleaseBuffer(frames) }.map_err(|e| format!("release buffer: {e}"))?;
        }
        Ok(())
    })();
    // SAFETY: stops the stream started above.
    let _ = unsafe { stream.client.Stop() };
    result
}
