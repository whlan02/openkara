import { create } from "zustand";
import {
  command,
  PROTOCOL_VERSION,
  socketUrl,
  token,
  useConnection,
} from "./connection";

const MAX_BUFFERED_BYTES = 64 * 1024;
const FLOOR_DB = -60;

/** Message keys under `phone.mic.*`. */
type MicMessage =
  | "connecting"
  | "live"
  | "stopped"
  | "noToken"
  | "noMic"
  | "denied"
  | "token"
  | "busy"
  | "version"
  | "format"
  | "off"
  | "lost";

interface MicCaptureStore {
  phase: "idle" | "starting" | "live";
  message: MicMessage | null;
  failed: boolean;
}

export const useMicCapture = create<MicCaptureStore>(() => ({
  phase: "idle",
  message: null,
  failed: false,
}));

interface Session {
  stream: MediaStream;
  context: AudioContext;
  capture: AudioWorkletNode;
  socket: WebSocket | null;
  ready: boolean;
  wakeLock: WakeLockSentinel | null;
}

let session: Session | null = null;
let peak = 0;

/** Input level for the meter, 0..1 on a −60…0 dBFS scale, decaying. */
export function micLevel(): number {
  peak *= 0.9;
  if (peak <= 0) return 0;
  const db = 20 * Math.log10(peak);
  return Math.max(0, Math.min(1, (db - FLOOR_DB) / -FLOOR_DB));
}

async function keepAwake(current: Session) {
  if (!("wakeLock" in navigator) || document.visibilityState !== "visible") {
    return;
  }
  try {
    current.wakeLock = await navigator.wakeLock.request("screen");
  } catch {
    current.wakeLock = null;
  }
}

export function stopSinging(message: MicMessage = "stopped", failed = false) {
  const current = session;
  session = null;
  peak = 0;
  if (current) {
    if (current.socket) {
      current.socket.onclose = null;
      current.socket.close();
    }
    for (const track of current.stream.getTracks()) track.stop();
    void current.context.close();
    void current.wakeLock?.release();
  }
  useMicCapture.setState({ phase: "idle", message, failed });
}

async function openAudio() {
  const stream = await navigator.mediaDevices.getUserMedia({
    // Automatic gain brings a phone mic up to singing level; echo
    // cancellation and noise suppression would smear the voice.
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: true,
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

function connectMic(current: Session) {
  const socket = new WebSocket(socketUrl());
  socket.binaryType = "arraybuffer";
  current.socket = socket;
  socket.onopen = () =>
    socket.send(
      JSON.stringify({
        type: "hello",
        version: PROTOCOL_VERSION,
        token,
        role: "mic",
        sampleRate: current.context.sampleRate,
      }),
    );
  socket.onmessage = (event) => {
    const message = JSON.parse(String(event.data)) as {
      type: string;
      reason?: MicMessage;
    };
    if (message.type === "ready") {
      current.ready = true;
      useMicCapture.setState({ phase: "live", message: "live", failed: false });
    } else if (message.type === "error") {
      stopSinging(message.reason ?? "lost", true);
    }
  };
  socket.onclose = () => stopSinging("lost", true);
  current.capture.port.onmessage = (
    event: MessageEvent<{ pcm: ArrayBuffer; peak: number }>,
  ) => {
    peak = Math.max(peak, event.data.peak);
    if (
      current.ready &&
      socket.readyState === WebSocket.OPEN &&
      socket.bufferedAmount < MAX_BUFFERED_BYTES
    ) {
      socket.send(event.data.pcm);
    }
  };
}

export async function startSinging() {
  if (!token) {
    useMicCapture.setState({ message: "noToken", failed: true });
    return;
  }
  if (!navigator.mediaDevices || !("AudioWorkletNode" in window)) {
    useMicCapture.setState({ message: "noMic", failed: true });
    return;
  }
  useMicCapture.setState({
    phase: "starting",
    message: "connecting",
    failed: false,
  });
  let audio: Awaited<ReturnType<typeof openAudio>>;
  try {
    audio = await openAudio();
  } catch (error) {
    const denied =
      error instanceof DOMException && error.name === "NotAllowedError";
    useMicCapture.setState({
      phase: "idle",
      message: denied ? "denied" : "noMic",
      failed: true,
    });
    return;
  }
  const mic = useConnection.getState().state?.microphone;
  if (mic && (mic.source !== "phone" || !mic.enabled)) {
    await command("mic.source", { source: "phone" }).catch(() => undefined);
    await command("mic.enable", { enabled: true }).catch(() => undefined);
  }
  const current: Session = {
    ...audio,
    socket: null,
    ready: false,
    wakeLock: null,
  };
  session = current;
  connectMic(current);
  void keepAwake(current);
}

document.addEventListener("visibilitychange", () => {
  if (session && document.visibilityState === "visible") {
    void keepAwake(session);
  }
});
