//! Manual measurement of the real round trip on this machine: play a short
//! click through the speakers, hear it back on the default microphone.
//!
//! `cargo test --lib -- --ignored --nocapture measure_round_trip`
//!
//! The time is from writing the click to the software receiving it, so it
//! covers output buffer, converters, the air gap and the capture buffer. The
//! app adds its own jitter backlog on top.

use super::{exclusive, report_ready, ProAudio, Worker};
use cpal::traits::{DeviceTrait, HostTrait};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};
use windows::Win32::Media::Audio::{eCapture, eRender, IAudioCaptureClient, IAudioRenderClient};

const CLICKS: usize = 12;
const SETTLE: Duration = Duration::from_millis(1_000);
const SPACING: Duration = Duration::from_millis(400);
const INPUT_FLOOR_HNS: i64 = 30_000;

fn clicker(
    id: Option<String>,
    floor: i64,
    clicks: mpsc::Sender<Instant>,
) -> Result<Worker, String> {
    Worker::spawn("loopback-render", Arc::default(), move |stop, ready| {
        let device = exclusive::endpoint(eRender, id.as_deref())?;
        let stream = exclusive::open(&device, floor)?;
        // SAFETY: the client was initialized for rendering just above.
        let render: IAudioRenderClient =
            unsafe { stream.client.GetService() }.map_err(|e| format!("render client: {e}"))?;
        let _priority = ProAudio::join();
        let started = Instant::now();
        let mut next = SETTLE;
        let mut sent = 0;
        // Frames of the current click still to write, and its running phase.
        let (mut left, mut position) = (0u32, 0u32);
        let mut fill = || -> Result<(), String> {
            // SAFETY: the whole buffer of the negotiated layout, until
            // `ReleaseBuffer`.
            let bytes = unsafe {
                let data = render
                    .GetBuffer(stream.frames)
                    .map_err(|e| format!("get buffer: {e}"))?;
                std::slice::from_raw_parts_mut(data, stream.frames as usize * stream.frame_bytes())
            };
            let click = left == 0 && sent < CLICKS && started.elapsed() >= next;
            if click {
                // 12 ms whatever the period: noise suppression can swallow less.
                left = stream.sample_rate * 12 / 1000;
                position = 0;
            }
            for frame in bytes.chunks_exact_mut(stream.frame_bytes()) {
                // 2 kHz, loud enough to stand out of room noise.
                let phase = position as f32 * 2_000.0 / stream.sample_rate as f32;
                let value = if left > 0 {
                    left -= 1;
                    position += 1;
                    (phase * std::f32::consts::TAU).cos() * 0.8
                } else {
                    0.0
                };
                for sample in frame.chunks_exact_mut(stream.sample.bytes()) {
                    stream.sample.encode(value, sample);
                }
            }
            // SAFETY: releases the buffer taken above.
            unsafe { render.ReleaseBuffer(stream.frames, 0) }
                .map_err(|e| format!("release buffer: {e}"))?;
            if click {
                let _ = clicks.send(Instant::now());
                next += SPACING;
                sent += 1;
            }
            Ok(())
        };
        fill()?;
        // SAFETY: initialized, with an event handle set.
        unsafe { stream.client.Start() }.map_err(|e| format!("start: {e}"))?;
        println!(
            "output: {} frames at {} Hz",
            stream.frames, stream.sample_rate
        );
        report_ready(ready);
        while !stop.load(Ordering::SeqCst) {
            if stream.event.wait() {
                fill()?;
            }
        }
        Ok(())
    })
}

fn listener(heard: mpsc::Sender<Instant>) -> Result<Worker, String> {
    Worker::spawn("loopback-capture", Arc::default(), move |stop, ready| {
        capture(&heard, stop, ready)
    })
}

