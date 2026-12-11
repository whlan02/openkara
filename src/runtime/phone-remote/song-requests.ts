import type { Backend } from "@/lib/backend";
import { onlinePreviewQueueId } from "@/playback";
import { songCanBeSeparated } from "@/lib/song-media";
import { useCatalogStore } from "@/stores/catalog-store";
import { useLibraryStore } from "@/stores/library-store";
import { useQueueStore } from "@/stores/queue-store";
import type { StreamingImportTrackState } from "@/types/ipc";
import { type SongRequest, usePhoneRemoteStore } from "./phone-remote-store";
import { songInfo } from "./remote-state";

const FAILED_VISIBLE_MS = 15_000;

export interface OnlineRequest {
  sourceId: string;
  remoteId: string;
  title: string;
  artist: string;
  cover?: string | null;
}

/** Phone-started `separate()` that is still running after its request was removed. */
let inflightPhoneSeparation: string | null = null;
let activeBackend: Backend | null = null;

function useActiveBackend(backend: Backend) {
  activeBackend = backend;
}

function songIsQueued(songId: string) {
  return useQueueStore.getState().queue.includes(songId);
}

function requestForSong(songId: string) {
  return usePhoneRemoteStore
    .getState()
    .requests.find((item) => item.key === songId || item.songId === songId);
}

function libraryCover(songId: string): string | null {
  const song = useLibraryStore
    .getState()
    .songs.find((item) => item.hash === songId);
  return song?.has_cover_art ? `library-${songId}` : null;
}

function needsSeparation(songId: string) {
  if (!usePhoneRemoteStore.getState().separateAfterDownload) return false;
  const library = useLibraryStore.getState();
  if (library.separationStatuses[songId]?.state === "completed") return false;
  const song = library.songs.find((item) => item.hash === songId);
  if (song && !songCanBeSeparated(song)) return false;
  return true;
}

function enqueueSong(songId: string) {
  if (!songIsQueued(songId)) useQueueStore.getState().addToQueue(songId);
}

/** Queues a library song, or holds it until separation finishes when asked. */
export function queueLibrarySong(backend: Backend, songId: string) {
  useActiveBackend(backend);
  if (songIsQueued(songId) || requestForSong(songId)) return;
  if (!needsSeparation(songId)) {
    enqueueSong(songId);
    return;
  }
  const info = songInfo(songId);
  usePhoneRemoteStore.getState().remember(songId, info);
  usePhoneRemoteStore.getState().setRequests((requests) => [
    ...requests,
    {
      key: songId,
      sourceId: "",
      remoteId: "",
      songId,
      title: info.title,
      artist: info.artist,
      status: "waitingSeparation",
      percent: null,
      cover: libraryCover(songId),
    },
  ]);
  pumpSeparation(backend);
}

export function requestOnlineSong(request: OnlineRequest) {
  const key = onlinePreviewQueueId(request.sourceId, request.remoteId);
  const remote = usePhoneRemoteStore.getState();
  remote.remember(key, { title: request.title, artist: request.artist });
  if (remote.requests.some((item) => item.key === key)) return;
  remote.setRequests((requests) => [
    ...requests,
    {
      ...request,
      key,
      songId: null,
      status: "waiting",
      percent: null,
      cover: request.cover ?? null,
    },
  ]);
  pumpRequests();
}

export function dismissRequest(key: string) {
  usePhoneRemoteStore
    .getState()
    .setRequests((requests) => requests.filter((item) => item.key !== key));
  pumpRequests();
  if (activeBackend) pumpSeparation(activeBackend);
}

/** The catalog runs one import at a time; start the next waiting request. */
function pumpRequests() {
  const catalog = useCatalogStore.getState();
  const { requests } = usePhoneRemoteStore.getState();
  if (
    catalog.importRun?.phase === "running" ||
    requests.some((item) => item.status === "downloading")
  )
    return;
  const next = requests.find((item) => item.status === "waiting");
  if (!next) return;
  markRequest(next.key, { status: "downloading" });
  void catalog.importTracks([next.remoteId], null, next.title, next.sourceId);
}

function markRequest(key: string, patch: Partial<SongRequest>) {
  usePhoneRemoteStore
    .getState()
    .setRequests((requests) =>
      requests.map((item) => (item.key === key ? { ...item, ...patch } : item)),
    );
}

function finishIntoQueue(key: string) {
  const request = usePhoneRemoteStore
    .getState()
    .requests.find((item) => item.key === key);
  if (!request) return;
  const songId = request.songId;
  usePhoneRemoteStore
    .getState()
    .setRequests((requests) => requests.filter((item) => item.key !== key));
  if (songId) enqueueSong(songId);
}

function clearInflightIfSettled() {
  if (!inflightPhoneSeparation) return;
  const status =
    useLibraryStore.getState().separationStatuses[inflightPhoneSeparation];
  if (
    status &&
    (status.state === "completed" ||
      status.state === "failed" ||
      status.state === "idle")
  ) {
    inflightPhoneSeparation = null;
  }
}

