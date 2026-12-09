use crate::audio::mic::{list_input_devices, MicBus, MicInput, MicInputDevice, MAX_GAIN};
use crate::commands::error::{internal_error, CommandResult};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use tauri::{AppHandle, Manager};

const SETTINGS_FILE: &str = "microphone.json";

/// Saved between launches. The monitor itself always starts off so the app
/// never opens a microphone (or starts feeding back) without a click.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct SavedMicrophone {
    device_id: Option<String>,
    gain: f32,
    reverb: f32,
}

impl Default for SavedMicrophone {
    fn default() -> Self {
        Self {
            device_id: None,
            gain: 1.0,
            reverb: 0.3,
        }
    }
}

#[derive(Default)]
struct Session {
    loaded: bool,
    saved: SavedMicrophone,
    active_device_name: Option<String>,
    error: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct MicrophoneState {
    pub enabled: bool,
    pub device_id: Option<String>,
    pub gain: f32,
    pub reverb: f32,
    pub max_gain: f32,
    pub active_device_name: Option<String>,
    pub error: Option<String>,
    pub devices: Vec<MicInputDevice>,
}

static INPUT: LazyLock<MicInput> = LazyLock::new(MicInput::default);
static SESSION: LazyLock<Mutex<Session>> = LazyLock::new(|| Mutex::new(Session::default()));

fn settings_path(app_handle: &AppHandle) -> CommandResult<PathBuf> {
    app_handle
        .path()
        .app_data_dir()
        .map(|dir| dir.join(SETTINGS_FILE))
        .map_err(|e| internal_error(format!("failed to get app data dir: {e}")))
}

fn load_saved(path: &Path) -> SavedMicrophone {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn store_saved(path: &Path, saved: &SavedMicrophone) -> CommandResult<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| internal_error(format!("failed to create settings dir: {e}")))?;
    }
    let text = serde_json::to_string_pretty(saved)
        .map_err(|e| internal_error(format!("failed to encode microphone settings: {e}")))?;
    std::fs::write(path, text)
        .map_err(|e| internal_error(format!("failed to save microphone settings: {e}")))
}

fn with_session<T>(
    app_handle: &AppHandle,
    update: impl FnOnce(&mut Session, &Path) -> CommandResult<T>,
) -> CommandResult<MicrophoneState> {
    let path = settings_path(app_handle)?;
    let mut session = SESSION
        .lock()
        .map_err(|_| internal_error("microphone settings lock was poisoned"))?;
    if !session.loaded {
        session.saved = load_saved(&path);
        session.loaded = true;
    }
    update(&mut session, &path)?;
    let bus = MicBus::global();
    bus.set_gain(session.saved.gain);
    bus.set_reverb(session.saved.reverb);
    Ok(snapshot(&session))
}

fn snapshot(session: &Session) -> MicrophoneState {
    let bus = MicBus::global();
    MicrophoneState {
        enabled: bus.enabled(),
        device_id: session.saved.device_id.clone(),
        gain: bus.gain(),
        reverb: bus.reverb(),
        max_gain: MAX_GAIN,
        active_device_name: session.active_device_name.clone(),
        error: session.error.clone(),
        devices: list_input_devices(),
    }
}

fn start_monitor(session: &mut Session) {
    match INPUT.open(session.saved.device_id.clone()) {
        Ok(name) => {
            session.active_device_name = Some(name);
            session.error = None;
            MicBus::global().set_enabled(true);
        }
        Err(error) => {
            stop_monitor(session);
            session.error = Some(error);
        }
    }
}

fn stop_monitor(session: &mut Session) {
    MicBus::global().set_enabled(false);
    INPUT.close();
    session.active_device_name = None;
    session.error = None;
}

#[tauri::command]
pub async fn get_microphone_state(app_handle: AppHandle) -> CommandResult<MicrophoneState> {
    with_session(&app_handle, |_, _| Ok(()))
}

#[tauri::command]
pub async fn set_microphone_enabled(
    app_handle: AppHandle,
    enabled: bool,
) -> CommandResult<MicrophoneState> {
    with_session(&app_handle, |session, _| {
        if enabled {
            start_monitor(session);
        } else {
            stop_monitor(session);
        }
        Ok(())
    })
}

#[tauri::command]
pub async fn set_microphone_device(
    app_handle: AppHandle,
    device_id: Option<String>,
) -> CommandResult<MicrophoneState> {
    with_session(&app_handle, |session, path| {
        session.saved.device_id = device_id;
        store_saved(path, &session.saved)?;
        if MicBus::global().enabled() {
            start_monitor(session);
        }
        Ok(())
    })
}

#[tauri::command]
pub async fn set_microphone_levels(
    app_handle: AppHandle,
    gain: f32,
    reverb: f32,
) -> CommandResult<MicrophoneState> {
    if !gain.is_finite() || !reverb.is_finite() {
        return Err(internal_error("microphone levels must be finite numbers"));
    }
    with_session(&app_handle, |session, path| {
        session.saved.gain = gain.clamp(0.0, MAX_GAIN);
        session.saved.reverb = reverb.clamp(0.0, 1.0);
        store_saved(path, &session.saved)
    })
}

#[cfg(test)]
mod tests {
    use super::{load_saved, store_saved, SavedMicrophone};

    #[test]
    fn saved_settings_round_trip_and_default_when_missing() {
        let dir = tempfile::tempdir().expect("temp dir");
        let path = dir.path().join("nested").join("microphone.json");
        assert_eq!(load_saved(&path), SavedMicrophone::default());
        let saved = SavedMicrophone {
            device_id: Some("wasapi:mic".to_owned()),
            gain: 1.5,
            reverb: 0.6,
        };
        store_saved(&path, &saved).expect("save");
        assert_eq!(load_saved(&path), saved);
    }

    #[test]
    fn corrupt_file_falls_back_to_defaults() {
        let dir = tempfile::tempdir().expect("temp dir");
        let path = dir.path().join("microphone.json");
        std::fs::write(&path, "{not json").expect("write");
        assert_eq!(load_saved(&path), SavedMicrophone::default());
    }
}
