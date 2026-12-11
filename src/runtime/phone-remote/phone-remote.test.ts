import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockBackend } from "@/lib/backend/mock-backend";
import { onlinePreviewQueueId } from "@/playback";
import { useCatalogStore } from "@/stores/catalog-store";
import { useCdgStore } from "@/stores/cdg-store";
import { useLibraryStore } from "@/stores/library-store";
import { useLyricsStore } from "@/stores/lyrics-store";
import { usePlayerStore } from "@/stores/player-store";
import { useQueueStore } from "@/stores/queue-store";
import { useSettingsStore } from "@/stores/settings-store";
import type {
  LyricLine,
  PlaybackStateSnapshot,
  SeparationStatusSnapshot,
  Song,
} from "@/types/ipc";
import { usePhoneRemoteStore } from "./phone-remote-store";
import { createRemoteActions, isArgumentError } from "./remote-actions";
import { buildRemoteState, REMOTE_STATE_VERSION } from "./remote-state";
import {
  dismissRequest,
  queueLibrarySong,
  requestOnlineSong,
  watchSongRequests,
} from "./song-requests";

function resetStores() {
  useSettingsStore.setState({ coverArtBackdrop: true });
  useCdgStore.getState().clear();
  useQueueStore.setState({ queue: [], playHistory: [] });
  usePhoneRemoteStore.setState({
    requests: [],
    known: {},
    separateAfterDownload: false,
    microphone: null,
  });
  useCatalogStore.setState({ importRun: null, trackStates: {} });
  useLibraryStore.setState({ songs: [], separationStatuses: {} });
  usePlayerStore.setState({
    snapshot: null,
    positionMs: 0,
    playingSinceMs: null,
  });
  useLyricsStore.setState({
    songId: null,
    lines: [],
    offsetMs: 0,
    showRomanized: false,
    isRomanizing: false,
    romanizedLines: [],
  });
}

function playingSnapshot(songId: string): PlaybackStateSnapshot {
  return {
    song_id: songId,
    transport_generation: 1,
    state: "playing",
    is_playing: true,
    position_ms: 0,
    duration_ms: 10_000,
    buffered_ms: 10_000,
    volume: 1,
    stem_volumes: { vocals: 1, drums: 1, bass: 1, other: 1 },
    has_stems: false,
    stem_mode: null,
    preview_stems: [],
    pitch_semitones: 0,
    tempo_rate: 1,
  };
}

function lyricLine(
  text: string,
  time_ms: number,
  words: LyricLine["words"] = null,
): LyricLine {
  return {
    time_ms,
    text,
    words,
    bg_words: null,
    section: null,
    roman: null,
  };
}

function librarySong(hash: string, extra: Partial<Song> = {}): Song {
  return {
    hash,
    file_path: "a.mp3",
    audio_source_kind: "original",
    cdg_path: null,
    media_g_container: null,
    instrumental: false,
    language: null,
    title: hash,
    artist: "A",
    album: null,
    duration_ms: 1000,
    cover_art: null,
    has_cover_art: false,
    artwork_thumb_path: null,
    imported_at: 0,
    original_ext: "mp3",
    ...extra,
  };
}

function sepStatus(
  songId: string,
  state: SeparationStatusSnapshot["state"],
  percent = 0,
): SeparationStatusSnapshot {
  return {
    song_id: songId,
    state,
    percent,
    cache_hit: false,
    vocals_path: null,
    accomp_path: null,
    drums_path: null,
    bass_path: null,
    other_path: null,
    model_variant: null,
    error: null,
  };
}

function requestStatuses() {
  return usePhoneRemoteStore.getState().requests.map((item) => ({
    key: item.key,
    status: item.status,
    percent: item.percent,
  }));
}

