use crate::commands::error::{internal_error, CommandResult};
use crate::phone_mic::{self, remote, PhoneUser};
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager};

/// Phone Remote is off at every launch (ADR 0054).
#[derive(Debug, Serialize)]
pub struct PhoneRemoteState {
    pub enabled: bool,
    pub urls: Vec<String>,
    pub clients: usize,
}

fn snapshot() -> PhoneRemoteState {
    PhoneRemoteState {
        enabled: remote::enabled(),
        urls: phone_mic::phone_urls(),
        clients: remote::client_count(),
    }
}

#[tauri::command]
pub async fn get_phone_remote_state() -> CommandResult<PhoneRemoteState> {
    Ok(snapshot())
}

#[tauri::command]
pub async fn set_phone_remote_enabled(
    app_handle: AppHandle,
    enabled: bool,
) -> CommandResult<PhoneRemoteState> {
    remote::set_app_handle(&app_handle);
    if enabled {
        let dir = app_handle
            .path()
            .app_data_dir()
            .map_err(|e| internal_error(format!("failed to get app data dir: {e}")))?;
        phone_mic::server()
            .start(PhoneUser::Remote, &phone_mic::cert_path(dir))
            .map_err(internal_error)?;
        remote::set_enabled(true);
    } else {
        remote::set_enabled(false);
        phone_mic::server().stop(PhoneUser::Remote);
    }
    Ok(snapshot())
}

/// New QR code: a new pairing token; every phone has to scan again.
#[tauri::command]
pub async fn renew_phone_link() -> CommandResult<PhoneRemoteState> {
    phone_mic::renew_token();
    Ok(snapshot())
}

#[tauri::command]
pub async fn publish_phone_remote_state(state: Value) -> CommandResult<()> {
    remote::publish(&state);
    Ok(())
}

#[tauri::command]
pub async fn reply_phone_remote(
    client: u64,
    id: u64,
    ok: bool,
    result: Value,
) -> CommandResult<()> {
    remote::reply(client, id, ok, &result);
    Ok(())
}
