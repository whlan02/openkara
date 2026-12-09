"use strict";

const PROTOCOL_VERSION = 1;
const MAX_BUFFERED_BYTES = 64 * 1024;

const TEXT = {
  en: {
    title: "OpenKara Microphone",
    start: "Start singing",
    stop: "Stop",
    ready: "Tap the button to use this phone as a microphone.",
    connecting: "Connecting…",
    live: "You are live. Sing!",
    stopped: "Stopped.",
    hint: "Keep this page open and the screen on while you sing.",
    noToken: "This link has no pairing code. Scan the QR code in OpenKara again.",
    noMic: "This browser cannot use the microphone here.",
    denied: "Microphone permission was refused. Allow it in the browser settings.",
    token: "This QR code is no longer valid. Scan the new QR code in OpenKara.",
    busy: "Another phone is already the microphone.",
    version: "OpenKara was updated. Reload this page.",
    format: "OpenKara refused the audio format.",
    lost: "Connection to OpenKara was lost.",
  },
  zh: {
    title: "OpenKara 话筒",
    start: "开始唱",
    stop: "停止",
    ready: "点按钮，把这部手机当话筒。",
    connecting: "正在连接…",
    live: "已连上，开唱吧！",
    stopped: "已停止。",
    hint: "唱歌时请保持这个页面在前台、屏幕常亮。",
    noToken: "这个链接没有配对码，请在 OpenKara 里重新扫码。",
    noMic: "这个浏览器在这里用不了麦克风。",
    denied: "麦克风权限被拒绝，请在浏览器设置里允许。",
    token: "二维码已失效，请扫 OpenKara 里的新二维码。",
    busy: "已经有另一部手机在当话筒了。",
    version: "OpenKara 已更新，请刷新这个页面。",
    format: "OpenKara 不接受这个音频格式。",
    lost: "和 OpenKara 的连接断了。",
  },
};

const text = navigator.language.toLowerCase().startsWith("zh") ? TEXT.zh : TEXT.en;
const token = location.hash.slice(1);
const statusEl = document.getElementById("status");
const toggle = document.getElementById("toggle");
const level = document.getElementById("level");

let session = null;

function show(message, kind) {
  statusEl.textContent = message;
  statusEl.className = kind || "";
}

function setLive(live) {
  toggle.textContent = live ? text.stop : text.start;
  toggle.classList.toggle("live", live);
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

function stop(message, kind) {
  const state = session;
  session = null;
  if (state) {
    state.socket.onclose = null;
    state.socket.close();
    state.stream.getTracks().forEach((track) => track.stop());
    state.context.close();
    if (state.wakeLock) {
      state.wakeLock.release();
    }
  }
  level.style.width = "0";
  setLive(false);
  toggle.disabled = false;
  show(message || text.stopped, kind);
}

async function openAudio() {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 1,
    },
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

function connect(state) {
  const socket = new WebSocket(`wss://${location.host}/ws`);
  socket.binaryType = "arraybuffer";
  state.socket = socket;
  socket.onopen = () => {
    socket.send(
      JSON.stringify({
        type: "hello",
        version: PROTOCOL_VERSION,
        token,
        sampleRate: state.context.sampleRate,
      }),
    );
  };
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.type === "ready") {
      state.ready = true;
      toggle.disabled = false;
      setLive(true);
      show(text.live, "live");
    } else if (message.type === "error") {
      stop(text[message.reason] || text.lost, "error");
    }
  };
  socket.onclose = () => stop(text.lost, "error");
  state.capture.port.onmessage = (event) => {
    level.style.width = `${Math.min(100, Math.round(event.data.peak * 140))}%`;
    if (state.ready && socket.readyState === WebSocket.OPEN && socket.bufferedAmount < MAX_BUFFERED_BYTES) {
      socket.send(event.data.pcm);
    }
  };
}

async function start() {
  if (!token) {
    show(text.noToken, "error");
    return;
  }
  if (!navigator.mediaDevices || !window.AudioWorkletNode) {
    show(text.noMic, "error");
    return;
  }
  toggle.disabled = true;
  show(text.connecting);
  let audio;
  try {
    audio = await openAudio();
  } catch (error) {
    toggle.disabled = false;
    show(error && error.name === "NotAllowedError" ? text.denied : text.noMic, "error");
    return;
  }
  session = { ...audio, socket: null, ready: false, wakeLock: null };
  connect(session);
  requestWakeLock(session);
}

document.getElementById("title").textContent = text.title;
document.getElementById("hint").textContent = text.hint;
document.title = text.title;
setLive(false);
show(token ? text.ready : text.noToken, token ? "" : "error");
toggle.addEventListener("click", () => (session ? stop() : start()));
document.addEventListener("visibilitychange", () => {
  if (session && document.visibilityState === "visible") {
    requestWakeLock(session);
  }
});