describe("phone remote actions", () => {
  beforeEach(resetStores);

  it("only exposes the allow-listed actions", () => {
    const actions = Object.keys(createRemoteActions(createMockBackend()));
    expect(actions).toContain("player.toggle");
    expect(actions).toContain("request.add");
    expect(actions).not.toContain("library.delete");
  });

  it("rejects bad arguments", async () => {
    const actions = createRemoteActions(createMockBackend());
    const error = await Promise.resolve()
      .then(() => actions["player.seek"]({ ms: "soon" }))
      .catch((caught: unknown) => caught);
    expect(isArgumentError(error)).toBe(true);
  });

  it("moves, promotes and removes queue entries", async () => {
    const actions = createRemoteActions(createMockBackend());
    useQueueStore.setState({ queue: ["a", "b", "c"] });
    await actions["queue.move"]({ id: "a", delta: 1 });
    expect(useQueueStore.getState().queue).toEqual(["b", "a", "c"]);
    await actions["queue.next"]({ id: "c" });
    expect(useQueueStore.getState().queue).toEqual(["c", "b", "a"]);
    await actions["queue.remove"]({ id: "b" });
    expect(useQueueStore.getState().queue).toEqual(["c", "a"]);
  });

  it("queues a library song at once", async () => {
    const actions = createRemoteActions(createMockBackend());
    await actions["request.add"]({ librarySongId: "song-1" });
    expect(useQueueStore.getState().queue).toEqual(["song-1"]);
  });

  it("queues several songs and bounds the batch", async () => {
    const actions = createRemoteActions(createMockBackend());
    await actions["request.addMany"]({
      items: [{ librarySongId: "a" }, { librarySongId: "b" }],
    });
    expect(useQueueStore.getState().queue).toEqual(["a", "b"]);
    for (const items of [[], "a", Array(201).fill({ librarySongId: "x" })]) {
      const error = await actions["request.addMany"]({ items }).catch(
        (caught: unknown) => caught,
      );
      expect(isArgumentError(error)).toBe(true);
    }
  });

  it("refuses to browse a source that is not ready", async () => {
    useCatalogStore.setState({ sources: [] });
    const actions = createRemoteActions(createMockBackend());
    const error = await actions["catalog.liked"]({ sourceId: "nope" }).catch(
      (caught: unknown) => caught,
    );
    expect(isArgumentError(error)).toBe(true);
    await expect(actions["catalog.sources"]({})).resolves.toEqual([]);
  });

  it("lists library songs for the phone", async () => {
    useLibraryStore.setState({
      songs: [{ hash: "h1", title: "One", artist: "A" }],
      separationStatuses: { h1: { state: "completed" } },
    } as never);
    const actions = createRemoteActions(createMockBackend());
    await expect(actions["library.search"]({})).resolves.toEqual([
      { id: "h1", title: "One", artist: "A", separated: true, cover: null },
    ]);
  });
});

