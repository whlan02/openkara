# ADR 0054 — Control OpenKara from a phone browser

Date: 2026-12-09
Status: proposed

## Context

ADR 0053 adds a small HTTPS and WebSocket server for Phone Microphone. Singers
also want to pick songs, change the queue, and control playback from their
phones, like a KTV song-request remote. ADR 0053 says that a remote can reuse
its transport, certificate and pairing, but that it needs its own record.

The play queue, the online search, the import flow and the lyrics live in the
React application, not in Rust. A second implementation of these in Rust would
drift from the desktop behavior.

## Decision

### One phone page, one server

- The Phone Microphone server also serves the remote. The server runs while
  Phone Microphone is on or while Phone Remote is on.
- Phone Remote is off at every app launch. The user turns it on in Settings.
  The settings card shows the same QR code as Phone Microphone.
- The phone page is the `phone.html` entry of the app's own frontend build.
  It reuses the app's styles, icons, translations and catalog components, so
  it looks like the desktop app. The server reads it and its `assets/` files
  through the Tauri asset resolver. It has four tabs: Now Playing, Songs,
  Queue and Microphone. Without Phone Remote, only the Microphone tab works.
- The server also serves streaming cover art at `/art/<key>`, from the same
  cache as the `source-art` protocol.
- Many phones can be remotes at the same time. Only one phone can be the
  microphone (ADR 0053).

### Pairing and protocol

- The remote uses the pairing token of ADR 0053. A new QR code closes remote
  sessions too.
- The first WebSocket message is `hello` with `role` set to `mic` or `remote`.
  The server refuses an unknown role or protocol version.
- The phone sends `command` messages: an id, an action name and arguments.
  The server forwards each command to the main window as a Tauri event. It
  does not run commands itself.

### Desktop bridge

- A runtime hook in the React application receives remote commands. It runs
  only the actions in a fixed allow list, through the same stores that the
  desktop controls use. The bridge drops all other actions.
- The bridge publishes one state snapshot after each relevant store change:
  now playing, position, volumes, key, queue, lyrics, downloads and the
  microphone. The server keeps the last snapshot and sends it to every remote.
  The phone moves the progress bar and the lyric line from the snapshot clock.
- Replies to a command, such as search results, go only to the phone that
  asked.

### Song requests

- The phone browses one source at a time, as the desktop does: the library,
  or an online source with its liked songs, playlists and search results.
  Lists load more pages as the phone scrolls.
- The phone can pick several songs at once (long press or Select) and
  request them together.
- A library song joins the queue at once.
- An online song is imported (downloaded) into the library through the normal
  import flow. When the import finishes, the song joins the queue. If
  "separate after download" is on, the app also starts stem separation. This
  option is on by default and is kept in the desktop app.

## Consequences

- A remote can change playback and start downloads. Only a phone with the
  current QR code can do this, and only on the local network.
- Remote actions are an allow list. A new remote feature must add its action
  to the list on purpose.
- Desktop and remote use the same stores, so their behavior stays the same.
- The phone page is plain HTML and script. It cannot reuse React components.
- This decision does not add accounts, per-phone permissions, a host or guest
  mode, or access from outside the local network.
