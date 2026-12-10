use std::net::{IpAddr, Ipv4Addr, UdpSocket};

/// Loopback, RFC 1918, link-local and unique-local IPv6 peers only.
pub fn is_allowed_peer(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_loopback() || v4.is_private() || v4.is_link_local(),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return is_allowed_peer(IpAddr::V4(v4));
            }
            let first = v6.segments()[0];
            v6.is_loopback() || first & 0xfe00 == 0xfc00 || first & 0xffc0 == 0xfe80
        }
    }
}

/// Private IPv4 addresses of the interfaces that are up. The address of the
/// default route comes first, because that is usually the Wi-Fi adapter.
pub fn lan_addresses() -> Vec<Ipv4Addr> {
    let mut addresses: Vec<Ipv4Addr> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter(|interface| interface.is_oper_up() && !interface.is_loopback())
        .filter_map(|interface| match interface.ip() {
            IpAddr::V4(v4) if v4.is_private() => Some(v4),
            _ => None,
        })
        .collect();
    addresses.sort_unstable();
    addresses.dedup();
    if let Some(primary) = default_route_address() {
        if let Some(index) = addresses.iter().position(|address| *address == primary) {
            addresses.remove(index);
            addresses.insert(0, primary);
        }
    }
    addresses
}

fn default_route_address() -> Option<Ipv4Addr> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    // A UDP connect only picks a route; it sends no packet.
    socket.connect((Ipv4Addr::new(192, 0, 2, 1), 9)).ok()?;
    match socket.local_addr().ok()?.ip() {
        IpAddr::V4(v4) => Some(v4),
        IpAddr::V6(_) => None,
    }
}

#[cfg(test)]
mod tests {
    use super::is_allowed_peer;

    #[test]
    fn only_local_network_peers_are_allowed() {
        for allowed in [
            "127.0.0.1",
            "10.1.2.3",
            "172.16.0.9",
            "192.168.1.20",
            "169.254.3.4",
            "::1",
            "fd12::1",
            "fe80::1",
            "::ffff:192.168.0.5",
        ] {
            assert!(is_allowed_peer(allowed.parse().unwrap()), "{allowed}");
        }
        for denied in ["8.8.8.8", "100.64.0.1", "2001:db8::1", "::ffff:1.1.1.1"] {
            assert!(!is_allowed_peer(denied.parse().unwrap()), "{denied}");
        }
    }
}