function startSeparation(backend: Backend, request: SongRequest) {
  const songId = request.songId;
  if (!songId) return;
  if (!needsSeparation(songId)) {
    finishIntoQueue(request.key);
    pumpSeparation(backend);
    return;
  }
  const status = useLibraryStore.getState().separationStatuses[songId];
  if (status?.state === "running") {
    markRequest(request.key, {
      status: "separating",
      percent: status.percent,
    });
    return;
  }
  markRequest(request.key, {
    status: "separating",
    percent: status?.percent ?? null,
  });
  inflightPhoneSeparation = songId;
  void backend.separation
    .separate(songId)
    .then((next) => useLibraryStore.getState().updateSeparationStatus(next))
    .catch(() => {
      if (inflightPhoneSeparation === songId) inflightPhoneSeparation = null;
      finishIntoQueue(request.key);
      pumpSeparation(backend);
    });
}

function pumpSeparation(backend: Backend) {
  useActiveBackend(backend);
  clearInflightIfSettled();
  const { requests } = usePhoneRemoteStore.getState();
  if (requests.some((item) => item.status === "separating")) return;
  if (inflightPhoneSeparation) return;
  const next = requests.find((item) => item.status === "waitingSeparation");
  if (!next) return;
  startSeparation(backend, next);
}

/** The switch was turned off: nothing has to wait for separation any more. */
function releaseWaitingRequests() {
  for (const request of usePhoneRemoteStore.getState().requests) {
    if (request.status === "waitingSeparation") finishIntoQueue(request.key);
  }
}

function syncSeparationRequests(
  backend: Backend,
  before: ReturnType<typeof useLibraryStore.getState>["separationStatuses"],
) {
  clearInflightIfSettled();
  const statuses = useLibraryStore.getState().separationStatuses;
  for (const request of usePhoneRemoteStore.getState().requests) {
    if (request.status !== "separating" || !request.songId) continue;
    const status = statuses[request.songId];
    // Only this song's own update counts; an old "failed" must not end it.
    if (!status || status === before[request.songId]) continue;
    if (status.state === "running") {
      if (request.percent !== status.percent) {
        markRequest(request.key, { percent: status.percent });
      }
    } else {
      finishIntoQueue(request.key);
    }
  }
  pumpSeparation(backend);
}

function settle(
  backend: Backend,
  request: SongRequest,
  state: StreamingImportTrackState | undefined,
) {
  if (state?.kind === "imported") {
    const remote = usePhoneRemoteStore.getState();
    remote.remember(state.song_id, {
      title: request.title,
      artist: request.artist,
    });
    if (songIsQueued(state.song_id) || requestForSong(state.song_id)) {
      dismissRequest(request.key);
      return true;
    }
    if (needsSeparation(state.song_id)) {
      markRequest(request.key, {
        status: "waitingSeparation",
        percent: null,
        songId: state.song_id,
      });
      pumpSeparation(backend);
      return true;
    }
    dismissRequest(request.key);
    enqueueSong(state.song_id);
    return true;
  }
  if (state?.kind === "failed" || state?.kind === "skipped") {
    markRequest(request.key, { status: "failed", percent: null });
    setTimeout(() => dismissRequest(request.key), FAILED_VISIBLE_MS);
    return true;
  }
  if (state?.kind === "downloading") {
    const percent = state.percent ?? null;
    if (request.percent !== percent) markRequest(request.key, { percent });
  }
  return false;
}

/** Follows catalog import progress for the requests that phones made. */
export function watchSongRequests(backend: Backend): () => void {
  useActiveBackend(backend);
  inflightPhoneSeparation = null;
  const stopCatalog = useCatalogStore.subscribe((catalog, previous) => {
    if (
      catalog.trackStates === previous.trackStates &&
      catalog.importRun === previous.importRun
    )
      return;
    const active = usePhoneRemoteStore
      .getState()
      .requests.filter((item) => item.status === "downloading");
    let finished = false;
    for (const request of active) {
      finished =
        settle(backend, request, catalog.trackStates[request.key]) || finished;
    }
    const runEnded =
      previous.importRun?.phase === "running" &&
      catalog.importRun?.phase !== "running";
    if (runEnded) {
      for (const request of active) {
        const state = catalog.trackStates[request.key];
        if (!state || state.kind === "queued" || state.kind === "downloading")
          settle(backend, request, { kind: "failed", reason: "cancelled" });
      }
    }
    if (finished || runEnded) pumpRequests();
  });
  const stopLibrary = useLibraryStore.subscribe((library, previous) => {
    if (library.separationStatuses === previous.separationStatuses) return;
    syncSeparationRequests(backend, previous.separationStatuses);
  });
  const stopSetting = usePhoneRemoteStore.subscribe((remote, previous) => {
    if (previous.separateAfterDownload && !remote.separateAfterDownload) {
      releaseWaitingRequests();
    }
  });
  return () => {
    stopCatalog();
    stopLibrary();
    stopSetting();
    if (activeBackend === backend) activeBackend = null;
    inflightPhoneSeparation = null;
  };
}
