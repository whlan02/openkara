//! Phone Remote sessions (ADR 0054). Rust only relays: commands go to the
//! main window as events, and the window publishes the state that phones see.

use super::session::{send_text, Endings, Refusal, Socket};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex, OnceLock};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::sync::{mpsc, watch};
use tokio_tungstenite::tungstenite::Message;

pub const COMMAND_EVENT: &str = "phone-remote-command";
const REPLY_QUEUE: usize = 16;
const MAX_ACTION_LEN: usize = 48;

static ENABLED: AtomicBool = AtomicBool::new(false);
static NEXT_CLIENT: AtomicU64 = AtomicU64::new(1);
static APP: OnceLock<AppHandle> = OnceLock::new();
static STATE: LazyLock<watch::Sender<Arc<str>>> =
    LazyLock::new(|| watch::Sender::new(Arc::from("null")));
static CLIENTS: LazyLock<Mutex<HashMap<u64, mpsc::Sender<String>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

#[derive(Debug, Deserialize)]
struct Command {
    #[serde(rename = "type")]
    kind: String,
    id: u64,
    action: String,
    #[serde(default)]
    args: Value,
}

#[derive(Debug, Clone, Serialize)]
pub struct RemoteCommandEvent {
    pub client: u64,
    pub id: u64,
    pub action: String,
    pub args: Value,
}

pub fn set_app_handle(app: &AppHandle) {
    let _ = APP.set(app.clone());
}

pub fn set_enabled(enabled: bool) {
    ENABLED.store(enabled, Ordering::Release);
}

pub fn enabled() -> bool {
    ENABLED.load(Ordering::Acquire)
}

pub fn client_count() -> usize {
    CLIENTS.lock().map(|clients| clients.len()).unwrap_or(0)
}

/// Keeps the snapshot that every remote sees, and sends it to them.
pub fn publish(state: &Value) {
    let text = format!(r#"{{"type":"state","state":{state}}}"#);
    STATE.send_replace(Arc::from(text));
}

pub fn reply(client: u64, id: u64, ok: bool, result: &Value) {
    let text = format!(r#"{{"type":"reply","id":{id},"ok":{ok},"result":{result}}}"#);
    let sender = CLIENTS
        .lock()
        .ok()
        .and_then(|clients| clients.get(&client).cloned());
    if let Some(sender) = sender {
        let _ = sender.try_send(text);
    }
}

fn parse_command(text: &str) -> Option<Command> {
    let command: Command = serde_json::from_str(text).ok()?;
    let valid_action = !command.action.is_empty()
        && command.action.len() <= MAX_ACTION_LEN
        && command
            .action
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.');
    (command.kind == "command" && valid_action).then_some(command)
}

struct Registration {
    client: u64,
}

impl Registration {
    fn new(sender: mpsc::Sender<String>) -> Self {
        let client = NEXT_CLIENT.fetch_add(1, Ordering::Relaxed);
        if let Ok(mut clients) = CLIENTS.lock() {
            clients.insert(client, sender);
        }
        Self { client }
    }
}

impl Drop for Registration {
    fn drop(&mut self) {
        if let Ok(mut clients) = CLIENTS.lock() {
            clients.remove(&self.client);
        }
    }
}

pub async fn run<S>(socket: &mut Socket<S>, mut endings: Endings) -> Result<(), Refusal>
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    if !enabled() {
        return Err(Refusal::Off);
    }
    let (sender, mut replies) = mpsc::channel(REPLY_QUEUE);
    let registration = Registration::new(sender);
    let mut state = STATE.subscribe();
    let first = state.borrow_and_update().to_string();
    if !send_text(socket, r#"{"type":"ready"}"#.to_owned()).await || !send_text(socket, first).await
    {
        return Ok(());
    }
    tracing::info!("phone remote connected");
    loop {
        tokio::select! {
            message = socket.next() => match message {
                Some(Ok(Message::Text(text))) => forward(registration.client, &text),
                Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                Some(Ok(_)) => {}
            },
            Some(text) = replies.recv() => {
                if !send_text(socket, text).await { break; }
            }
            changed = state.changed() => {
                if changed.is_err() { break; }
                let text = state.borrow_and_update().to_string();
                if !send_text(socket, text).await { break; }
            }
            _ = endings.renewed.changed() => return Err(Refusal::Token),
            _ = endings.stopped.changed() => break,
            _ = wait_until_off() => return Err(Refusal::Off),
        }
    }
    tracing::info!("phone remote disconnected");
    Ok(())
}

fn forward(client: u64, text: &str) {
    let (Some(command), Some(app)) = (parse_command(text), APP.get()) else {
        return;
    };
    let event = RemoteCommandEvent {
        client,
        id: command.id,
        action: command.action,
        args: command.args,
    };
    if let Err(error) = app.emit(COMMAND_EVENT, event) {
        tracing::warn!("phone remote command was not delivered: {error}");
    }
}

async fn wait_until_off() {
    while enabled() {
        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
    }
}

#[cfg(test)]
mod tests {
    use super::parse_command;

    #[test]
    fn commands_need_a_plain_action_name() {
        let ok = parse_command(r#"{"type":"command","id":3,"action":"player.next"}"#).unwrap();
        assert_eq!(ok.id, 3);
        assert_eq!(ok.action, "player.next");
        assert!(ok.args.is_null());
        for bad in [
            r#"{"type":"command","id":1,"action":""}"#,
            r#"{"type":"command","id":1,"action":"a b"}"#,
            r#"{"type":"hello","id":1,"action":"player.next"}"#,
            r#"{"type":"command","action":"player.next"}"#,
            "nope",
        ] {
            assert!(parse_command(bad).is_none(), "{bad}");
        }
    }
}
