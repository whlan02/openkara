import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, Search, Settings, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { StreamingCover } from "@/components/Catalog/StreamingCover";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type {
  PhoneLibrarySong,
  PhonePlaylist,
  PhoneTrack,
} from "@/types/phone-remote";
import {
  type BrowseView,
  LIBRARY,
  listKey,
  listing,
  useBrowse,
  viewsOf,
} from "./browse-store";
import { command, CommandError, send, useConnection } from "./connection";
import { canRequest, useRowStatus } from "./row-status";
import { TrackList } from "./TrackList";

function libraryTrack(song: PhoneLibrarySong): PhoneTrack {
  return {
    key: song.id,
    sourceId: "",
    remoteId: "",
    title: song.title,
    artist: song.artist,
    album: null,
    durationMs: null,
    cover: song.cover,
    librarySongId: song.id,
    available: true,
  };
}

function requestArgs(track: PhoneTrack) {
  return track.librarySongId
    ? { librarySongId: track.librarySongId }
    : {
        sourceId: track.sourceId,
        remoteId: track.remoteId,
        title: track.title,
        artist: track.artist,
        cover: track.cover,
      };
}

function SourceChips() {
  const { t } = useTranslation();
  const sources = useBrowse((s) => s.sources);
  const active = useBrowse((s) => s.active);
  const select = useBrowse((s) => s.select);
  const chip = (id: string, label: string) => (
    <button
      key={id}
      type="button"
      aria-pressed={active === id}
      onClick={() => select(id)}
      className={`h-8 shrink-0 rounded-full px-3.5 text-[13px] font-medium transition-colors ${
        active === id
          ? "bg-[var(--color-text)] text-[var(--color-surface)]"
          : "bg-[var(--color-surface-muted)] text-[var(--color-text-dim)] ring-1 ring-inset ring-[var(--color-border)]"
      }`}
    >
      {label}
    </button>
  );
  return (
    <div className="flex items-center gap-2 px-4 pb-3">
      <div className="flex min-w-0 flex-1 gap-2 overflow-x-auto [scrollbar-width:none]">
        {(sources ?? []).map((source) => chip(source.id, source.name))}
        {chip(LIBRARY, t("phone.library"))}
      </div>
    </div>
  );
}

function SearchForm({ placeholder }: { placeholder: string }) {
  const { t } = useTranslation();
  const draft = useBrowse((s) => s.draft);
  const setDraft = useBrowse((s) => s.setDraft);
  const search = useBrowse((s) => s.search);
  const clearSearch = useBrowse((s) => s.clearSearch);
  return (
    <form
      role="search"
      className="flex gap-2 px-4 pb-3"
      onSubmit={(event) => {
        event.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur();
        search();
      }}
    >
      <div className="relative min-w-0 flex-1">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          enterKeyHint="search"
          aria-label={placeholder}
          placeholder={placeholder}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          // Safari zooms into a focused field whose text is under 16px, and the
          // 13px root makes `text-base` smaller than that.
          className="h-10 pl-8 pr-9 text-[16px] md:text-[16px]"
        />
        {draft ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t("catalog.streaming.clearSearch")}
            className="absolute right-0.5 top-1/2 -translate-y-1/2"
            onClick={clearSearch}
          >
            <X />
          </Button>
        ) : null}
      </div>
      <Button type="submit" variant="secondary" className="h-10 px-4">
        {t("catalog.streaming.search")}
      </Button>
    </form>
  );
}