fn capture(
    heard: &mpsc::Sender<Instant>,
    stop: &AtomicBool,
    ready: &mut super::Ready,
) -> Result<(), String> {
    let device = exclusive::endpoint(eCapture, None)?;
    let stream = exclusive::open(&device, INPUT_FLOOR_HNS)?;
    // SAFETY: the client was initialized for capture just above.
    let capture: IAudioCaptureClient =
        unsafe { stream.client.GetService() }.map_err(|e| format!("capture client: {e}"))?;
    let _priority = ProAudio::join();
    // SAFETY: initialized, with an event handle set.
    unsafe { stream.client.Start() }.map_err(|e| format!("start: {e}"))?;
    println!(
        "input: {} frames at {} Hz",
        stream.frames, stream.sample_rate
    );
    report_ready(ready);

    let started = Instant::now();
    let mut noise = 0.0f32;
    let mut quiet_until = SETTLE - Duration::from_millis(100);
    let mut announced = false;
    while !stop.load(Ordering::SeqCst) {
        if !stream.event.wait() {
            continue;
        }
        let (mut data, mut frames, mut flags) = (std::ptr::null_mut(), 0u32, 0u32);
        // SAFETY: live out pointers; released below.
        unsafe { capture.GetBuffer(&mut data, &mut frames, &mut flags, None, None) }
            .map_err(|e| format!("get buffer: {e}"))?;
        let now = Instant::now();
        let mut peak = 0.0f32;
        if frames > 0 {
            // SAFETY: `frames` frames until `ReleaseBuffer`.
            let bytes =
                unsafe { std::slice::from_raw_parts(data, frames as usize * stream.frame_bytes()) };
            for sample in bytes.chunks_exact(stream.sample.bytes()) {
                peak = peak.max(stream.sample.decode(sample).abs());
            }
        }
        // SAFETY: releases the buffer taken above.
        unsafe { capture.ReleaseBuffer(frames) }.map_err(|e| format!("release buffer: {e}"))?;

        let elapsed = started.elapsed();
        if elapsed < quiet_until {
            // The first packets of a stream can pop; skip them.
            if elapsed > Duration::from_millis(200) && !announced {
                noise = noise.max(peak);
            }
        } else {
            let threshold = (noise * 4.0).max(0.01);
            if !announced {
                println!("room noise peak {noise:.4}, threshold {threshold:.4}");
                announced = true;
            }
            if peak > threshold {
                let _ = heard.send(now);
                quiet_until = elapsed + SPACING / 2;
            }
        }
    }
    Ok(())
}

#[test]
#[ignore = "plays clicks through the speakers and records them"]
fn measure_round_trip() {
    let host = cpal::default_host();
    let name = |device: Option<cpal::Device>| device.map(|d| d.to_string());
    // `LOOPBACK_OUTPUT=<part of a device name>` measures another output.
    let wanted = std::env::var("LOOPBACK_OUTPUT").ok();
    let chosen = wanted.as_ref().map(|part| {
        host.output_devices()
            .expect("output devices")
            .find(|d| d.to_string().contains(part))
            .expect("no output device with that name")
    });
    let id = chosen.as_ref().map(|d| {
        let id = d.id().expect("device id").to_string();
        id.split_once(':')
            .map_or(id.clone(), |(_, rest)| rest.to_owned())
    });
    println!(
        "speakers: {:?}",
        name(chosen.or_else(|| host.default_output_device()))
    );
    println!("microphone: {:?}", name(host.default_input_device()));

    for floor in [50_000, 30_000] {
        println!("--- output period {} ms ---", floor / 10_000);
        let (click_tx, clicks) = mpsc::channel();
        let (heard_tx, heard) = mpsc::channel();
        let listening = listener(heard_tx).expect("capture");
        let playing = clicker(id.clone(), floor, click_tx).expect("render");
        std::thread::sleep(SETTLE + SPACING * (CLICKS as u32 + 1));
        drop(playing);
        drop(listening);

        let heard: Vec<Instant> = heard.try_iter().collect();
        let mut trips: Vec<f64> = clicks
            .try_iter()
            .filter_map(|sent| {
                let first = heard.iter().find(|&&at| at > sent)?;
                let trip = first.duration_since(sent);
                (trip < SPACING / 2).then_some(trip.as_secs_f64() * 1000.0)
            })
            .collect();
        trips.sort_by(f64::total_cmp);
        match trips.as_slice() {
            [] => println!("no click was heard ({} detections)", heard.len()),
            all => println!(
                "heard {}/{CLICKS}: median {:.1} ms, min {:.1}, max {:.1}",
                all.len(),
                all[all.len() / 2],
                all[0],
                all[all.len() - 1]
            ),
        }
    }
}
