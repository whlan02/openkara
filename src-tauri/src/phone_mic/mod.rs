//! Phone Microphone (ADR 0053): a phone browser on the same local network
//! streams its microphone to the computer over HTTPS and a secure WebSocket.

mod cert;
mod http;
mod net;
mod pairing;
mod server;
mod session;

pub use pairing::{current_token, renew_token};
pub use server::{PhoneLink, PhoneServer};
pub use session::phone_connected;
