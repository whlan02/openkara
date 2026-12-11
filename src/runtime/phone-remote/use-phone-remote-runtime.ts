import { useEffect } from "react";
import { useEventSubscriptions } from "@/hooks/use-event-subscription";
import { useBackend } from "@/lib/backend";
import i18next from "@/lib/i18n";
import { message } from "@/stores/catalog/types";
import { useCatalogStore } from "@/stores/catalog-store";
import { useCdgStore } from "@/stores/cdg-store";
import { useLibraryStore } from "@/stores/library-store";
import { useLyricsStore } from "@/stores/lyrics-store";
import { usePlayerStore } from "@/stores/player-store";
import { useSettingsStore } from "@/stores/settings-store";
import { useQueueStore } from "@/stores/queue-store";
import { eventSubscription } from "@/runtime/event-source";
import type { PhoneRemoteCommandEvent } from "@/types/ipc";
import { usePhoneRemoteStore } from "./phone-remote-store";
import { createRemoteActions } from "./remote-actions";
import { buildRemoteState } from "./remote-state";
import { watchSongRequests } from "./song-requests";

const PUBLISH_DELAY_MS = 120;
/** Phones move the clock themselves; this corrects their drift. */
const HEARTBEAT_MS = 5_000;
const MIC_REFRESH_MS = 5_000;

function argsObject(args: unknown): Record<string, unknown> {
  return typeof args === "object" && args !== null && !Array.isArray(args)
    ? (args as Record<string, unknown>)
    : {};
}

/**
 * Desktop side of Phone Remote (ADR 0054): runs allow-listed phone commands
 * and publishes the state the phones show.
 */
export function usePhoneRemoteRuntime(enabled: boolean) {
  const backend = useBackend();
  const remoteOn = usePhoneRemoteStore((state) => state.enabled);
  const active = enabled && remoteOn;

  useEventSubscriptions(
    [
      eventSubscription(
        "phone-remote-command",
        (event: PhoneRemoteCommandEvent) => {
          const action = createRemoteActions(backend)[event.action];
          const reply = (ok: boolean, result: unknown) =>
            void backend.phoneRemote
              .reply(event.client, event.id, ok, result ?? null)
              .catch(() => undefined);
          if (!action) {
            reply(false, "unknown action");
            return;
          }
          Promise.resolve()
            .then(() => action(argsObject(event.args)))
            .then(
              (result) => reply(true, result),
              (error: unknown) => reply(false, message(error)),
            );
        },
      ),
    ],
    active,
    undefined,
    [backend],
  );

  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const publish = () => {
      timer = null;
      void backend.phoneRemote
        .publishState(buildRemoteState())
        .catch(() => undefined);
    };
    const schedule = () => {
      if (timer === null) timer = setTimeout(publish, PUBLISH_DELAY_MS);
    };
    const refreshMic = () =>
      void backend.microphone
        .getState()
        .then((state) => usePhoneRemoteStore.getState().setMicrophone(state))
        .catch(() => undefined);
    const unsubscribers = [
      usePlayerStore.subscribe((state, previous) => {
        if (
          state.snapshot !== previous.snapshot ||
          state.seekRevision !== previous.seekRevision
        )
          schedule();
      }),
      useQueueStore.subscribe((state, previous) => {
        if (state.queue !== previous.queue) schedule();
      }),
      useLyricsStore.subscribe((state, previous) => {
        if (
          state.lines !== previous.lines ||
          state.offsetMs !== previous.offsetMs ||
          state.showRomanized !== previous.showRomanized ||
          state.isRomanizing !== previous.isRomanizing ||
          state.romanizedLines !== previous.romanizedLines
        )
          schedule();
      }),
      useSettingsStore.subscribe((state, previous) => {
        if (
          state.lyricsFontStep !== previous.lyricsFontStep ||
          state.coverArtBackdrop !== previous.coverArtBackdrop
        )
          schedule();
      }),
      useCdgStore.subscribe((state, previous) => {
        if (state.hasCdg !== previous.hasCdg) schedule();
      }),
      useLibraryStore.subscribe((state, previous) => {
        if (
          state.songs !== previous.songs ||
          state.separationStatuses !== previous.separationStatuses
        )
          schedule();
      }),
      useCatalogStore.subscribe((state, previous) => {
        if (state.previewItems !== previous.previewItems) schedule();
      }),
      usePhoneRemoteStore.subscribe(schedule),
      watchSongRequests(backend),
    ];
    i18next.on("languageChanged", schedule);
    const heartbeat = setInterval(() => {
      if (usePlayerStore.getState().snapshot?.is_playing) schedule();
    }, HEARTBEAT_MS);
    const micTimer = setInterval(refreshMic, MIC_REFRESH_MS);
    refreshMic();
    schedule();
    return () => {
      unsubscribers.forEach((unsubscribe) => unsubscribe());
      i18next.off("languageChanged", schedule);
      clearInterval(heartbeat);
      clearInterval(micTimer);
      if (timer !== null) clearTimeout(timer);
    };
  }, [active, backend]);
}
