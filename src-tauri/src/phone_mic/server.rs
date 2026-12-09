use super::cert::{self, ServerCert};
use super::http::{self, Route};
use super::net::{is_allowed_peer, lan_addresses};
use super::{pairing, session};
use std::net::{Ipv4Addr, TcpListener as StdTcpListener};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::watch;
use tokio_rustls::rustls::{self, ServerConfig};
use tokio_rustls::TlsAcceptor;

/// Fixed so that a saved link keeps working; a free port is used if taken.
const DEFAULT_PORT: u16 = 38_475;
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PhoneLink {
    pub port: u16,
    pub addresses: Vec<Ipv4Addr>,
}

/// The features that keep the server running. It stops when none is left.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PhoneUser {
    Microphone = 1,
    Remote = 2,
}

struct Running {
    shutdown: watch::Sender<bool>,
    link: PhoneLink,
    users: u8,
}

#[derive(Default)]
pub struct PhoneServer {
    running: Mutex<Option<Running>>,
}

impl PhoneServer {
    /// Starts the server for `user`, or joins the one already running.
    pub fn start(&self, user: PhoneUser, cert_path: &Path) -> Result<PhoneLink, String> {
        let mut running = self
            .running
            .lock()
            .map_err(|_| "phone server lock was poisoned".to_owned())?;
        if let Some(current) = running.as_mut() {
            current.users |= user as u8;
            return Ok(current.link.clone());
        }
        let addresses = lan_addresses();
        if addresses.is_empty() {
            return Err("this computer is not on a local network".to_owned());
        }
        let acceptor = tls_acceptor(cert::load_or_create(cert_path, &addresses)?)?;
        let listener = bind()?;
        let port = listener
            .local_addr()
            .map_err(|e| format!("failed to read server port: {e}"))?
            .port();
        let (shutdown, stopped) = watch::channel(false);
        tauri::async_runtime::spawn(accept_loop(listener, acceptor, stopped));
        tracing::info!("phone microphone server listening on port {port}");
        let link = PhoneLink { port, addresses };
        *running = Some(Running {
            shutdown,
            link: link.clone(),
            users: user as u8,
        });
        Ok(link)
    }

    pub fn stop(&self, user: PhoneUser) {
        let Ok(mut running) = self.running.lock() else {
            return;
        };
        let Some(current) = running.as_mut() else {
            return;
        };
        current.users &= !(user as u8);
        if current.users == 0 {
            let _ = current.shutdown.send(true);
            *running = None;
            tracing::info!("phone server stopped");
        }
    }

    pub fn link(&self) -> Option<PhoneLink> {
        let running = self.running.lock().ok()?;
        running.as_ref().map(|current| current.link.clone())
    }
}

fn bind() -> Result<StdTcpListener, String> {
    let listener = StdTcpListener::bind((Ipv4Addr::UNSPECIFIED, DEFAULT_PORT))
        .or_else(|_| StdTcpListener::bind((Ipv4Addr::UNSPECIFIED, 0)))
        .map_err(|e| format!("failed to open a network port: {e}"))?;
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("failed to configure the network port: {e}"))?;
    Ok(listener)
}

fn tls_acceptor(cert: ServerCert) -> Result<TlsAcceptor, String> {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let config = ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|e| format!("TLS setup failed: {e}"))?
        .with_no_client_auth()
        .with_single_cert(vec![cert.cert], cert.key)
        .map_err(|e| format!("TLS certificate rejected: {e}"))?;
    Ok(TlsAcceptor::from(Arc::new(config)))
}

async fn accept_loop(
    listener: StdTcpListener,
    acceptor: TlsAcceptor,
    mut stopped: watch::Receiver<bool>,
) {
    let listener = match TcpListener::from_std(listener) {
        Ok(listener) => listener,
        Err(error) => {
            tracing::warn!("phone microphone server failed to start: {error}");
            return;
        }
    };
    loop {
        tokio::select! {
            accepted = listener.accept() => {
                let Ok((stream, peer)) = accepted else { continue };
                if !is_allowed_peer(peer.ip()) {
                    tracing::warn!("phone microphone refused a peer outside the local network");
                    continue;
                }
                let acceptor = acceptor.clone();
                let stopped = stopped.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(error) = serve(stream, acceptor, stopped).await {
                        tracing::debug!("phone microphone connection ended: {error}");
                    }
                });
            }
            _ = stopped.changed() => break,
        }
    }
}

async fn serve(
    stream: TcpStream,
    acceptor: TlsAcceptor,
    stopped: watch::Receiver<bool>,
) -> Result<(), String> {
    let _ = stream.set_nodelay(true);
    let mut tls = tokio::time::timeout(HANDSHAKE_TIMEOUT, acceptor.accept(stream))
        .await
        .map_err(|_| "TLS handshake timed out".to_owned())?
        .map_err(|e| format!("TLS handshake failed: {e}"))?;
    let route = tokio::time::timeout(HANDSHAKE_TIMEOUT, http::read_route(&mut tls))
        .await
        .map_err(|_| "request timed out".to_owned())??;
    match route {
        Route::Asset { content_type, body } => http::write_asset(&mut tls, content_type, body)
            .await
            .map_err(|e| e.to_string()),
        Route::NotFound => http::write_not_found(&mut tls)
            .await
            .map_err(|e| e.to_string()),
        Route::WebSocket { key } => {
            http::write_upgrade(&mut tls, &key)
                .await
                .map_err(|e| e.to_string())?;
            tracing::info!("phone microphone socket opened");
            session::run(tls, stopped, pairing::subscribe()).await;
            Ok(())
        }
    }
}
