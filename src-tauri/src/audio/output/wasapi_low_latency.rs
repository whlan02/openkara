//! Windows output for live microphone monitoring. The delay before the singer
//! hears themself is mostly audio already queued in the device buffer, and cpal
//! keeps about two engine periods there. This backend queues a period and a
//! quarter, and asks `IAudioClient3` (Windows 10 and later) for a shorter
//! engine period where the driver supports one. Unlike exclusive mode, other
//! apps keep their sound.

use super::cpal_stream::{make_renderer, OutputSources};
use crate::audio::mic::MicBus;
use crate::audio::wasapi::{report_ready, CoFormat, Event, ProAudio, Ready, Worker};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use windows::core::GUID;
use windows::Win32::Media::Audio::{
    eConsole, eRender, IAudioClient3, IAudioRenderClient, IMMDeviceEnumerator, MMDeviceEnumerator,
    AUDCLNT_STREAMFLAGS_EVENTCALLBACK, WAVEFORMATEX, WAVEFORMATEXTENSIBLE,
};
use windows::Win32::Media::KernelStreaming::WAVE_FORMAT_EXTENSIBLE;
use windows::Win32::Media::Multimedia::{KSDATAFORMAT_SUBTYPE_IEEE_FLOAT, WAVE_FORMAT_IEEE_FLOAT};
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};

/// Shortest engine period worth asking for: about 5 ms at 48 kHz. Shorter
/// periods leave the render (stems, pitch shift, EQ) too little time.
const MIN_PERIOD_FRAMES: u32 = 240;

/// Opens the default render endpoint with the shortest supported engine
/// period and a short queue. Fails, so the caller falls back to cpal, when the
/// mix format is not 32-bit float or the engine reports no periods.
pub(super) fn start(
    sources: OutputSources,
    device_lost: Arc<AtomicBool>,
) -> Result<Worker, String> {
    Worker::spawn("wasapi-low-latency", device_lost, |stop, ready| {
        // SAFETY: plain COM calls on interfaces the worker thread owns; every
        // out pointer handed to WASAPI points at a live local.
        unsafe { render_loop(sources, stop, ready) }
    })
}

// Every block below is the same kind of call, covered by the `SAFETY` note at
// the one call site in `start`.
#[allow(clippy::undocumented_unsafe_blocks)]
unsafe fn render_loop(
    sources: OutputSources,
    stop: &AtomicBool,
    ready: &mut Ready,
) -> Result<(), String> {
    let enumerator: IMMDeviceEnumerator =
        unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }
            .map_err(|e| format!("device enumerator: {e}"))?;
    let device = unsafe { enumerator.GetDefaultAudioEndpoint(eRender, eConsole) }
        .map_err(|e| format!("default output device: {e}"))?;
    let client: IAudioClient3 =
        unsafe { device.Activate(CLSCTX_ALL, None) }.map_err(|e| format!("IAudioClient3: {e}"))?;

    let format = unsafe { client.GetMixFormat() }.map_err(|e| format!("mix format: {e}"))?;
    let format_guard = CoFormat(format);
    let (sample_rate, channels) = unsafe { float_layout(format_guard.0) }?;

    let (mut default_period, mut fundamental, mut min_period, mut max_period) = (0, 0, 0, 0);
    unsafe {
        client.GetSharedModeEnginePeriod(
            format_guard.0,
            &mut default_period,
            &mut fundamental,
            &mut min_period,
            &mut max_period,
        )
    }
    .map_err(|e| format!("engine periods: {e}"))?;
    let period = choose_period(default_period, fundamental, min_period, max_period)
        .ok_or_else(|| "the engine reports no periods".to_owned())?;

    unsafe {
        client.InitializeSharedAudioStream(
            AUDCLNT_STREAMFLAGS_EVENTCALLBACK,
            period,
            format_guard.0,
            None::<*const GUID>,
        )
    }
    .map_err(|e| format!("initialize: {e}"))?;
    drop(format_guard);

    let event = Event::new()?;
    unsafe { client.SetEventHandle(event.handle()) }.map_err(|e| format!("event handle: {e}"))?;
    let buffer_frames = unsafe { client.GetBufferSize() }.map_err(|e| format!("buffer: {e}"))?;
    let stream_latency = unsafe { client.GetStreamLatency() }
        .map(|hundred_ns| Duration::from_nanos(u64::try_from(hundred_ns).unwrap_or(0) * 100))
        .unwrap_or_default();
    let render_client: IAudioRenderClient =
        unsafe { client.GetService() }.map_err(|e| format!("render client: {e}"))?;

    let mut render = make_renderer(sources, sample_rate, channels);
    let channels = usize::from(channels);

    let _priority = ProAudio::join();

    unsafe { client.Start() }.map_err(|e| format!("start: {e}"))?;
    tracing::info!(
        "low-latency output: {period} frames per period (default {default_period}), {buffer_frames}-frame buffer at {sample_rate} Hz"
    );
    report_ready(ready);

    // Frames kept queued: what the engine takes in one pass plus a margin that
    // grows if the render thread ever wakes to an empty buffer.
    let mut target = (period + period / 4).min(buffer_frames);
    let mut primed = false;

    let result = (|| {
        while !stop.load(Ordering::SeqCst) {
            if !event.wait() {
                continue;
            }
            let padding =
                unsafe { client.GetCurrentPadding() }.map_err(|e| format!("padding: {e}"))?;
            if primed && padding == 0 && target < buffer_frames {
                target = (target + period / 4).min(buffer_frames);
                tracing::info!("low-latency output ran dry; queue is now {target} frames");
            }
            let frames = target.saturating_sub(padding);
            if frames == 0 {
                continue;
            }
            let data = unsafe { render_client.GetBuffer(frames) }
                .map_err(|e| format!("get buffer: {e}"))?;
            // SAFETY: WASAPI hands out `frames` frames of the float mix format,
            // checked in `float_layout`, until `ReleaseBuffer` below.
            let samples = unsafe {
                std::slice::from_raw_parts_mut(data.cast::<f32>(), frames as usize * channels)
            };
            render(samples);
            unsafe { render_client.ReleaseBuffer(frames, 0) }
                .map_err(|e| format!("release buffer: {e}"))?;
            primed = true;
            MicBus::global().record_output_delay(
                Duration::from_secs_f64(f64::from(padding + frames) / f64::from(sample_rate))
                    + stream_latency,
            );
        }
        Ok(())
    })();

    let _ = unsafe { client.Stop() };
    result
}

