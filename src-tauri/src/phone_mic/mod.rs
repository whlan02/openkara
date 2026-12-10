//! Phone Microphone (ADR 0053) and Phone Remote (ADR 0054): a phone browser
//! on the same local network talks to the computer over HTTPS and a secure
//! WebSocket.

mod cert;
mod http;
mod mic;
mod net;
mod page;
mod pairing;
pub mod remote;
mod server;
mod session;

use std::path::PathBuf;
use std::sync::LazyLock;

pub use mic::{phone_connected, set_accepting as set_mic_accepting};
pub use page::set_app_handle;
pub use pairing::{current_token, renew_token};
pub use server::{PhoneLink, PhoneServer, PhoneUser};

const CERT_FILE: &str = "phone-microphone-cert.json";

pub fn server() -> &'static PhoneServer {
    static SERVER: LazyLock<PhoneServer> = LazyLock::new(PhoneServer::default);
    &SERVER
}

pub fn cert_path(app_data_dir: PathBuf) -> PathBuf {
    app_data_dir.join(CERT_FILE)
}

/// Pairing links for the running server, one per LAN address, best first.
/// The token is in the fragment, so browsers never send it in a request.
pub fn phone_urls() -> Vec<String> {
    let Some(link) = server().link() else {
        return Vec::new();
    };
    let token = current_token();
    link.addresses
        .iter()
        .map(|address| format!("https://{address}:{}/#{token}", link.port))
        .collect()
}
