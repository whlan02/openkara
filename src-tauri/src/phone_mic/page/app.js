"use strict";

const PROTOCOL_VERSION = 1;
const STATE_VERSION = 1;
const MAX_BUFFERED_BYTES = 64 * 1024;
const RECONNECT_MS = 2000;
const SEND_EVERY_MS = 120;
const KEY_LIMIT = 6;

const TEXT = {
  en: {
    title: "OpenKara",
    now: "Playing",
    search: "Search",
    queue: "Queue",
    mic: "Mic",
    nothing: "Nothing is playing.",
    lyrics: "Lyrics",
    hideLyrics: "Hide lyrics",
    noLyrics: "No lyrics for this song.",
    volume: "Volume",
    vocals: "Vocals",
    accompaniment: "Music",
    key: "Key",
    searchHint: "Song or singer",
    searchButton: "Search",
    searching: "Searching…",
    library: "Library",
    noResults: "No results.",
    signedOut: "Sign in to this source on the computer first.",
    request: "Add",
    requested: "Added",
    unavailable: "Unavailable",
    downloading: "Downloading",
    waiting: "Waiting to download",
    failed: "Download failed",
    upNext: "Up next",
    emptyQueue: "The queue is empty. Add songs in Search.",
    notSeparated: "No stems",
    separate: "Separate",
    separateAfter: "Separate vocals after download",
    playNow: "Play",
    playNext: "Next",
    micOn: "Microphone on",
    micSource: "Microphone",
    sourceDevice: "Computer mic",
    sourcePhone: "This phone",
    micVolume: "Mic volume",
    reverb: "Reverb",
    sing: "Sing with this phone",
    stopSinging: "Stop singing",
    singReady: "Use this phone as the microphone.",
    connecting: "Connecting…",
    live: "You are live. Sing!",
    stopped: "Stopped.",
    keepOpen: "Keep this page open and the screen on while you sing.",
    noToken: "This link has no pairing code. Scan the QR code in OpenKara again.",
    noMic: "This browser cannot use the microphone here.",
    denied: "Microphone permission was refused. Allow it in the browser settings.",
    token: "This QR code is no longer valid. Scan the new QR code in OpenKara.",
    busy: "Another phone is already the microphone.",
    version: "OpenKara was updated. Reload this page.",
    format: "OpenKara did not accept this page. Reload it.",
    off: "Phone Microphone is off on the computer.",
    remoteOff: "Phone Remote is off on the computer. Only the microphone works.",
    lost: "Connection to OpenKara was lost. Reconnecting…",
    failedAction: "OpenKara could not do that: ",
  },
  zh: {
    title: "OpenKara",
    now: "正在播放",
    search: "点歌",
    queue: "已点",
    mic: "话筒",
    nothing: "现在没有在播放。",
    lyrics: "歌词",
    hideLyrics: "收起歌词",
    noLyrics: "这首歌没有歌词。",
    volume: "总音量",
    vocals: "人声",
    accompaniment: "伴奏",
    key: "升降调",
    searchHint: "歌名或歌手",
    searchButton: "搜索",
    searching: "正在搜索…",
    library: "本地曲库",
    noResults: "没有结果。",
    signedOut: "请先在电脑上登录这个音源。",
    request: "点歌",
    requested: "已点",
    unavailable: "不可用",
    downloading: "正在下载",
    waiting: "等待下载",
    failed: "下载失败",
    upNext: "待播",
    emptyQueue: "还没有点歌，去「点歌」里添加吧。",
    notSeparated: "未分轨",
    separate: "分轨",
    separateAfter: "下载后自动分轨",
    playNow: "播放",
    playNext: "顶歌",
    micOn: "打开话筒",
    micSource: "话筒来源",
    sourceDevice: "电脑麦克风",
    sourcePhone: "这部手机",
    micVolume: "话筒音量",
    reverb: "混响",
    sing: "用这部手机唱",
    stopSinging: "停止唱",
    singReady: "把这部手机当话筒。",
    connecting: "正在连接…",
    live: "已连上，开唱吧！",
    stopped: "已停止。",
    keepOpen: "唱歌时请保持这个页面在前台、屏幕常亮。",
    noToken: "这个链接没有配对码，请在 OpenKara 里重新扫码。",
    noMic: "这个浏览器在这里用不了麦克风。",
    denied: "麦克风权限被拒绝，请在浏览器设置里允许。",
    token: "二维码已失效，请扫 OpenKara 里的新二维码。",
    busy: "已经有另一部手机在当话筒了。",
    version: "OpenKara 已更新，请刷新这个页面。",
    format: "OpenKara 不接受这个页面，请刷新。",
    off: "电脑上的手机话筒没有打开。",
    remoteOff: "电脑上的手机点歌台没有打开，现在只能用话筒。",
    lost: "和 OpenKara 的连接断了，正在重连…",
    failedAction: "OpenKara 没能完成：",
  },
};

