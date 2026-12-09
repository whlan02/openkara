import type { Backend } from "@/lib/backend";
import {
  sourceAllows,
  sourceReady,
  useCatalogStore,
} from "@/stores/catalog-store";
import { usePlayerStore } from "@/stores/player-store";
import { useQueueStore } from "@/stores/queue-store";
import type { MicSource, StreamingTrack } from "@/types/ipc";
import { usePhoneRemoteStore } from "./phone-remote-store";
import {
  dismissRequest,
  queueLibrarySong,
  requestOnlineSong,
} from "./song-requests";
import { songInfo } from "./remote-state";

const KEY_LIMIT = 6;
const LIBRARY_RESULTS = 30;
const MAX_QUERY = 100;

type Args = Record<string, unknown>;
export type RemoteAction = (args: Args) => Promise<unknown>;

class RemoteArgumentError extends Error {}

function num(args: Args, name: string, min: number, max: number): number {
  const value = args[name];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RemoteArgumentError(`${name} must be a number`);
  }
  return Math.min(max, Math.max(min, value));
}

function str(args: Args, name: string, maxLength = 256): string {
  const value = args[name];
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > maxLength
  ) {
    throw new RemoteArgumentError(`${name} must be a short string`);
  }
  return value;
}

function onlineResult(track: StreamingTrack, canImport: boolean) {
  return {
    sourceId: track.source_id,
    remoteId: track.remote_track_id,
    title: track.title,
    artist: track.artist,
    durationMs: track.duration_ms,
    librarySongId: track.library_song_id,
    available: !!track.library_song_id || (canImport && !track.refusal),
  };
}

async function searchOnline(backend: Backend, query: string) {
  const catalog = useCatalogStore.getState();
  const sources = catalog.sources.filter(
    (source) =>
      sourceReady(source) && source.manifest?.capabilities.includes("search"),
  );
  return Promise.all(
    sources.map(async (source) => {
      const id = source.source_id;
      if (catalog.sourceStates[id]?.sessionStatus !== "ready") {
        await useCatalogStore.getState().loadSession(id);
      }
      const session = useCatalogStore.getState().sourceStates[id]?.session;
      if (!sourceAllows(source, "search", session)) {
        return { sourceId: id, name: source.name, signedOut: true, tracks: [] };
      }
      const canImport = sourceAllows(source, "import", session);
      try {
        const page = await backend.catalog.searchStreamingSource(
          id,
          query,
          null,
        );
        return {
          sourceId: id,
          name: source.name,
          signedOut: false,
          tracks: page.tracks.map((track) => onlineResult(track, canImport)),
        };
      } catch {
        return {
          sourceId: id,
          name: source.name,
          signedOut: false,
          tracks: [],
        };
      }
    }),
  );
}

async function search(backend: Backend, args: Args) {
  const query = str(args, "query", MAX_QUERY).trim();
  const [songs, online] = await Promise.all([
    backend.library.searchLibrary(query),
    searchOnline(backend, query),
  ]);
  return {
    query,
    library: songs.slice(0, LIBRARY_RESULTS).map((song) => ({
      id: song.hash,
      ...songInfo(song.hash),
      title: song.title ?? songInfo(song.hash).title,
      artist: song.artist ?? "",
    })),
    online,
  };
}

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
  requestOnlineSong({
    sourceId,
    remoteId: str(args, "remoteId"),
    title: str(args, "title"),
    artist: typeof args.artist === "string" ? args.artist.slice(0, 256) : "",
  });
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
    "queue.play": playFromQueue,
    "queue.next": async (args) =>
      useQueueStore.getState().playNext(str(args, "id")),
    "queue.remove": async (args) =>
      useQueueStore.getState().removeSongIds([str(args, "id")]),
    "queue.move": async (args) => moveInQueue(args),
    "song.separate": async (args) => {
      await backend.separation.separate(str(args, "id"));
    },
    search: (args) => search(backend, args),
    "request.add": async (args) => requestSong(backend, args),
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