/// Sample rate and channel count when the mix format is 32-bit float, the
/// shared-mode engine's usual format; anything else falls back to cpal.
unsafe fn float_layout(format: *const WAVEFORMATEX) -> Result<(u32, u16), String> {
    // SAFETY: `format` points at the engine's mix format; the extensible
    // header is read only when the tag says it is there.
    let header = unsafe { *format };
    let tag = u32::from(header.wFormatTag);
    let is_float = if tag == WAVE_FORMAT_IEEE_FLOAT {
        true
    } else if tag == WAVE_FORMAT_EXTENSIBLE {
        // SAFETY: the extensible tag guarantees the longer header is present.
        let extensible = unsafe { std::ptr::read_unaligned(format.cast::<WAVEFORMATEXTENSIBLE>()) };
        // The struct is packed: copy the field out before comparing.
        let subformat = extensible.SubFormat;
        subformat == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT
    } else {
        false
    };
    let bits = header.wBitsPerSample;
    if !is_float || bits != 32 || header.nChannels == 0 {
        return Err(format!(
            "mix format is not 32-bit float (tag {tag}, {bits} bits)"
        ));
    }
    Ok((header.nSamplesPerSec, header.nChannels))
}

/// The shortest allowed period of at least `MIN_PERIOD_FRAMES`, never longer
/// than the default.
fn choose_period(default: u32, fundamental: u32, min: u32, max: u32) -> Option<u32> {
    if fundamental == 0 || min == 0 {
        return None;
    }
    let wanted = MIN_PERIOD_FRAMES.max(min);
    let period = min + wanted.saturating_sub(min).div_ceil(fundamental) * fundamental;
    let period = period.min(max.max(min));
    Some(period.min(default))
}

#[cfg(test)]
mod tests {
    use super::choose_period;

    #[test]
    fn picks_the_shortest_period_at_or_above_the_floor() {
        // Typical HD Audio driver: 10 ms default, 2.67 ms steps at 48 kHz.
        assert_eq!(choose_period(480, 128, 128, 480), Some(256));
        assert_eq!(choose_period(480, 16, 32, 480), Some(240));
    }

    #[test]
    fn keeps_the_default_when_the_driver_has_no_shorter_period() {
        assert_eq!(choose_period(480, 480, 480, 480), Some(480));
        assert_eq!(choose_period(480, 0, 0, 0), None);
    }
}