const text = navigator.language.toLowerCase().startsWith("zh") ? TEXT.zh : TEXT.en;
const token = location.hash.slice(1);
const $ = (id) => document.getElementById(id);

function h(tag, props, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props || {})) {
    if (name.startsWith("on")) {
      node.addEventListener(name.slice(2), value);
    } else if (name === "class") {
      node.className = value;
    } else if (value !== false && value !== null && value !== undefined) {
      node.setAttribute(name, value === true ? "" : value);
    }
  }
  for (const child of children.flat()) {
    if (child !== null && child !== undefined && child !== false) {
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
  }
  return node;
}

function formatTime(ms) {
  const total = Math.max(0, Math.floor((ms || 0) / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function notice(message) {
  $("notice").textContent = message || "";
}

/* ---------- Remote connection ---------- */

const remote = {
  socket: null,
  ready: false,
  refused: null,
  nextId: 1,
  pending: new Map(),
  state: null,
  receivedAt: 0,
};

function connectRemote() {
  if (!token) {
    notice(text.noToken);
    return;
  }
  const socket = new WebSocket(`wss://${location.host}/ws`);
  remote.socket = socket;
  socket.onopen = () => {
    socket.send(JSON.stringify({ type: "hello", version: PROTOCOL_VERSION, token, role: "remote" }));
  };
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.type === "ready") {
      remote.ready = true;
      remote.refused = null;
      notice("");
      $("dot").classList.add("on");
      command("mic.refresh");
    } else if (message.type === "state") {
      applyState(message.state);
    } else if (message.type === "reply") {
      const waiter = remote.pending.get(message.id);
      remote.pending.delete(message.id);
      if (waiter) {
        waiter(message);
      }
    } else if (message.type === "error") {
      remote.refused = message.reason;
      notice(message.reason === "off" ? text.remoteOff : text[message.reason] || text.lost);
    }
  };
  socket.onclose = () => {
    remote.ready = false;
    $("dot").classList.remove("on");
    for (const waiter of remote.pending.values()) {
      waiter({ ok: false, result: text.lost });
    }
    remote.pending.clear();
    renderAll();
    if (remote.refused === "token" || remote.refused === "version") {
      return;
    }
    if (!remote.refused) {
      notice(text.lost);
    }
    setTimeout(connectRemote, remote.refused ? RECONNECT_MS * 5 : RECONNECT_MS);
  };
}

function command(action, args) {
  return new Promise((resolve) => {
    if (!remote.ready || remote.socket.readyState !== WebSocket.OPEN) {
      resolve({ ok: false, result: text.lost });
      return;
    }
    const id = remote.nextId;
    remote.nextId += 1;
    remote.pending.set(id, resolve);
    remote.socket.send(JSON.stringify({ type: "command", id, action, args: args || {} }));
  }).then((reply) => {
    if (!reply.ok && remote.ready) {
      notice(text.failedAction + reply.result);
    }
    return reply;
  });
}

function applyState(state) {
  if (state && state.version !== STATE_VERSION) {
    notice(text.version);
    return;
  }
  remote.state = state;
  remote.receivedAt = performance.now();
  renderAll();
}

function currentPosition() {
  const now = remote.state && remote.state.now;
  if (!now) {
    return 0;
  }
  const elapsed = now.playing ? (performance.now() - remote.receivedAt) * (now.tempo || 1) : 0;
  const position = now.positionMs + elapsed;
  return now.durationMs ? Math.min(position, now.durationMs) : position;
}

/* ---------- Sliders that do not jump while dragged ---------- */

function slider(id, label, max, format, send) {
  let lastSent = 0;
  let timer = null;
  const input = h("input", { id, type: "range", min: 0, max, step: 0.01 });
  const value = h("span", { id: `${id}-value` });
  const push = () => {
    timer = null;
    lastSent = performance.now();
    send(Number(input.value));
  };
  input.addEventListener("pointerdown", () => {
    input.dataset.dragging = "1";
  });
  const release = () => {
    delete input.dataset.dragging;
  };
  input.addEventListener("pointerup", release);
  input.addEventListener("pointercancel", release);
  input.addEventListener("input", () => {
    value.textContent = format(Number(input.value));
    if (timer === null) {
      const wait = Math.max(0, SEND_EVERY_MS - (performance.now() - lastSent));
      timer = setTimeout(push, wait);
    }
  });
  input.addEventListener("change", () => {
    release();
    push();
  });
  return h("div", { class: "slider" }, h("label", { for: id }, label, value), input);
}

function setSlider(id, number, format) {
  const input = $(id);
  if (!input || input.dataset.dragging || document.activeElement === input) {
    return;
  }
  input.value = String(number);
  $(`${id}-value`).textContent = format(number);
}

const percent = (value) => `${Math.round(value * 100)}%`;

/* ---------- Now playing ---------- */

let showLyrics = false;
let lyricsSongId = null;

function buildNow() {
  const seek = h("input", { id: "seek", type: "range", min: 0, max: 1, step: 1 });
  seek.addEventListener("pointerdown", () => {
    seek.dataset.dragging = "1";
  });
  seek.addEventListener("change", () => {
    delete seek.dataset.dragging;
    command("player.seek", { ms: Number(seek.value) });
  });
  $("tab-now").append(
    h(
      "div",
      { class: "card" },
      h("p", { id: "nowTitle", class: "title ellipsis" }),
      h("p", { id: "nowArtist", class: "sub ellipsis" }),
      h("div", { style: "margin-top:14px" }, seek),
      h("div", { class: "times" }, h("span", { id: "nowPos" }), h("span", { id: "nowDur" })),
      h(
        "div",
        { class: "controls" },
        h("button", { class: "round", "aria-label": "previous", onclick: () => command("player.previous") }, "⏮"),
        h("button", { id: "playBtn", class: "round big", "aria-label": "play", onclick: () => command("player.toggle") }, "▶"),
        h("button", { class: "round", "aria-label": "next", onclick: () => command("player.next") }, "⏭"),
      ),
    ),
    h(
      "div",
      { class: "card" },
      h("button", {
        id: "lyricsBtn",
        class: "pill",
        onclick: () => {
          showLyrics = !showLyrics;
          lyricsSongId = null;
          renderNow();
        },
      }),
      h("div", { id: "lyrics" }),
    ),
    h(
      "div",
      { class: "card" },
      h(
        "div",
        { id: "stemSliders" },
        slider("accompaniment", text.accompaniment, 1, percent, (level) => command("player.accompaniment", { level })),
        slider("vocals", text.vocals, 1, percent, (level) => command("player.vocals", { level })),
      ),
      slider("volume", text.volume, 1, percent, (level) => command("player.volume", { level })),
      h(
        "div",
        { class: "key" },
        h("span", { class: "muted" }, text.key),
        h(
          "div",
          { class: "row" },
          h("button", { class: "icon", onclick: () => changeKey(-1) }, "−"),
          h("span", { id: "keyValue" }),
          h("button", { class: "icon", onclick: () => changeKey(1) }, "+"),
        ),
      ),
    ),
  );
}

function changeKey(delta) {
  const now = remote.state && remote.state.now;
  const next = Math.max(-KEY_LIMIT, Math.min(KEY_LIMIT, ((now && now.pitch) || 0) + delta));
  command("player.pitch", { semitones: next });
}

function renderLyrics(state) {
  const box = $("lyrics");
  $("lyricsBtn").textContent = showLyrics ? text.hideLyrics : text.lyrics;
  box.style.display = showLyrics ? "block" : "none";
  if (!showLyrics) {
    return;
  }
  const lyrics = state && state.lyrics;
  const songId = lyrics ? lyrics.songId : "none";
  if (lyricsSongId !== songId) {
    lyricsSongId = songId;
    box.replaceChildren(
      ...(lyrics && lyrics.lines.length
        ? lyrics.lines.map(([, line]) => h("p", null, line || "♪"))
        : [h("p", null, text.noLyrics)]),
    );
  }
}

function tickLyrics() {
  const state = remote.state;
  if (!showLyrics || !state || !state.lyrics || !state.lyrics.lines.length) {
    return;
  }
  const position = currentPosition() + (state.lyrics.offsetMs || 0);
  let active = -1;
  state.lyrics.lines.forEach(([time], index) => {
    if (time <= position) {
      active = index;
    }
  });
  const box = $("lyrics");
  const current = box.querySelector("p.on");
  const next = box.children[active];
  if (next && next !== current) {
    if (current) {
      current.classList.remove("on");
    }
    next.classList.add("on");
    box.scrollTo({ top: next.offsetTop - box.offsetTop - box.clientHeight / 2 + 20, behavior: "smooth" });
  }
}

function renderNow() {
  const state = remote.state;
  const now = state && state.now;
  $("nowTitle").textContent = now ? now.title : text.nothing;
  $("nowArtist").textContent = now ? now.artist : "";
  $("playBtn").textContent = now && now.playing ? "⏸" : "▶";
  $("seek").max = String((now && now.durationMs) || 1);
  $("nowDur").textContent = formatTime(now && now.durationMs);
  $("stemSliders").style.display = now && now.stems ? "block" : "none";
  if (now) {
    setSlider("accompaniment", now.accompaniment, percent);
    setSlider("vocals", now.vocals, percent);
    setSlider("volume", now.volume, percent);
    $("keyValue").textContent = now.pitch > 0 ? `+${now.pitch}` : String(now.pitch);
  }
  renderLyrics(state);
  tickClock();
}

function tickClock() {
  const position = currentPosition();
  $("nowPos").textContent = formatTime(position);
  const seek = $("seek");
  if (!seek.dataset.dragging) {
    seek.value = String(position);
  }
  tickLyrics();
}

/* ---------- Search ---------- */

const requested = new Set();
let lastResults = null;

function buildSearch() {
  const input = h("input", { id: "query", type: "search", placeholder: text.searchHint, enterkeyhint: "search" });
  const form = h(
    "form",
    {
      class: "search",
      onsubmit: (event) => {
        event.preventDefault();
        runSearch(input.value.trim());
        input.blur();
      },
    },
    input,
    h("button", { class: "pill primary", type: "submit" }, text.searchButton),
  );
  $("tab-search").append(form, h("div", { id: "results" }));
}

async function runSearch(query) {
  if (!query) {
    return;
  }
  $("results").replaceChildren(h("p", { class: "muted" }, text.searching));
  const reply = await command("search", { query });
  lastResults = reply.ok ? reply.result : null;
  renderResults();
}

function requestButton(key, available, args) {
  const done = requested.has(key);
  return h(
    "button",
    {
      class: done ? "pill" : "pill primary",
      disabled: !available || done,
      onclick: async (event) => {
        event.currentTarget.disabled = true;
        const reply = await command("request.add", args);
        if (reply.ok) {
          requested.add(key);
        }
        renderResults();
      },
    },
    !available ? text.unavailable : done ? text.requested : text.request,
  );
}

function resultRow(title, artist, button) {
  return h(
    "div",
    { class: "item" },
    h("div", { class: "grow" }, h("div", { class: "ellipsis" }, title), h("div", { class: "sub ellipsis" }, artist)),
    button,
  );
}

function renderResults() {
  const box = $("results");
  if (!lastResults) {
    box.replaceChildren();
    return;
  }
  const sections = [];
  if (lastResults.library.length) {
    sections.push(
      h("h2", null, text.library),
      h(
        "div",
        { class: "card" },
        lastResults.library.map((song) =>
          resultRow(song.title, song.artist, requestButton(`lib:${song.id}`, true, { librarySongId: song.id })),
        ),
      ),
    );
  }
  for (const source of lastResults.online) {
    const rows = source.signedOut
      ? [h("p", { class: "muted" }, text.signedOut)]
      : source.tracks.map((track) =>
          resultRow(
            track.title,
            track.artist,
            requestButton(`${track.sourceId}:${track.remoteId}`, track.available, {
              librarySongId: track.librarySongId,
              sourceId: track.sourceId,
              remoteId: track.remoteId,
              title: track.title,
              artist: track.artist,
            }),
          ),
        );
    if (rows.length) {
      sections.push(h("h2", null, source.name), h("div", { class: "card" }, rows));
    }
  }
  box.replaceChildren(...(sections.length ? sections : [h("p", { class: "muted" }, text.noResults)]));
}

/* ---------- Queue ---------- */

function buildQueue() {
  const toggle = h("input", {
    id: "separateAfter",
    type: "checkbox",
    onchange: (event) => command("settings.separateAfterDownload", { enabled: event.target.checked }),
  });
  $("tab-queue").append(
    h("div", { id: "requests" }),
    h("h2", null, text.upNext),
    h("div", { id: "queueList", class: "card" }),
    h("label", { class: "switch card" }, text.separateAfter, toggle),
  );
}

function requestRow(request) {
  const status =
    request.status === "failed"
      ? h("span", { class: "bad" }, text.failed)
      : request.status === "downloading"
        ? `${text.downloading}${request.percent === null ? "…" : ` ${request.percent}%`}`
        : text.waiting;
  return h(
    "div",
    { class: "item" },
    h("div", { class: "grow" }, h("div", { class: "ellipsis" }, request.title), h("div", { class: "sub" }, status)),
    request.status === "failed"
      ? h("button", { class: "icon", onclick: () => command("request.dismiss", { key: request.key }) }, "✕")
      : null,
  );
}

function queueRow(song, index, length) {
  return h(
    "div",
    { class: "item" },
    h(
      "div",
      { class: "grow" },
      h("div", { class: "ellipsis" }, `${index + 1}. ${song.title}`),
      h(
        "div",
        { class: "sub row" },
        h("span", { class: "ellipsis" }, song.artist),
        song.separated ? null : h("span", { class: "badge" }, text.notSeparated),
      ),
    ),
    song.separated ? null : h("button", { class: "pill", onclick: () => command("song.separate", { id: song.id }) }, text.separate),
    h("button", { class: "icon", "aria-label": text.playNow, onclick: () => command("queue.play", { id: song.id }) }, "▶"),
    index > 0
      ? h("button", { class: "icon", "aria-label": text.playNext, onclick: () => command("queue.next", { id: song.id }) }, "⤒")
      : null,
    index < length - 1
      ? h("button", { class: "icon", "aria-label": "down", onclick: () => command("queue.move", { id: song.id, delta: 1 }) }, "↓")
      : null,
    h("button", { class: "icon", "aria-label": "remove", onclick: () => command("queue.remove", { id: song.id }) }, "✕"),
  );
}

function renderQueue() {
  const state = remote.state;
  const requests = (state && state.requests) || [];
  $("requests").replaceChildren(
    ...(requests.length ? [h("h2", null, text.downloading), h("div", { class: "card" }, requests.map(requestRow))] : []),
  );
  const queue = (state && state.queue) || [];
  $("queueList").replaceChildren(
    ...(queue.length
      ? queue.map((song, index) => queueRow(song, index, queue.length))
      : [h("p", { class: "muted" }, text.emptyQueue)]),
  );
  $("separateAfter").checked = !state || state.separateAfterDownload;
}

/* ---------- Microphone ---------- */

let singing = null;

function buildMic() {
  const sendLevels = () =>
    command("mic.levels", { gain: Number($("micGain").value), reverb: Number($("micReverb").value) });
  $("tab-mic").append(
    h(
      "div",
      { id: "micControls", class: "card" },
      h(
        "label",
        { class: "switch" },
        text.micOn,
        h("input", {
          id: "micEnabled",
          type: "checkbox",
          onchange: (event) => command("mic.enable", { enabled: event.target.checked }),
        }),
      ),
      h("div", { class: "muted", style: "margin-top:8px" }, text.micSource),
      h(
        "div",
        { class: "seg" },
        h("button", { id: "srcDevice", class: "pill", onclick: () => command("mic.source", { source: "device" }) }, text.sourceDevice),
        h("button", { id: "srcPhone", class: "pill", onclick: () => command("mic.source", { source: "phone" }) }, text.sourcePhone),
      ),
      slider("micGain", text.micVolume, 2, percent, sendLevels),
      slider("micReverb", text.reverb, 1, percent, sendLevels),
    ),
    h(
      "div",
      { class: "card" },
      h("p", { id: "singStatus", class: "muted" }, token ? text.singReady : text.noToken),
      h("button", { id: "sing", type: "button", onclick: () => (singing ? stopSinging() : startSinging()) }, text.sing),
      h("div", { id: "meter" }, h("div", { id: "level" })),
      h("p", { class: "muted" }, text.keepOpen),
    ),
  );
}

function renderMic() {
  const mic = remote.state && remote.state.microphone;
  $("micControls").style.display = remote.ready && mic ? "block" : "none";
  if (!mic) {
    return;
  }
  $("micEnabled").checked = mic.enabled;
  $("srcDevice").className = mic.source === "device" ? "pill primary" : "pill";
  $("srcPhone").className = mic.source === "phone" ? "pill primary" : "pill";
  $("micGain").max = String(mic.maxGain || 2);
  setSlider("micGain", mic.gain, percent);
  setSlider("micReverb", mic.reverb, percent);
}

function singStatus(message, kind) {
  const node = $("singStatus");
  node.textContent = message;
  node.className = kind === "error" ? "bad" : "muted";
}

async function requestWakeLock(state) {
  if (!("wakeLock" in navigator) || document.visibilityState !== "visible") {
    return;
  }
  try {
    state.wakeLock = await navigator.wakeLock.request("screen");
  } catch {
    state.wakeLock = null;
  }
}

function stopSinging(message, kind) {
  const state = singing;
  singing = null;
  if (state) {
    if (state.socket) {
      state.socket.onclose = null;
      state.socket.close();
    }
    state.stream.getTracks().forEach((track) => track.stop());
    state.context.close();
    if (state.wakeLock) {
      state.wakeLock.release();
    }
  }
  $("level").style.width = "0";
  $("sing").textContent = text.sing;
  $("sing").classList.remove("live");
  $("sing").disabled = false;
  singStatus(message || text.stopped, kind);
}

async function openAudio() {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
  });
  const context = new AudioContext({ latencyHint: "interactive" });
  await context.audioWorklet.addModule("/worklet.js");
  const source = context.createMediaStreamSource(stream);
  const capture = new AudioWorkletNode(context, "pcm-capture");
  const mute = context.createGain();
  mute.gain.value = 0;
  source.connect(capture).connect(mute).connect(context.destination);
  await context.resume();
  return { stream, context, capture };
}

