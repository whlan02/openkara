import type { Backend } from "@/lib/backend";
import { sourceAllows, useCatalogStore } from "@/stores/catalog-store";
import { useLyricsStore } from "@/stores/lyrics-store";
import { usePlayerStore } from "@/stores/player-store";
import { useQueueStore } from "@/stores/queue-store";
import { useSettingsStore } from "@/stores/settings-store";
import type { MicSource } from "@/types/ipc";
import { usePhoneRemoteStore } from "./phone-remote-store";
import {
  dismissRequest,
  queueLibrarySong,
  requestOnlineSong,
} from "./song-requests";
import { createCatalogActions } from "./catalog-actions";
import { type Args, num, RemoteArgumentError, str } from "./remote-args";

const KEY_LIMIT = 6;
const MAX_BATCH = 200;

export type RemoteAction = (args: Args) => Promise<unknown>;

function requestSong(backend: Backend, args: Args) {
  const librarySongId = args.librarySongId;
  if (typeof librarySongId === "string" && librarySongId) {
    queueLibrarySong(backend, librarySongId);
    return;
  }
  const sourceId = str(args, "sourceId");
  const source = useCatalogStore
    .getState()
    .sources.find((item) => item.source_id === sourceId);
  const session = useCatalogStore.getState().sourceStates[sourceId]?.session;
  if (!sourceAllows(source, "import", session)) {
    throw new RemoteArgumentError("this source cannot download songs now");
  }
  const cover = args.cover;
  requestOnlineSong({
    sourceId,
    remoteId: str(args, "remoteId"),
    title: str(args, "title"),
    artist: typeof args.artist === "string" ? args.artist.slice(0, 256) : "",
    cover:
      typeof cover === "string" && cover.length > 0 && cover.length <= 512
        ? cover
        : null,
  });
}

function requestSongs(backend: Backend, args: Args) {
  const items = args.items;
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_BATCH) {
    throw new RemoteArgumentError(`items must hold 1 to ${MAX_BATCH} songs`);
  }
  for (const item of items) {
    requestSong(backend, (item ?? {}) as Args);
  }
}

function moveInQueue(args: Args) {
  const queue = useQueueStore.getState();
  const from = queue.queue.indexOf(str(args, "id"));
  if (from < 0) return;
  const to = Math.min(
    queue.queue.length - 1,
    Math.max(0, from + num(args, "delta", -1000, 1000)),
  );
  queue.reorder(from, to);
}

async function playFromQueue(args: Args) {
  const id = str(args, "id");
  useQueueStore.getState().removeSongIds([id]);
  await usePlayerStore.getState().playNow(id);
}

async function refreshMicrophone(backend: Backend, next?: Promise<unknown>) {
  if (next) await next;
  usePhoneRemoteStore
    .getState()
    .setMicrophone(await backend.microphone.getState());
}

/**
 * The only things a phone may do (ADR 0054). Each runs through the same store
 * action the desktop control uses.
 */
export function createRemoteActions(
  backend: Backend,
): Record<string, RemoteAction> {
  const player = () => usePlayerStore.getState();
  return {
    "player.toggle": async () => {
      const { snapshot, pause, resume } = player();
      await (snapshot?.is_playing ? pause() : resume());
    },
    "player.next": () => player().skipForward(),
    "player.previous": () => player().skipBack(),
    "player.seek": (args) => player().seek(num(args, "ms", 0, 24 * 3600_000)),
    "player.volume": (args) => player().setVolume(num(args, "level", 0, 1)),
    "player.vocals": (args) =>
      player().setStemVolume("vocals", num(args, "level", 0, 1)),
    "player.accompaniment": async (args) => {
      const level = num(args, "level", 0, 1);
      await Promise.all(
        (["drums", "bass", "other"] as const).map((stem) =>
          player().setStemVolume(stem, level),
        ),
      );
    },
    "player.pitch": (args) =>
      player().setPitchSemitones(
        Math.round(num(args, "semitones", -KEY_LIMIT, KEY_LIMIT)),
      ),
    // Offset 0 resets; the song is whatever the desktop shows lyrics for.
    "lyrics.offset": async (args) => {
      const deltaMs = Math.round(num(args, "deltaMs", -10_000, 10_000));
      const { songId, adjustOffset, resetOffset } = useLyricsStore.getState();
      if (!songId) return;
      await (deltaMs === 0
        ? resetOffset(songId)
        : adjustOffset(songId, deltaMs));
    },
    "lyrics.romanize": async (args) =>
      useLyricsStore.getState().setRomanizedVisibility(args.show === true),
    "lyrics.font": async (args) => {
      const delta = Math.round(num(args, "delta", -1, 1));
      const settings = useSettingsStore.getState();
      await (delta === 0
        ? settings.resetLyricsFontStep()
        : settings.adjustLyricsFontStep(delta));
    },
    "queue.play": playFromQueue,
    "queue.next": async (args) =>
      useQueueStore.getState().playNext(str(args, "id")),
    "queue.remove": async (args) =>
      useQueueStore.getState().removeSongIds([str(args, "id")]),
    "queue.move": async (args) => moveInQueue(args),
    "song.separate": async (args) => {
      await backend.separation.separate(str(args, "id"));
    },
    ...createCatalogActions(backend),
    "request.add": async (args) => requestSong(backend, args),
    "request.addMany": async (args) => requestSongs(backend, args),
    "request.dismiss": async (args) => dismissRequest(str(args, "key")),
    "settings.separateAfterDownload": async (args) =>
      usePhoneRemoteStore
        .getState()
        .setSeparateAfterDownload(args.enabled === true),
    "mic.refresh": () => refreshMicrophone(backend),
    "mic.enable": (args) =>
      refreshMicrophone(
        backend,
        backend.microphone.setEnabled(args.enabled === true),
      ),
    "mic.source": (args) => {
      const source: MicSource = args.source === "phone" ? "phone" : "device";
      return refreshMicrophone(backend, backend.microphone.setSource(source));
    },
    "mic.device": (args) =>
      refreshMicrophone(
        backend,
        backend.microphone.setDevice(
          args.deviceId === "" ? null : str(args, "deviceId"),
        ),
      ),
    "mic.popFilter": (args) =>
      refreshMicrophone(
        backend,
        backend.microphone.setPopFilter(args.enabled === true),
      ),
    "mic.exclusive": (args) =>
      refreshMicrophone(
        backend,
        backend.microphone.setExclusive(args.enabled === true),
      ),
    "mic.levels": (args) =>
      refreshMicrophone(
        backend,
        backend.microphone.setLevels(
          num(args, "gain", 0, 4),
          num(args, "reverb", 0, 1),
        ),
      ),
  };
}

export function isArgumentError(error: unknown): boolean {
  return error instanceof RemoteArgumentError;
}
