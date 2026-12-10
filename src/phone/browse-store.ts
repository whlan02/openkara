import { create } from "zustand";
import type {
  PhoneLibrarySong,
  PhonePlaylist,
  PhonePlaylistDetail,
  PhoneSource,
  PhoneTrack,
} from "@/types/phone-remote";
import { command, CommandError } from "./connection";

export const LIBRARY = "library";

export type BrowseView = "liked" | "playlists" | "results";

export interface Listing<T> {
  items: T[];
  cursor: string | null;
  status: "idle" | "loading" | "ready" | "error";
  error: string | null;
}

export interface PlaylistHeader {
  id: string;
  name: string;
  cover: string | null;
  creator: string | null;
  count: number | null;
}

const EMPTY: Listing<never> = {
  items: [],
  cursor: null,
  status: "idle",
  error: null,
};

interface BrowseStore {
  sources: PhoneSource[] | null;
  /** `LIBRARY` or an online source id. */
  active: string;
  view: BrowseView;
  draft: string;
  /** Query the shown results belong to, per source. */
  queries: Record<string, string>;
  playlist: PlaylistHeader | null;
  lists: Record<string, Listing<unknown>>;
  setDraft: (draft: string) => void;
  loadSources: () => Promise<void>;
  select: (active: string) => void;
  setView: (view: BrowseView) => void;
  search: () => void;
  clearSearch: () => void;
  openPlaylist: (playlist: PhonePlaylist) => void;
  closePlaylist: () => void;
  /** Loads the visible list, or its next page with `more`. */
  load: (more?: boolean) => Promise<void>;
}

/** Key of the list on screen. */
export function listKey(state: {
  active: string;
  view: BrowseView;
  playlist: PlaylistHeader | null;
}): string {
  if (state.active === LIBRARY) return LIBRARY;
  if (state.view === "playlists" && state.playlist) {
    return `${state.active}:playlist:${state.playlist.id}`;
  }
  return `${state.active}:${state.view}`;
}

export function listing<T>(
  lists: Record<string, Listing<unknown>>,
  key: string,
): Listing<T> {
  return (lists[key] as Listing<T> | undefined) ?? EMPTY;
}

/** Views a source offers, in the desktop order. */
export function viewsOf(source: PhoneSource | undefined, query: string) {
  const views: BrowseView[] = [];
  if (!source) return views;
  if (source.liked) views.push("liked");
  if (source.playlists) views.push("playlists");
  if (source.search && (query || views.length === 0)) views.push("results");
  return views;
}

type Page<T> = { items: T[]; cursor: string | null };

export const useBrowse = create<BrowseStore>((set, get) => {
  const patch = (key: string, next: Partial<Listing<unknown>>) =>
    set((state) => ({
      lists: {
        ...state.lists,
        [key]: { ...listing(state.lists, key), ...next },
      },
    }));

  async function fetchPage(
    key: string,
    cursor: string | null,
  ): Promise<Page<unknown>> {
    const state = get();
    const sourceId = state.active;
    if (sourceId === LIBRARY) {
      const songs = await command<PhoneLibrarySong[]>("library.search", {
        query: state.queries[LIBRARY] ?? "",
      });
      return { items: songs, cursor: null };
    }
    if (key.includes(":playlist:") && state.playlist) {
      const detail = await command<PhonePlaylistDetail>("catalog.playlist", {
        sourceId,
        playlistId: state.playlist.id,
        cursor,
      });
      set({
        playlist: {
          id: state.playlist.id,
          name: detail.name,
          cover: detail.cover,
          creator: detail.creator,
          count: detail.count,
        },
      });
      return { items: detail.tracks, cursor: detail.cursor };
    }
    if (state.view === "playlists") {
      return command<Page<PhonePlaylist>>("catalog.playlists", {
        sourceId,
        cursor,
      });
    }
    const page = await command<{ tracks: PhoneTrack[]; cursor: string | null }>(
      state.view === "liked" ? "catalog.liked" : "catalog.search",
      { sourceId, cursor, query: state.queries[sourceId] ?? "" },
    );
    return { items: page.tracks, cursor: page.cursor };
  }

  return {
    sources: null,
    active: LIBRARY,
    view: "liked",
    draft: "",
    queries: {},
    playlist: null,
    lists: {},
    setDraft: (draft) => set({ draft }),
    loadSources: async () => {
      try {
        const sources = await command<PhoneSource[]>("catalog.sources");
        const { active, sources: before } = get();
        const keep =
          before !== null &&
          (active === LIBRARY || sources.some((s) => s.id === active));
        set({ sources, active: keep ? active : (sources[0]?.id ?? LIBRARY) });
      } catch {
        set({ sources: get().sources ?? [] });
      }
      const { active, sources, queries } = get();
      const views = viewsOf(
        sources?.find((s) => s.id === active),
        queries[active] ?? "",
      );
      if (views.length > 0 && !views.includes(get().view)) {
        set({ view: views[0] });
      }
    },
    select: (active) => {
      const source = get().sources?.find((s) => s.id === active);
      const query = get().queries[active] ?? "";
      const views = viewsOf(source, query);
      set({
        active,
        playlist: null,
        draft: query,
        view: views.includes(get().view) ? get().view : (views[0] ?? "liked"),
      });
    },
    setView: (view) => set({ view, playlist: null }),
    search: () => {
      const { active, draft, lists } = get();
      const query = draft.trim();
      const next = { ...lists };
      delete next[active === LIBRARY ? LIBRARY : `${active}:results`];
      set((state) => ({
        queries: { ...state.queries, [active]: query },
        lists: next,
        playlist: null,
        view: active === LIBRARY || query ? "results" : state.view,
      }));
      void get().load();
    },
    clearSearch: () => {
      const { active, lists } = get();
      const next = { ...lists };
      delete next[active === LIBRARY ? LIBRARY : `${active}:results`];
      const queries = { ...get().queries, [active]: "" };
      const source = get().sources?.find((s) => s.id === active);
      set({
        draft: "",
        queries,
        lists: next,
        view: viewsOf(source, "")[0] ?? "liked",
      });
    },
    openPlaylist: (playlist) => {
      set({
        playlist: {
          id: playlist.id,
          name: playlist.name,
          cover: playlist.cover,
          creator: null,
          count: playlist.count,
        },
      });
      void get().load();
    },
    closePlaylist: () => set({ playlist: null }),
    load: async (more = false) => {
      const key = listKey(get());
      const current = listing(get().lists, key);
      if (current.status === "loading") return;
      if (more && !current.cursor) return;
      patch(key, { status: "loading", error: null });
      try {
        const page = await fetchPage(key, more ? current.cursor : null);
        set((state) => ({
          lists: {
            ...state.lists,
            [key]: {
              items: more
                ? [...listing(state.lists, key).items, ...page.items]
                : page.items,
              cursor: page.cursor,
              status: "ready",
              error: null,
            },
          },
        }));
      } catch (error) {
        patch(key, {
          status: "error",
          error: error instanceof CommandError ? error.message : String(error),
        });
      }
    },
  };
});
