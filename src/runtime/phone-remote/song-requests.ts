import type { Backend } from "@/lib/backend";
import { onlinePreviewQueueId } from "@/playback";
import { useCatalogStore } from "@/stores/catalog-store";
import { useLibraryStore } from "@/stores/library-store";
import { useQueueStore } from "@/stores/queue-store";
import type { StreamingImportTrackState } from "@/types/ipc";
import { type SongRequest, usePhoneRemoteStore } from "./phone-remote-store";

const FAILED_VISIBLE_MS = 15_000;

export interface OnlineRequest {
  sourceId: string;
  remoteId: string;
  title: string;
  artist: string;
}

/** Queues a library song, and separates it when the phone asked for that. */
export function queueLibrarySong(backend: Backend, songId: string) {
  useQueueStore.getState().addToQueue(songId);
  const { separateAfterDownload } = usePhoneRemoteStore.getState();
  const status = useLibraryStore.getState().separationStatuses[songId];
  if (
    separateAfterDownload &&
    status?.state !== "completed" &&
    status?.state !== "running"
  ) {
    void backend.separation
      .separate(songId)
      .then((next) => useLibraryStore.getState().updateSeparationStatus(next))
      .catch(() => undefined);
  }
}

export function requestOnlineSong(request: OnlineRequest) {
  const key = onlinePreviewQueueId(request.sourceId, request.remoteId);
  const remote = usePhoneRemoteStore.getState();
  remote.remember(key, { title: request.title, artist: request.artist });
  if (remote.requests.some((item) => item.key === key)) return;
  remote.setRequests((requests) => [
    ...requests,
    { ...request, key, status: "waiting", percent: null },
  ]);
  pumpRequests();
}

export function dismissRequest(key: string) {
  usePhoneRemoteStore
    .getState()
    .setRequests((requests) => requests.filter((item) => item.key !== key));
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
    dismissRequest(request.key);
    queueLibrarySong(backend, state.song_id);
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
  return useCatalogStore.subscribe((catalog, previous) => {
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
}
