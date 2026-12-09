use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use rcgen::{CertificateParams, DnType, ExtendedKeyUsagePurpose, KeyPair, SanType};
use serde::{Deserialize, Serialize};
use std::net::{IpAddr, Ipv4Addr};
use std::path::Path;
use time::{Duration, OffsetDateTime};
use tokio_rustls::rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};

/// Apple platforms refuse TLS server certificates that are valid for too long.
const VALIDITY_DAYS: i64 = 365;
const RENEW_BEFORE_DAYS: i64 = 30;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
struct StoredCert {
    addresses: Vec<Ipv4Addr>,
    not_after: i64,
    cert_der: String,
    key_der: String,
}

pub struct ServerCert {
    pub cert: CertificateDer<'static>,
    pub key: PrivateKeyDer<'static>,
}

/// Reuses the stored self-signed certificate while it still covers every
/// current LAN address; otherwise makes and stores a new one.
pub fn load_or_create(path: &Path, addresses: &[Ipv4Addr]) -> Result<ServerCert, String> {
    let now = OffsetDateTime::now_utc().unix_timestamp();
    if let Some(stored) = read_stored(path) {
        let covers = addresses.iter().all(|a| stored.addresses.contains(a));
        let fresh = stored.not_after - now > RENEW_BEFORE_DAYS * 86_400;
        if covers && fresh {
            if let Ok(cert) = decode(&stored) {
                return Ok(cert);
            }
        }
    }
    let stored = generate(addresses)?;
    write_stored(path, &stored)?;
    decode(&stored)
}

fn read_stored(path: &Path) -> Option<StoredCert> {
    let text = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(&text).ok()
}

fn write_stored(path: &Path, stored: &StoredCert) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("failed to create cert dir: {e}"))?;
    }
    let text = serde_json::to_string(stored).map_err(|e| e.to_string())?;
    std::fs::write(path, text).map_err(|e| format!("failed to save certificate: {e}"))
}

fn decode(stored: &StoredCert) -> Result<ServerCert, String> {
    let cert = STANDARD
        .decode(&stored.cert_der)
        .map_err(|e| format!("stored certificate is damaged: {e}"))?;
    let key = STANDARD
        .decode(&stored.key_der)
        .map_err(|e| format!("stored certificate key is damaged: {e}"))?;
    Ok(ServerCert {
        cert: CertificateDer::from(cert),
        key: PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(key)),
    })
}

fn generate(addresses: &[Ipv4Addr]) -> Result<StoredCert, String> {
    let mut params = CertificateParams::default();
    params
        .distinguished_name
        .push(DnType::CommonName, "OpenKara Phone Microphone");
    params.subject_alt_names = vec![
        SanType::DnsName("localhost".try_into().map_err(|e| format!("{e}"))?),
        SanType::IpAddress(IpAddr::V4(Ipv4Addr::LOCALHOST)),
    ];
    params.subject_alt_names.extend(
        addresses
            .iter()
            .map(|address| SanType::IpAddress(IpAddr::V4(*address))),
    );
    params.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
    let now = OffsetDateTime::now_utc();
    params.not_before = now - Duration::days(1);
    params.not_after = now + Duration::days(VALIDITY_DAYS);
    let key = KeyPair::generate().map_err(|e| format!("failed to make a key: {e}"))?;
    let cert = params
        .self_signed(&key)
        .map_err(|e| format!("failed to make a certificate: {e}"))?;
    Ok(StoredCert {
        addresses: addresses.to_vec(),
        not_after: params.not_after.unix_timestamp(),
        cert_der: STANDARD.encode(cert.der()),
        key_der: STANDARD.encode(key.serialize_der()),
    })
}

#[cfg(test)]
mod tests {
    use super::{load_or_create, read_stored};
    use std::net::Ipv4Addr;

    #[test]
    fn certificate_is_reused_until_an_address_is_missing() {
        let dir = tempfile::tempdir().expect("temp dir");
        let path = dir.path().join("cert.json");
        let home = Ipv4Addr::new(192, 168, 1, 20);
        load_or_create(&path, &[home]).expect("create");
        let first = read_stored(&path).expect("stored");
        load_or_create(&path, &[home]).expect("reuse");
        assert_eq!(read_stored(&path).expect("stored"), first);

        let hotspot = Ipv4Addr::new(172, 20, 10, 2);
        load_or_create(&path, &[hotspot]).expect("renew");
        let second = read_stored(&path).expect("stored");
        assert_ne!(second.cert_der, first.cert_der);
        assert_eq!(second.addresses, vec![hotspot]);
    }
}
