# ADR 0053 — Use a phone browser as a microphone over the local network

Date: 2026-12-09
Status: proposed

## Context

Live Microphone Monitoring mixes a microphone into the output callback. It
reads the microphone from a CPAL input device. Many users do not have a wired
microphone. They have a phone. Third-party phone microphone apps need an app on
the phone, a driver on the computer, and sometimes a subscription. A phone
browser can capture its microphone without an app. But browsers give
`getUserMedia` only to secure origins. A page on a LAN address over plain HTTP
is not a secure origin. So the computer must serve HTTPS with a certificate
that it makes itself. ADR 0052 does not approve a server transport. This record
approves one narrow server. It does not approve a general Web App or RPC.

## Decision

OpenKara runs a small "Phone Microphone" server on the computer. The server is
off by default. It starts only when the user turns on Phone Microphone, and it
stops when the user turns it off or quits the app. Phones must be on the same
local network as the computer. This decision does not add a cloud relay.

### Transport

- One TCP port serves HTTPS and a secure WebSocket (`wss`). The default port is
  fixed so that a saved link keeps working. If the port is in use, the server
  uses a free port and shows the new link.
- The server uses `tokio`, `rustls` and `hyper`. These crates are already in
  the dependency tree. `rcgen` is a new dependency. It makes the certificate.
- The server accepts connections only from loopback, private (RFC 1918),
  link-local and unique-local IPv6 addresses. It drops all other peers.

### Certificate

- The app makes one self-signed certificate on the first start of the server.
  It stores the certificate and key in the app data directory. It reuses them
  after that, so the phone shows the browser warning only once per certificate.
- The certificate lists every current LAN IP address of the computer. If the
  IP addresses change, the app makes a new certificate.
- The settings page tells the user that the browser warning is expected, and
  why.

### Pairing

- The app makes a random 128-bit pairing token once per app launch. It keeps
  the token only in memory. It never writes the token to disk. If the user
  turns Phone Microphone off and on again, the token does not change. The QR
  code holds `https://<lan-ip>:<port>/#<token>`.
- The app does not record which phones connected. A phone pairs again by
  scanning the QR code.
- The token is in the URL fragment. The browser does not send the fragment in
  HTTP requests, so the token does not go into request lines or logs. The page
  script reads the fragment. It sends the token in the first WebSocket message,
  a `hello` text message that also gives the protocol version and the sample
  rate.
- The server closes a WebSocket that does not send the correct token within
  five seconds. The server compares tokens in constant time.
- A "New QR code" button makes a new token at any time. It closes all current
  sessions, so every phone must scan again.
- The served page itself is static and holds no secret. Only the WebSocket
  needs the token.

### Audio path

- The phone page calls `getUserMedia` with `echoCancellation`,
  `noiseSuppression` and `autoGainControl` set to `false`. Voice processing for
  calls damages singing.
- An `AudioWorklet` reads mono float samples. The page converts them to 16-bit
  PCM. It sends one binary message per 128 samples after the server answers
  `ready`.
- The page does not use Opus. Raw 16-bit PCM at 48 kHz is about 96 KB/s. A LAN
  carries this easily. An Opus codec adds a dependency and more latency.
- The server writes the samples into the existing `MicBus`. The output
  callback does not change. ADR 0005 stays true: the callback stays lock-free
  and allocation-free.

### One source at a time

- `MicRing` is single-producer. So exactly one source feeds `MicBus` at a time:
  the CPAL input device or one phone. The settings page selects the source.
- If a second phone connects while a phone is active, the server tells it that
  the microphone is busy.
- More than one phone at a time is a planned next step. It needs one ring per
  phone and a mix of all rings in the output callback. It is a separate
  decision.

### Latency budget

- Wi-Fi adds jitter. TCP holds back later packets when one packet is lost. So
  the jitter buffer for a phone source is larger than for a wired device. A
  phone source starts with an 8 ms margin and limits the backlog to 120 ms. A
  wired device starts with 3 ms and 40 ms.
- The margin adapts. Each dropout adds 4 ms, and 8 s without one takes 1 ms
  back, never below the starting value.
- The margin is what stays queued after an output callback has taken its
  frames, so a long callback alone cannot cause a dropout.
- The margin is held at the backlog's low point. When the low point stays
  above it for 250 ms, from clock drift or a burst that never drained, the
  mixer plays the voice 3% fast until the backlog is back at the margin.
- While monitoring is on, Windows output keeps only a period and a quarter
  queued, adding more if the buffer ever runs dry, and asks `IAudioClient3` for
  a shorter engine period where the driver has one. Other apps keep their
  sound.
- An opt-in setting, off by default, opens the output and a wired microphone in
  WASAPI exclusive mode, with periods of about 5 ms and 3 ms. Other apps are
  silent on those devices while monitoring is on. A device that refuses keeps
  the shared mode.
- These numbers are starting values. Device tests on real phones decide the
  final values.

### Phone page

- The page is one small static HTML and script file. The Rust binary embeds
  it. It is not the React application. It does not import shared React code.
- The page asks for a Screen Wake Lock so that the screen does not lock while
  the user sings. It tells the user to keep the page in front.
- The page uses the phone browser language. It has English and Chinese text,
  with English as the fallback.

## Consequences

- OpenKara opens a listening network port while Phone Microphone is on. On
  Windows, the firewall can ask the user to allow it on private networks.
- Guest and public networks often block traffic between devices. Phone
  Microphone does not work on those networks. A phone hotspot is the
  workaround. The settings page says this.
- The served page and its WebSocket protocol are a new contract. Future
  changes to it must keep old open pages from playing noise. The server must
  reject a protocol version that it does not know.
- This server is only for Phone Microphone. A later song-request remote can
  reuse its transport, certificate and pairing, but it needs its own record.
- This decision does not add Wi-Fi join QR codes, a cloud relay, more than one
  phone at a time, or Opus.
- iOS Safari and Android Chrome behavior with a self-signed certificate must be
  checked on real devices before the status changes to accepted.
