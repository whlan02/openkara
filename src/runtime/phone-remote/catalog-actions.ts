import type { Backend } from "@/lib/backend";
import { onlinePreviewQueueId } from "@/playback";
import {
  sourceAllows,
  sourceReady,
  useCatalogStore,
} from "@/stores/catalog-store";
import { useLibraryStore } from "@/stores/library-store";
import type { SourceSnapshot, StreamingTrack } from "@/types/ipc";
import type {
  PhoneLibrarySong,
  PhonePlaylistDetail,
  PhonePlaylistPage,
  PhoneSource,
  PhoneTrack,
  PhoneTrackPage,
} from "@/types/phone-remote";
import { songInfo } from "./remote-state";
import { type Args, cursor, RemoteArgumentError, str } from "./remote-args";

const LIBRARY_RESULTS = 60;
const MAX_QUERY = 100;

function phoneTrack(track: StreamingTrack, canImport: boolean): PhoneTrack {
  const key = onlinePreviewQueueId(track.source_id, track.remote_track_id);
  return {
    key,
    sourceId: track.source_id,
    remoteId: track.remote_track_id,
    title: track.title,
    artist: track.artist,
    album: track.album,
    durationMs: track.duration_ms,
    cover: track.cover_url,
    librarySongId: track.library_song_id,
    available: !!track.library_song_id || (canImport && !track.refusal),
  };
}

async function session(source: SourceSnapshot) {
  const id = source.source_id;
  if (useCatalogStore.getState().sourceStates[id]?.sessionStatus !== "ready") {
    await useCatalogStore.getState().loadSession(id);
  }
  return useCatalogStore.getState().sourceStates[id]?.session ?? null;
}

/** The source a phone named, checked for one capability. */
async function openSource(args: Args, capability: string) {
  const id = str(args, "sourceId");
  const source = useCatalogStore
    .getState()
    .sources.find((item) => item.source_id === id);
  if (!sourceReady(source)) {
    throw new RemoteArgumentError("this source is not available");
  }
  const current = await session(source);
  if (!sourceAllows(source, capability, current)) {
    throw new RemoteArgumentError("sign in to this source on the computer");
  }
  return { id, canImport: sourceAllows(source, "import", current) };
}

async function listSources(): Promise<PhoneSource[]> {
  const ready = useCatalogStore.getState().sources.filter(sourceReady);
  return Promise.all(
    ready.map(async (source) => {
      const current = await session(source);
      const allows = (capability: string) =>
        sourceAllows(source, capability, current);
      return {
        id: source.source_id,
        name: source.name,
        search: allows("search"),
        liked: allows("liked_tracks"),
        playlists: allows("playlists") && allows("playlist_tracks"),
        canImport: allows("import"),
      };
    }),
  );
}

async function liked(backend: Backend, args: Args): Promise<PhoneTrackPage> {
  const { id, canImport } = await openSource(args, "liked_tracks");
  const page = await backend.catalog.listStreamingLikedTracks(id, cursor(args));
  return {
    tracks: page.tracks.map((track) => phoneTrack(track, canImport)),
    cursor: page.next_cursor,
  };
}

async function search(backend: Backend, args: Args): Promise<PhoneTrackPage> {
  const { id, canImport } = await openSource(args, "search");
  const query = str(args, "query", MAX_QUERY).trim();
  const page = await backend.catalog.searchStreamingSource(
    id,
    query,
    cursor(args),
  );
  return {
    tracks: page.tracks.map((track) => phoneTrack(track, canImport)),
    cursor: page.next_cursor,
  };
}

async function playlists(
  backend: Backend,
  args: Args,
): Promise<PhonePlaylistPage> {
  const { id } = await openSource(args, "playlists");
  const page = await backend.catalog.listStreamingPlaylists(id, cursor(args));
  return {
    items: page.items.map((item) => ({
      id: item.remote_id,
      name: item.name,
      count: item.track_count,
      cover: item.cover_url,
    })),
    cursor: page.next_cursor,
  };
}

async function playlist(
  backend: Backend,
  args: Args,
): Promise<PhonePlaylistDetail> {
  const { id, canImport } = await openSource(args, "playlist_tracks");
  const detail = await backend.catalog.getStreamingPlaylist(
    id,
    str(args, "playlistId"),
    cursor(args),
  );
  return {
    name: detail.name,
    cover: detail.cover_url,
    creator: detail.creator,
    count: detail.track_count,
    tracks: detail.tracks.map((track) => phoneTrack(track, canImport)),
    cursor: detail.next_cursor,
  };
}

async function searchLibrary(
  backend: Backend,
  args: Args,
): Promise<PhoneLibrarySong[]> {
  const query = typeof args.query === "string" ? args.query.trim() : "";
  const songs = query
    ? await backend.library.searchLibrary(query.slice(0, MAX_QUERY))
    : useLibraryStore.getState().songs;
  const statuses = useLibraryStore.getState().separationStatuses;
  return songs.slice(0, LIBRARY_RESULTS).map((song) => ({
    id: song.hash,
    ...songInfo(song.hash),
    artist: song.artist ?? "",
    separated: statuses[song.hash]?.state === "completed",
    cover: song.has_cover_art ? `library-${song.hash}` : null,
  }));
}

/** Browsing online sources and the library the way the desktop does. */
export function createCatalogActions(backend: Backend) {
  return {
    "catalog.sources": () => listSources(),
    "catalog.liked": (args: Args) => liked(backend, args),
    "catalog.search": (args: Args) => search(backend, args),
    "catalog.playlists": (args: Args) => playlists(backend, args),
    "catalog.playlist": (args: Args) => playlist(backend, args),
    "library.search": (args: Args) => searchLibrary(backend, args),
  };
}
