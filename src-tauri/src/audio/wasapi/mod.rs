//! Plumbing shared by the WASAPI backends used while the microphone is
//! monitored: the realtime worker thread and exclusive-mode device setup.

pub(crate) mod exclusive;
#[cfg(test)]
mod loopback;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::thread::{self, JoinHandle};
use windows::core::w;
use windows::Win32::Foundation::{CloseHandle, HANDLE, WAIT_OBJECT_0};
use windows::Win32::System::Com::{
    CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_MULTITHREADED,
};
use windows::Win32::System::Threading::{
    AvRevertMmThreadCharacteristics, AvSetMmThreadCharacteristicsW, CreateEventW,
    WaitForSingleObject,
};

const WAIT_TIMEOUT_MS: u32 = 200;

/// Reports whether a worker started. The body takes it once the stream runs.
pub(crate) type Ready = Option<mpsc::SyncSender<Result<(), String>>>;

pub(crate) fn report_ready(ready: &mut Ready) {
    if let Some(tx) = ready.take() {
        let _ = tx.send(Ok(()));
    }
}

/// A running realtime audio thread. Dropping it stops the stream.
pub(crate) struct Worker {
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl Drop for Worker {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

impl Worker {
    /// Runs `body` on a COM-initialized thread and returns once it reported
    /// ready. A failure before that is returned, so the caller can fall back;
    /// one after it raises `lost`.
    pub(crate) fn spawn(
        name: &'static str,
        lost: Arc<AtomicBool>,
        body: impl FnOnce(&AtomicBool, &mut Ready) -> Result<(), String> + Send + 'static,
    ) -> Result<Self, String> {
        let stop = Arc::new(AtomicBool::new(false));
        let (ready_tx, ready_rx) = mpsc::sync_channel(1);
        let thread_stop = stop.clone();
        let thread = thread::Builder::new()
            .name(name.to_owned())
            .spawn(move || {
                let mut ready = Some(ready_tx);
                let result = ComGuard::new().and_then(|_com| body(&thread_stop, &mut ready));
                if let Err(error) = result {
                    match ready.take() {
                        Some(tx) => {
                            let _ = tx.send(Err(error));
                        }
                        None => {
                            tracing::warn!("{name} stopped: {error}");
                            lost.store(true, Ordering::SeqCst);
                        }
                    }
                }
            })
            .map_err(|e| format!("failed to spawn {name}: {e}"))?;

        match ready_rx.recv() {
            Ok(Ok(())) => Ok(Self {
                stop,
                thread: Some(thread),
            }),
            Ok(Err(error)) => {
                let _ = thread.join();
                Err(error)
            }
            Err(_) => {
                let _ = thread.join();
                Err(format!("{name} exited before starting"))
            }
        }
    }
}

struct ComGuard;

impl ComGuard {
    fn new() -> Result<Self, String> {
        // SAFETY: called once on this thread before any other COM call on it,
        // and balanced by the `CoUninitialize` in `drop`.
        unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }
            .ok()
            .map_err(|e| format!("COM init: {e}"))?;
        Ok(Self)
    }
}

impl Drop for ComGuard {
    fn drop(&mut self) {
        // SAFETY: balances the successful `CoInitializeEx` in `new`.
        unsafe { CoUninitialize() };
    }
}

/// The auto-reset event WASAPI signals once per period.
pub(crate) struct Event(HANDLE);

impl Event {
    pub(crate) fn new() -> Result<Self, String> {
        // SAFETY: plain event creation with no name or security attributes.
        unsafe { CreateEventW(None, false, false, None) }
            .map(Self)
            .map_err(|e| format!("event: {e}"))
    }

    pub(crate) fn handle(&self) -> HANDLE {
        self.0
    }

    /// False on timeout, so the caller can look at its stop flag.
    pub(crate) fn wait(&self) -> bool {
        // SAFETY: the handle stays open for the life of `self`.
        unsafe { WaitForSingleObject(self.0, WAIT_TIMEOUT_MS) == WAIT_OBJECT_0 }
    }
}

impl Drop for Event {
    fn drop(&mut self) {
        // SAFETY: the handle came from `CreateEventW` and is closed only here.
        let _ = unsafe { CloseHandle(self.0) };
    }
}

/// Raises the current thread to the multimedia "Pro Audio" class while held.
pub(crate) struct ProAudio(Option<HANDLE>);

impl ProAudio {
    pub(crate) fn join() -> Self {
        let mut task_index = 0u32;
        // SAFETY: a static task name and a live out pointer.
        Self(unsafe { AvSetMmThreadCharacteristicsW(w!("Pro Audio"), &mut task_index) }.ok())
    }
}

impl Drop for ProAudio {
    fn drop(&mut self) {
        if let Some(handle) = self.0 {
            // SAFETY: the handle came from `AvSetMmThreadCharacteristicsW`.
            let _ = unsafe { AvRevertMmThreadCharacteristics(handle) };
        }
    }
}

/// A `WAVEFORMATEX` allocated by WASAPI with the COM task allocator.
pub(crate) struct CoFormat(pub(crate) *mut windows::Win32::Media::Audio::WAVEFORMATEX);

impl Drop for CoFormat {
    fn drop(&mut self) {
        // SAFETY: allocated by `GetMixFormat` with the COM task allocator.
        unsafe { CoTaskMemFree(Some(self.0.cast_const().cast())) };
    }
}