function PlaylistGrid({ items }: { items: PhonePlaylist[] }) {
  const { t } = useTranslation();
  const openPlaylist = useBrowse((s) => s.openPlaylist);
  return (
    <div className="grid grid-cols-2 gap-1 px-2">
      {items.map((playlist) => (
        <button
          key={playlist.id}
          type="button"
          onClick={() => openPlaylist(playlist)}
          className="min-w-0 rounded-xl p-2 text-left active:bg-[var(--color-ghost-hover)]"
        >
          <StreamingCover
            url={playlist.cover}
            size={200}
            className="w-full rounded-lg"
          />
          <span className="mt-2 block truncate text-[14px] font-medium">
            {playlist.name}
          </span>
          {playlist.count !== null ? (
            <span className="block text-xs text-muted-foreground">
              {t("catalog.streaming.songCount", { count: playlist.count })}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

function PlaylistHeader() {
  const { t } = useTranslation();
  const playlist = useBrowse((s) => s.playlist);
  const closePlaylist = useBrowse((s) => s.closePlaylist);
  if (!playlist) return null;
  const meta = [
    playlist.creator
      ? t("catalog.streaming.byCreator", { creator: playlist.creator })
      : null,
    playlist.count !== null
      ? t("catalog.streaming.songCount", { count: playlist.count })
      : null,
  ].filter(Boolean);
  return (
    <div className="px-4 pb-3">
      <Button
        variant="ghost"
        className="-ml-2.5 mb-2 text-muted-foreground"
        onClick={closePlaylist}
      >
        <ChevronLeft />
        {t("catalog.streaming.back")}
      </Button>
      <div className="flex items-end gap-4">
        <StreamingCover
          url={playlist.cover}
          size={160}
          glow
          eager
          className="size-28 rounded-xl"
        />
        <div className="min-w-0 flex-1">
          <h2 className="line-clamp-2 text-xl font-semibold tracking-tight">
            {playlist.name}
          </h2>
          {meta.length > 0 ? (
            <p className="mt-1 text-[13px] text-muted-foreground">
              {meta.join(" · ")}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-6 py-12 text-center text-[14px] text-[var(--color-text-dim)]">
      {children}
    </p>
  );
}

/** Pick songs from online sources or the library and put them in the queue. */
export function BrowseTab({ onOpenSettings }: { onOpenSettings: () => void }) {
  const { t } = useTranslation();
  const ready = useConnection((s) => s.status === "ready");
  const refused = useConnection((s) => s.refused);
  const showToast = useConnection((s) => s.showToast);
  const setError = useConnection((s) => s.setError);
  const state = useBrowse();
  const statusOf = useRowStatus();
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const [hideUnavailable, setHideUnavailable] = useState(false);

  const source = state.sources?.find((s) => s.id === state.active);
  const isLibrary = state.active === LIBRARY;
  const query = state.queries[state.active] ?? "";
  const views = isLibrary ? [] : viewsOf(source, query);
  const view: BrowseView = views.includes(state.view)
    ? state.view
    : (views[0] ?? "results");
  const key = listKey({ ...state, view });
  const list = listing<unknown>(state.lists, key);
  const showsPlaylists = !isLibrary && view === "playlists" && !state.playlist;

  useEffect(() => {
    if (ready) void useBrowse.getState().loadSources();
  }, [ready]);
  const waiting = !isLibrary && (!source || (view === "results" && !query));
  useEffect(() => {
    if (ready && list.status === "idle" && !waiting) {
      void useBrowse.getState().load();
    }
  }, [ready, key, list.status, waiting]);
  useEffect(() => setSelection(null), [key]);

  const tracks = useMemo(() => {
    if (showsPlaylists) return [];
    const items = isLibrary
      ? (list.items as PhoneLibrarySong[]).map(libraryTrack)
      : (list.items as PhoneTrack[]);
    return hideUnavailable ? items.filter((track) => track.available) : items;
  }, [list.items, isLibrary, showsPlaylists, hideUnavailable]);
  const requestable = tracks.filter((track) =>
    canRequest(track, statusOf(track)),
  );

  const request = async (picked: PhoneTrack[]) => {
    if (picked.length === 0) return;
    try {
      await command("request.addMany", { items: picked.map(requestArgs) });
      showToast(
        picked.length === 1
          ? t("phone.requested", { title: picked[0].title })
          : t("phone.requestedMany", { count: picked.length }),
      );
    } catch (error) {
      if (error instanceof CommandError && error.message) {
        setError(error.message);
      }
    }
  };
  const toggle = (track: PhoneTrack) => {
    if (!canRequest(track, statusOf(track))) return;
    setSelection((current) => {
      const next = new Set(current);
      if (next.has(track.key)) next.delete(track.key);
      else next.add(track.key);
      return next;
    });
  };
  const onTap = (track: PhoneTrack) => {
    if (selection) {
      toggle(track);
      return;
    }
    const status = statusOf(track);
    if (status.request?.status === "failed") {
      send("request.dismiss", { key: status.request.key });
    }
    if (canRequest(track, status)) void request([track]);
  };
  const onLongPress = (track: PhoneTrack) => {
    if (!canRequest(track, statusOf(track))) return;
    setSelection((current) => new Set(current ?? []).add(track.key));
  };
  const picked = tracks.filter((track) => selection?.has(track.key));
  const allPicked =
    requestable.length > 0 && picked.length === requestable.length;

  const canSearch = isLibrary || !!source?.search;
  const linked = ready && !refused;

  return (
    <div className="pb-24">
      <header className="flex min-h-9 items-center gap-2 px-2 pb-2.5 pl-4 pt-3.5">
        <h1 className="min-w-0 flex-1 truncate text-2xl font-semibold tracking-tight">
          {t("phone.tab.browse")}
        </h1>
        <span className="flex shrink-0 items-center gap-1.5 text-[12px] text-[var(--color-text-dim)]">
          <span
            aria-hidden="true"
            className={`size-1.5 rounded-full ${
              linked
                ? "bg-[var(--color-success)]"
                : "bg-[var(--color-destructive)]"
            }`}
          />
          {linked ? t("phone.connected") : t("phone.disconnected")}
        </span>
        <button
          type="button"
          aria-label={t("phone.settings")}
          onClick={onOpenSettings}
          className="inline-flex size-11 shrink-0 items-center justify-center"
        >
          <Settings size={22} />
        </button>
      </header>
      {canSearch ? (
        <SearchForm
          placeholder={
            isLibrary
              ? t("phone.searchLibrary")
              : t("catalog.streaming.searchPlaceholder")
          }
        />
      ) : null}
      <SourceChips />
      {!isLibrary && source && views.length === 0 ? (
        <Notice>{t("phone.signInOnComputer", { name: source.name })}</Notice>
      ) : null}
      {views.length > 0 ? (
        <Tabs
          value={view}
          onValueChange={(value) => state.setView(value as BrowseView)}
          className="px-3 pb-2"
        >
          <TabsList
            variant="line"
            aria-label={t("catalog.streaming.tabsLabel")}
          >
            {views.map((item) => (
              <TabsTrigger key={item} value={item} className="px-3">
                {t(`catalog.streaming.${item}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      ) : null}
      {state.playlist && view === "playlists" ? <PlaylistHeader /> : null}
      {!showsPlaylists && tracks.length + list.items.length > 0 ? (
        <div className="flex h-10 items-center gap-2 px-4">
          {selection ? (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  setSelection(
                    allPicked
                      ? new Set()
                      : new Set(requestable.map((track) => track.key)),
                  )
                }
              >
                {allPicked ? t("phone.selectNone") : t("phone.selectAll")}
              </Button>
              <label className="ml-1 flex items-center gap-2 text-[13px] text-[var(--color-text-dim)]">
                <Switch
                  size="sm"
                  checked={hideUnavailable}
                  onCheckedChange={setHideUnavailable}
                />
                {t("catalog.streaming.hideUnavailable")}
              </label>
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto"
                onClick={() => setSelection(null)}
              >
                {t("catalog.streaming.selectDone")}
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setSelection(new Set())}
              >
                {t("catalog.streaming.select")}
              </Button>
              <span className="ml-auto text-[12px] text-[var(--color-text-dim)]">
                {t("phone.longPressHint")}
              </span>
            </>
          )}
        </div>
      ) : null}
      {list.status === "error" ? (
        <div className="px-6 py-10 text-center">
          <p className="font-medium">{t("catalog.streaming.loadFailed")}</p>
          <p className="mt-1 text-[13px] text-muted-foreground">{list.error}</p>
          <Button
            variant="outline"
            className="mt-3"
            onClick={() => void state.load()}
          >
            {t("common.retry")}
          </Button>
        </div>
      ) : null}
      {list.status === "loading" && list.items.length === 0 ? (
        <Notice>{t("common.loading")}</Notice>
      ) : null}
      {list.status === "ready" && list.items.length === 0 ? (
        <Notice>
          {isLibrary
            ? t("phone.libraryEmpty")
            : state.playlist
              ? t("catalog.streaming.playlistTracksEmpty")
              : view === "liked"
                ? t("catalog.streaming.likedEmpty")
                : view === "playlists"
                  ? t("catalog.streaming.playlistsEmpty")
                  : t("catalog.streaming.resultsEmpty", { query })}
        </Notice>
      ) : null}
      {showsPlaylists ? (
        <PlaylistGrid items={list.items as PhonePlaylist[]} />
      ) : (
        <div className="px-2">
          <TrackList
            tracks={tracks}
            selection={selection}
            onTap={onTap}
            onLongPress={onLongPress}
            loadingMore={list.status === "loading" && list.items.length > 0}
            onEnd={list.cursor ? () => void state.load(true) : undefined}
          />
        </div>
      )}
      {selection ? (
        <div className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+124px)] z-40 flex justify-center px-4">
          <Button
            size="lg"
            disabled={picked.length === 0}
            className="h-11 w-full max-w-sm rounded-full text-[15px] shadow-lg"
            onClick={() => {
              void request(picked);
              setSelection(null);
            }}
          >
            {t("phone.requestSelected", { count: picked.length })}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
