use std::sync::{LazyLock, Mutex};
use tokio::sync::watch;

/// The pairing token lives only in memory: a new one per app launch, and a
/// new one whenever the user asks for a new QR code (ADR 0053).
struct Pairing {
    token: Mutex<String>,
    generation: watch::Sender<u64>,
}

static PAIRING: LazyLock<Pairing> = LazyLock::new(|| Pairing {
    token: Mutex::new(new_token()),
    generation: watch::Sender::new(0),
});

fn new_token() -> String {
    let bytes: [u8; 16] = rand::random();
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Tests that read or renew the shared token take this lock.
#[cfg(test)]
pub static TEST_LOCK: Mutex<()> = Mutex::new(());

pub fn current_token() -> String {
    PAIRING
        .token
        .lock()
        .map(|token| token.clone())
        .unwrap_or_default()
}

/// Makes a new token and closes every open phone session.
pub fn renew_token() -> String {
    let token = new_token();
    if let Ok(mut current) = PAIRING.token.lock() {
        current.clone_from(&token);
    }
    PAIRING
        .generation
        .send_modify(|generation| *generation += 1);
    token
}

pub fn subscribe() -> watch::Receiver<u64> {
    PAIRING.generation.subscribe()
}

pub fn token_matches(candidate: &str) -> bool {
    constant_time_eq(candidate.as_bytes(), current_token().as_bytes())
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() || right.is_empty() {
        return false;
    }
    left.iter()
        .zip(right)
        .fold(0u8, |diff, (a, b)| diff | (a ^ b))
        == 0
}

#[cfg(test)]
mod tests {
    use super::{constant_time_eq, current_token, renew_token, subscribe, token_matches};

    #[test]
    fn token_is_128_bits_of_hex() {
        let token = current_token();
        assert_eq!(token.len(), 32);
        assert!(token.chars().all(|c| c.is_ascii_hexdigit()));
    }

    #[test]
    fn renewing_changes_the_token_and_signals_sessions() {
        let _guard = super::TEST_LOCK.lock();
        let mut receiver = subscribe();
        let before = current_token();
        let after = renew_token();
        assert_ne!(before, after);
        assert!(token_matches(&after));
        assert!(!token_matches(&before));
        assert!(receiver.has_changed().unwrap());
        receiver.mark_unchanged();
    }

    #[test]
    fn comparison_rejects_empty_and_different_lengths() {
        assert!(constant_time_eq(b"abc", b"abc"));
        assert!(!constant_time_eq(b"abc", b"abd"));
        assert!(!constant_time_eq(b"ab", b"abc"));
        assert!(!constant_time_eq(b"", b""));
    }
}