function connectMic(state) {
  const socket = new WebSocket(`wss://${location.host}/ws`);
  socket.binaryType = "arraybuffer";
  state.socket = socket;
  socket.onopen = () => {
    socket.send(
      JSON.stringify({
        type: "hello",
        version: PROTOCOL_VERSION,
        token,
        role: "mic",
        sampleRate: state.context.sampleRate,
      }),
    );
  };
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.type === "ready") {
      state.ready = true;
      $("sing").disabled = false;
      $("sing").textContent = text.stopSinging;
      $("sing").classList.add("live");
      singStatus(text.live);
    } else if (message.type === "error") {
      stopSinging(text[message.reason] || text.lost, "error");
    }
  };
  socket.onclose = () => stopSinging(text.lost, "error");
  state.capture.port.onmessage = (event) => {
    $("level").style.width = `${Math.min(100, Math.round(event.data.peak * 140))}%`;
    if (state.ready && socket.readyState === WebSocket.OPEN && socket.bufferedAmount < MAX_BUFFERED_BYTES) {
      socket.send(event.data.pcm);
    }
  };
}

async function startSinging() {
  if (!token) {
    singStatus(text.noToken, "error");
    return;
  }
  if (!navigator.mediaDevices || !window.AudioWorkletNode) {
    singStatus(text.noMic, "error");
    return;
  }
  $("sing").disabled = true;
  singStatus(text.connecting);
  let audio;
  try {
    audio = await openAudio();
  } catch (error) {
    $("sing").disabled = false;
    singStatus(error && error.name === "NotAllowedError" ? text.denied : text.noMic, "error");
    return;
  }
  const mic = remote.state && remote.state.microphone;
  if (remote.ready && mic && (mic.source !== "phone" || !mic.enabled)) {
    await command("mic.source", { source: "phone" });
    await command("mic.enable", { enabled: true });
  }
  singing = { ...audio, socket: null, ready: false, wakeLock: null };
  connectMic(singing);
  requestWakeLock(singing);
}

/* ---------- Tabs ---------- */

const TABS = ["now", "search", "queue", "mic"];

function showTab(name) {
  for (const tab of TABS) {
    $(`tab-${tab}`).classList.toggle("active", tab === name);
    $(`nav-${tab}`).classList.toggle("active", tab === name);
  }
}

function renderAll() {
  renderNow();
  renderQueue();
  renderMic();
}

$("appTitle").textContent = text.title;
document.title = text.title;
$("tabs").append(...TABS.map((tab) => h("button", { id: `nav-${tab}`, onclick: () => showTab(tab) }, text[tab])));
buildNow();
buildSearch();
buildQueue();
buildMic();
renderAll();
showTab(token ? "now" : "mic");
connectRemote();
setInterval(tickClock, 250);
document.addEventListener("visibilitychange", () => {
  if (singing && document.visibilityState === "visible") {
    requestWakeLock(singing);
  }
});
