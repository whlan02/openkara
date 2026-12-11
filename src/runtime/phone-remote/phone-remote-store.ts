import { create } from "zustand";
import type { MicrophoneState } from "@/types/ipc";
import type { PhoneRequestStatus } from "@/types/phone-remote";

const SEPARATE_KEY = "openkara.phoneRemote.separateAfterDownload";

export type SongRequestStatus = PhoneRequestStatus;

/** An online song a phone asked for; it joins the queue once imported. */
export interface SongRequest {
  key: string;
  sourceId: string;
  remoteId: string;
  /** Library hash once known (after import, or a library request). */
  songId: string | null;
  title: string;
  artist: string;
  status: SongRequestStatus;
  percent: number | null;
  /** Artwork key, served at `/art/<key>`. */
  cover: string | null;
}

export interface SongInfo {
  title: string;
  artist: string;
}

interface PhoneRemoteStore {
  /** Phone Remote is on; the bridge publishes state only then. */
  enabled: boolean;
  separateAfterDownload: boolean;
  requests: SongRequest[];
  /** Titles learned from phone searches, for queue rows the library list lacks. */
  known: Record<string, SongInfo>;
  microphone: MicrophoneState | null;
  setEnabled: (enabled: boolean) => void;
  setSeparateAfterDownload: (value: boolean) => void;
  setRequests: (update: (requests: SongRequest[]) => SongRequest[]) => void;
  remember: (id: string, info: SongInfo) => void;
  setMicrophone: (state: MicrophoneState) => void;
}

function readSeparateSetting(): boolean {
  try {
    return globalThis.localStorage?.getItem(SEPARATE_KEY) !== "false";
  } catch {
    return true;
  }
}

export const usePhoneRemoteStore = create<PhoneRemoteStore>((set) => ({
  enabled: false,
  separateAfterDownload: readSeparateSetting(),
  requests: [],
  known: {},
  microphone: null,
  setEnabled: (enabled) => set({ enabled }),
  setSeparateAfterDownload: (value) => {
    try {
      globalThis.localStorage?.setItem(SEPARATE_KEY, String(value));
    } catch {
      // Storage can be unavailable; the choice then lasts for this session.
    }
    set({ separateAfterDownload: value });
  },
  setRequests: (update) =>
    set((state) => ({ requests: update(state.requests) })),
  remember: (id, info) =>
    set((state) => ({ known: { ...state.known, [id]: info } })),
  setMicrophone: (microphone) => set({ microphone }),
}));