describe("phone song requests", () => {
  beforeEach(resetStores);

  it("imports one request at a time and queues it when imported", () => {
    const importTracks = vi.fn(async () => undefined);
    useCatalogStore.setState({ importTracks });
    const backend = createMockBackend();
    const stop = watchSongRequests(backend);

    requestOnlineSong({
      sourceId: "src",
      remoteId: "1",
      title: "One",
      artist: "A",
    });
    requestOnlineSong({
      sourceId: "src",
      remoteId: "2",
      title: "Two",
      artist: "B",
    });
    expect(importTracks).toHaveBeenCalledTimes(1);
    expect(importTracks).toHaveBeenCalledWith(["1"], null, "One", "src");

    const first = onlinePreviewQueueId("src", "1");
    useCatalogStore.setState({
      trackStates: { [first]: { kind: "imported", song_id: "hash-1" } },
    });
    expect(useQueueStore.getState().queue).toEqual(["hash-1"]);
    expect(importTracks).toHaveBeenCalledTimes(2);
    expect(importTracks).toHaveBeenLastCalledWith(["2"], null, "Two", "src");
    expect(
      usePhoneRemoteStore.getState().requests.map((r) => r.remoteId),
    ).toEqual(["2"]);
    stop();
  });

  it("holds a library song until separation finishes when the setting is on", async () => {
    const separate = vi.fn(async (id: string) => sepStatus(id, "running"));
    const backend = createMockBackend({
      overrides: { separation: { separate } },
    });
    const stop = watchSongRequests(backend);
    usePhoneRemoteStore.setState({ separateAfterDownload: true });
    useLibraryStore.setState({ songs: [librarySong("song-1")] });

    queueLibrarySong(backend, "song-1");
    expect(useQueueStore.getState().queue).toEqual([]);
    expect(requestStatuses()).toEqual([
      { key: "song-1", status: "separating", percent: null },
    ]);
    expect(separate).toHaveBeenCalledTimes(1);

    useLibraryStore
      .getState()
      .updateSeparationStatus(sepStatus("song-1", "running", 40));
    expect(requestStatuses()[0]).toMatchObject({
      status: "separating",
      percent: 40,
    });

    useLibraryStore
      .getState()
      .updateSeparationStatus(sepStatus("song-1", "completed", 100));
    expect(useQueueStore.getState().queue).toEqual(["song-1"]);
    expect(usePhoneRemoteStore.getState().requests).toEqual([]);
    stop();
  });

  it("still queues when separation fails or is cancelled", async () => {
    const separate = vi.fn(async (id: string) => sepStatus(id, "running"));
    const backend = createMockBackend({
      overrides: { separation: { separate } },
    });
    const stop = watchSongRequests(backend);
    usePhoneRemoteStore.setState({ separateAfterDownload: true });

    queueLibrarySong(backend, "fail-me");
    useLibraryStore
      .getState()
      .updateSeparationStatus(sepStatus("fail-me", "failed"));
    expect(useQueueStore.getState().queue).toEqual(["fail-me"]);

    useQueueStore.setState({ queue: [] });
    queueLibrarySong(backend, "cancel-me");
    useLibraryStore
      .getState()
      .updateSeparationStatus(sepStatus("cancel-me", "idle"));
    expect(useQueueStore.getState().queue).toEqual(["cancel-me"]);
    stop();

    useQueueStore.setState({ queue: [] });
    const rejecting = vi.fn(async () => {
      throw new Error("refused");
    });
    const rejectingBackend = createMockBackend({
      overrides: { separation: { separate: rejecting } },
    });
    const stopReject = watchSongRequests(rejectingBackend);
    usePhoneRemoteStore.setState({ separateAfterDownload: true });
    queueLibrarySong(rejectingBackend, "reject-me");
    await vi.waitFor(() =>
      expect(useQueueStore.getState().queue).toEqual(["reject-me"]),
    );
    stopReject();
  });

  it("starts only one phone-triggered separation at a time", () => {
    const separate = vi.fn(async (id: string) => sepStatus(id, "running"));
    const backend = createMockBackend({
      overrides: { separation: { separate } },
    });
    const stop = watchSongRequests(backend);
    usePhoneRemoteStore.setState({ separateAfterDownload: true });

    queueLibrarySong(backend, "a");
    queueLibrarySong(backend, "b");
    expect(separate).toHaveBeenCalledTimes(1);
    expect(separate).toHaveBeenCalledWith("a");
    expect(requestStatuses()).toEqual([
      { key: "a", status: "separating", percent: null },
      { key: "b", status: "waitingSeparation", percent: null },
    ]);

    useLibraryStore
      .getState()
      .updateSeparationStatus(sepStatus("a", "completed"));
    expect(useQueueStore.getState().queue).toEqual(["a"]);
    expect(separate).toHaveBeenCalledTimes(2);
    expect(separate).toHaveBeenLastCalledWith("b");
    expect(requestStatuses()).toEqual([
      { key: "b", status: "separating", percent: null },
    ]);
    stop();
  });

  it("releases waiting songs when the setting is turned off", () => {
    const separate = vi.fn(async (id: string) => sepStatus(id, "running"));
    const backend = createMockBackend({
      overrides: { separation: { separate } },
    });
    const stop = watchSongRequests(backend);
    usePhoneRemoteStore.setState({ separateAfterDownload: true });

    queueLibrarySong(backend, "a");
    queueLibrarySong(backend, "b");
    usePhoneRemoteStore.setState({ separateAfterDownload: false });

    expect(useQueueStore.getState().queue).toEqual(["b"]);
    expect(separate).toHaveBeenCalledTimes(1);
    stop();
  });

  it("does not take an earlier failure as the end of a retry", () => {
    const separate = vi.fn(async (id: string) => sepStatus(id, "running"));
    const backend = createMockBackend({
      overrides: { separation: { separate } },
    });
    const stop = watchSongRequests(backend);
    usePhoneRemoteStore.setState({ separateAfterDownload: true });
    useLibraryStore.setState({
      separationStatuses: { a: sepStatus("a", "failed") },
    });

    queueLibrarySong(backend, "a");
    useLibraryStore
      .getState()
      .updateSeparationStatus(sepStatus("other", "running", 10));

    expect(useQueueStore.getState().queue).toEqual([]);
    stop();
  });

  it("follows a desktop separation instead of starting another", () => {
    const separate = vi.fn(async (id: string) => sepStatus(id, "running"));
    const backend = createMockBackend({
      overrides: { separation: { separate } },
    });
    const stop = watchSongRequests(backend);
    usePhoneRemoteStore.setState({ separateAfterDownload: true });
    useLibraryStore.setState({
      separationStatuses: { "song-1": sepStatus("song-1", "running", 25) },
    });
    queueLibrarySong(backend, "song-1");
    expect(separate).not.toHaveBeenCalled();
    expect(requestStatuses()).toEqual([
      { key: "song-1", status: "separating", percent: 25 },
    ]);
    stop();
  });

  it("does not queue a dismissed request", () => {
    const separate = vi.fn(async (id: string) => sepStatus(id, "running"));
    const backend = createMockBackend({
      overrides: { separation: { separate } },
    });
    const stop = watchSongRequests(backend);
    usePhoneRemoteStore.setState({ separateAfterDownload: true });

    queueLibrarySong(backend, "keep");
    queueLibrarySong(backend, "drop");
    dismissRequest("keep");
    expect(useQueueStore.getState().queue).toEqual([]);
    expect(requestStatuses().map((item) => item.key)).toEqual(["drop"]);

    useLibraryStore
      .getState()
      .updateSeparationStatus(sepStatus("keep", "completed"));
    expect(useQueueStore.getState().queue).toEqual([]);
    expect(separate).toHaveBeenCalledWith("drop");
    stop();
  });

  it("queues as soon as an online import finishes when the setting is off", () => {
    const separate = vi.fn(async (id: string) => sepStatus(id, "running"));
    const importTracks = vi.fn(async () => undefined);
    useCatalogStore.setState({ importTracks });
    const backend = createMockBackend({
      overrides: { separation: { separate } },
    });
    const stop = watchSongRequests(backend);

    requestOnlineSong({
      sourceId: "src",
      remoteId: "1",
      title: "One",
      artist: "A",
    });
    const first = onlinePreviewQueueId("src", "1");
    useCatalogStore.setState({
      trackStates: { [first]: { kind: "imported", song_id: "hash-1" } },
    });
    expect(useQueueStore.getState().queue).toEqual(["hash-1"]);
    expect(separate).not.toHaveBeenCalled();
    stop();
  });

  it("waits for separation after an online import when the setting is on", () => {
    const separate = vi.fn(async (id: string) => sepStatus(id, "running"));
    const importTracks = vi.fn(async () => undefined);
    useCatalogStore.setState({ importTracks });
    const backend = createMockBackend({
      overrides: { separation: { separate } },
    });
    const stop = watchSongRequests(backend);
    usePhoneRemoteStore.setState({ separateAfterDownload: true });

    requestOnlineSong({
      sourceId: "src",
      remoteId: "1",
      title: "One",
      artist: "A",
    });
    requestOnlineSong({
      sourceId: "src",
      remoteId: "2",
      title: "Two",
      artist: "B",
    });
    const first = onlinePreviewQueueId("src", "1");
    useCatalogStore.setState({
      trackStates: { [first]: { kind: "imported", song_id: "hash-1" } },
    });
    expect(useQueueStore.getState().queue).toEqual([]);
    expect(separate).toHaveBeenCalledTimes(1);
    expect(separate).toHaveBeenCalledWith("hash-1");
    expect(importTracks).toHaveBeenCalledTimes(2);
    expect(requestStatuses().map((item) => item.status)).toEqual([
      "separating",
      "downloading",
    ]);

    useLibraryStore
      .getState()
      .updateSeparationStatus(sepStatus("hash-1", "completed"));
    expect(useQueueStore.getState().queue).toEqual(["hash-1"]);
    stop();
  });

  it("queues songs that cannot be separated and ignores a second request", async () => {
    const separate = vi.fn(async (id: string) => sepStatus(id, "running"));
    const backend = createMockBackend({
      overrides: { separation: { separate } },
    });
    const actions = createRemoteActions(backend);
    const stop = watchSongRequests(backend);
    usePhoneRemoteStore.setState({ separateAfterDownload: true });
    useLibraryStore.setState({
      songs: [librarySong("cdg", { media_g_container: "zip" })],
    });

    await actions["request.add"]({ librarySongId: "cdg" });
    await actions["request.add"]({ librarySongId: "cdg" });
    expect(useQueueStore.getState().queue).toEqual(["cdg"]);
    expect(separate).not.toHaveBeenCalled();
    expect(usePhoneRemoteStore.getState().requests).toEqual([]);

    queueLibrarySong(backend, "plain");
    queueLibrarySong(backend, "plain");
    expect(requestStatuses()).toEqual([
      { key: "plain", status: "separating", percent: null },
    ]);
    expect(separate).toHaveBeenCalledTimes(1);
    stop();
  });

  it("sets now.backdrop false when cover art backdrop is disabled", () => {
    usePlayerStore.setState({ snapshot: playingSnapshot("song-1") });
    useSettingsStore.setState({ coverArtBackdrop: false });
    expect(buildRemoteState().now?.backdrop).toBe(false);
  });

  it("publishes titles of requested songs in the state", () => {
    usePhoneRemoteStore.getState().remember("hash-9", {
      title: "Nine",
      artist: "Singer",
    });
    useQueueStore.setState({ queue: ["hash-9"] });
    const state = buildRemoteState();
    expect(state.version).toBe(REMOTE_STATE_VERSION);
    expect(state.queue[0]).toMatchObject({ title: "Nine", artist: "Singer" });
  });

  it("carries cover keys on request snapshots", () => {
    useLibraryStore.setState({
      songs: [librarySong("lib-1", { has_cover_art: true })],
    });
    usePhoneRemoteStore.setState({ separateAfterDownload: true });
    queueLibrarySong(createMockBackend(), "lib-1");
    requestOnlineSong({
      sourceId: "src",
      remoteId: "9",
      title: "Nine",
      artist: "Singer",
      cover: "art-9",
    });
    const state = buildRemoteState();
    expect(state.version).toBe(REMOTE_STATE_VERSION);
    expect(state.requests).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: "lib-1",
          cover: "library-lib-1",
        }),
        expect.objectContaining({
          title: "Nine",
          cover: "art-9",
        }),
      ]),
    );
  });
});

describe("phone remote lyrics snapshot", () => {
  beforeEach(resetStores);

  it("carries word timings and omits them when a line has none", () => {
    usePlayerStore.setState({ snapshot: playingSnapshot("song-1") });
    useLyricsStore.setState({
      songId: "song-1",
      offsetMs: 80,
      showRomanized: false,
      isRomanizing: false,
      romanizedLines: [],
      lines: [
        lyricLine("Hello world", 0, [
          { time_ms: 0, end_ms: 400, text: "Hello" },
          { time_ms: 400, end_ms: 800, text: "world" },
        ]),
        lyricLine("plain", 1000),
        lyricLine("empty words", 2000, []),
      ],
    });
    const state = buildRemoteState();
    expect(state.lyrics?.lines[0]).toEqual([
      0,
      "Hello world",
      [
        [0, 400, "Hello"],
        [400, 800, "world"],
      ],
    ]);
    expect(state.lyrics?.lines[1]).toEqual([1000, "plain"]);
    expect(state.lyrics?.lines[2]).toEqual([2000, "empty words"]);
  });
});
