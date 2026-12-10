import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMockBackend } from "@/lib/backend/mock-backend";
import { onlinePreviewQueueId } from "@/playback";
import { useCatalogStore } from "@/stores/catalog-store";
import { useLibraryStore } from "@/stores/library-store";
import { useQueueStore } from "@/stores/queue-store";
import { usePhoneRemoteStore } from "./phone-remote-store";
import { createRemoteActions, isArgumentError } from "./remote-actions";
import { buildRemoteState, REMOTE_STATE_VERSION } from "./remote-state";
import { requestOnlineSong, watchSongRequests } from "./song-requests";

function resetStores() {
  useQueueStore.setState({ queue: [], playHistory: [] });
  usePhoneRemoteStore.setState({
    requests: [],
    known: {},
    separateAfterDownload: false,
    microphone: null,
  });
  useCatalogStore.setState({ importRun: null, trackStates: {} });
  useLibraryStore.setState({ separationStatuses: {} });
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
});
