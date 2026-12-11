import { create } from "zustand";
import { followComputerLanguage } from "./language";
import type { PhoneRemoteState } from "@/types/phone-remote";

export const PROTOCOL_VERSION = 1;
const STATE_VERSION = 5;
const RECONNECT_MS = 2000;
/** A drop shorter than this goes unmentioned. */
const LOST_NOTICE_MS = 2500;

/** Why OpenKara refused the phone, as the socket reports it. */
export type Refusal = "token" | "busy" | "version" | "format" | "off";

interface ConnectionStore {
  status: "connecting" | "ready" | "lost";
  refused: Refusal | null;
  state: PhoneRemoteState | null;
  /** `performance.now()` when `state` arrived, to advance the clock locally. */
  receivedAt: number;
  /** Last failure to show the user, or null. */
  error: string | null;
  /** Short confirmation, such as a song joining the queue. */
  toast: string | null;
  setError: (error: string | null) => void;
  showToast: (toast: string | null) => void;
}

export const useConnection = create<ConnectionStore>((set) => ({
  status: "connecting",
  refused: null,
  state: null,
  receivedAt: 0,
  error: null,
  toast: null,
  setError: (error) => set({ error }),
  showToast: (toast) => set({ toast }),
}));

/** The pairing token travels in the URL fragment, never in a request. */
export const token = location.hash.slice(1);

export function socketUrl() {
  return `wss://${location.host}/ws`;
}

type Reply = { ok: boolean; result: unknown };

let socket: WebSocket | null = null;
let nextId = 1;
const pending = new Map<number, (reply: Reply) => void>();

export class CommandError extends Error {}

let retryTimer: ReturnType<typeof setTimeout> | undefined;
let lostTimer: ReturnType<typeof setTimeout> | undefined;

function reportLostSoon() {
  lostTimer ??= setTimeout(() => {
    lostTimer = undefined;
    useConnection.setState({ status: "lost" });
  }, LOST_NOTICE_MS);
}

function cancelLostReport() {
  clearTimeout(lostTimer);
  lostTimer = undefined;
}

function receive(text: string) {
  const message = JSON.parse(text) as {
    type: string;
    id?: number;
    ok?: boolean;
    result?: unknown;
    state?: PhoneRemoteState | null;
    reason?: Refusal;
  };
  if (message.type === "ready") {
    cancelLostReport();
    useConnection.setState({ status: "ready", refused: null });
  } else if (message.type === "state") {
    const state = message.state ?? null;
    if (state && state.version !== STATE_VERSION) {
      useConnection.setState({ refused: "version" });
      return;
    }
    if (state?.language) followComputerLanguage(state.language);
    useConnection.setState({ state, receivedAt: performance.now() });
  } else if (message.type === "reply" && message.id !== undefined) {
    pending.get(message.id)?.({
      ok: message.ok === true,
      result: message.result,
    });
    pending.delete(message.id);
  } else if (message.type === "error") {
    useConnection.setState({ refused: message.reason ?? "format" });
  }
}

export function connect() {
  if (!token || socket) return;
  const current = new WebSocket(socketUrl());
  socket = current;
  current.onopen = () =>
    current.send(
      JSON.stringify({
        type: "hello",
        version: PROTOCOL_VERSION,
        token,
        role: "remote",
      }),
    );
  current.onmessage = (event) => receive(String(event.data));
  current.onclose = () => {
    socket = null;
    for (const resolve of pending.values()) resolve({ ok: false, result: "" });
    pending.clear();
    const { refused } = useConnection.getState();
    if (refused) {
      cancelLostReport();
      useConnection.setState({ status: "lost" });
    } else if (document.visibilityState === "visible") {
      reportLostSoon();
    }
    if (refused === "token" || refused === "version") return;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(connect, refused ? RECONNECT_MS * 5 : RECONNECT_MS);
  };
}

/**
 * Phone browsers drop the socket of a page in the background. Reconnect the
 * moment it is back, without announcing a drop the user could not have seen.
 */
document.addEventListener("visibilitychange", () => {
  cancelLostReport();
  const { status, refused } = useConnection.getState();
  if (document.visibilityState !== "visible" || socket || refused) return;
  if (status === "lost") useConnection.setState({ status: "connecting" });
  reportLostSoon();
  clearTimeout(retryTimer);
  connect();
});

/** Runs one allow-listed action on the computer and resolves with its result. */
export function command<T = unknown>(
  action: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const open = socket;
  if (!open || open.readyState !== WebSocket.OPEN) {
    return Promise.reject(new CommandError(""));
  }
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, (reply) =>
      reply.ok
        ? resolve(reply.result as T)
        : reject(new CommandError(String(reply.result ?? ""))),
    );
    open.send(JSON.stringify({ type: "command", id, action, args }));
  });
}

/** Fire-and-forget control; a failure shows in the error banner. */
export function send(action: string, args: Record<string, unknown> = {}) {
  command(action, args).catch((error: unknown) => {
    if (error instanceof CommandError && error.message) {
      useConnection.getState().setError(error.message);
    }
  });
}

/** Playback position now, advanced from the last snapshot. */
export function currentPositionMs(): number {
  const { state, receivedAt } = useConnection.getState();
  const now = state?.now;
  if (!now) return 0;
  const elapsed = now.playing
    ? (performance.now() - receivedAt) * (now.tempo || 1)
    : 0;
  return Math.min(now.positionMs + elapsed, now.durationMs || Infinity);
}
