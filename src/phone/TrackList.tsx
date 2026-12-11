import { memo, useEffect, useRef } from "react";
import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import { StreamingCover } from "@/components/Catalog/StreamingCover";
import type { PhoneTrack } from "@/types/phone-remote";
import { formatTime } from "./format";
import { canRequest, type RowStatus, useRowStatus } from "./row-status";
import { useLongPress } from "./use-long-press";

function RowAction({
  track,
  status,
  onTap,
}: {
  track: PhoneTrack;
  status: RowStatus;
  onTap: (track: PhoneTrack) => void;
}) {
  const { t } = useTranslation();
  const { request } = status;
  const pill =
    "inline-flex h-8 min-w-14 shrink-0 items-center justify-center rounded-full px-2.5 text-[13px] font-semibold";
  if (status.queued) {
    return (
      <span
        className={`${pill} phone-row-status-in border border-[var(--color-border)] text-[var(--color-text-dim)]`}
      >
        {t("phone.rowQueued")}
      </span>
    );
  }
  if (
    request?.status === "waiting" ||
    request?.status === "waitingSeparation"
  ) {
    return (
      <span
        className={`${pill} phone-row-status-in border border-[var(--color-border)] text-[var(--color-text-dim)]`}
      >
        {t("phone.rowPending")}
      </span>
    );
  }
  if (request?.status === "downloading" || request?.status === "separating") {
    return (
      <span
        className={`${pill} border border-[var(--color-accent)] text-[var(--color-accent)]`}
      >
        {request.percent === null
          ? t("phone.rowPending")
          : t("phone.rowPercent", { percent: request.percent })}
      </span>
    );
  }
  if (request?.status === "failed") {
    return (
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onTap(track);
        }}
        className={`${pill} border border-[var(--color-destructive)] text-[var(--color-destructive)]`}
      >
        {t("catalog.streaming.statusFailed")}
      </button>
    );
  }
  if (!track.available) return null;
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onTap(track);
      }}
      className={`${pill} border border-[var(--color-accent)] bg-[var(--color-accent)] text-white`}
    >
      {t("phone.request")}
    </button>
  );
}

interface RowProps {
  track: PhoneTrack;
  status: RowStatus;
  selecting: boolean;
  checked: boolean;
  onTap: (track: PhoneTrack) => void;
  onLongPress: (track: PhoneTrack) => void;
}

const TrackRow = memo(function TrackRow({
  track,
  status,
  selecting,
  checked,
  onTap,
  onLongPress,
}: RowProps) {
  const { t } = useTranslation();
  const press = useLongPress(() => onLongPress(track));
  const selectable = canRequest(track, status);
  const dim = !track.available && !status.queued;
  return (
    <div
      className={`flex h-14 w-full select-none items-center gap-3 rounded-[10px] px-2 [-webkit-touch-callout:none] ${
        checked ? "bg-[var(--color-ghost-hover)]" : ""
      }`}
    >
      {selecting ? (
        <button
          type="button"
          role="checkbox"
          aria-checked={checked}
          aria-disabled={!selectable ? true : undefined}
          aria-label={track.title}
          {...press.handlers}
          onClick={() => {
            if (press.fired.current) return;
            onTap(track);
          }}
          className={`flex size-5 shrink-0 items-center justify-center rounded-full border ${
            checked
              ? "border-transparent bg-[var(--color-accent)] text-white"
              : "border-[var(--color-border-light)]"
          } ${selectable ? "" : "opacity-30"}`}
        >
          {checked ? <Check size={13} strokeWidth={3} /> : null}
        </button>
      ) : null}
      <button
        type="button"
        {...press.handlers}
        onClick={() => {
          if (press.fired.current) return;
          onTap(track);
        }}
        className={`flex min-w-0 flex-1 items-center gap-3 text-left active:bg-[var(--color-ghost-hover)] ${dim ? "opacity-30" : ""}`}
      >
        <StreamingCover
          url={track.cover}
          size={80}
          muted={dim}
          className="size-11 rounded-md"
        />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-semibold text-[var(--color-text)]">
            {track.title}
          </div>
          <div className="truncate text-[12px] text-[var(--color-text-dim)]">
            {[track.artist || t("common.unknownArtist"), track.album]
              .filter(Boolean)
              .join(" · ")}
          </div>
        </div>
        {track.durationMs ? (
          <span className="shrink-0 text-[12px] tabular-nums text-[var(--color-text-dim)]">
            {formatTime(track.durationMs)}
          </span>
        ) : null}
      </button>
      {selecting ? null : (
        <RowAction track={track} status={status} onTap={onTap} />
      )}
    </div>
  );
});

export function TrackList({
  tracks,
  selection,
  onTap,
  onLongPress,
  loadingMore,
  onEnd,
}: {
  tracks: PhoneTrack[];
  /** Keys of checked rows while selecting, otherwise null. */
  selection: ReadonlySet<string> | null;
  onTap: (track: PhoneTrack) => void;
  onLongPress: (track: PhoneTrack) => void;
  loadingMore: boolean;
  /** Called when the end of the list scrolls into view. */
  onEnd?: () => void;
}) {
  const { t } = useTranslation();
  const statusOf = useRowStatus();
  const end = useRef<HTMLDivElement>(null);
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;
  useEffect(() => {
    const node = end.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onEndRef.current?.();
      },
      { rootMargin: "400px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <div role="list" aria-label={t("catalog.streaming.trackListLabel")}>
      {tracks.map((track) => (
        <div role="listitem" key={track.key}>
          <TrackRow
            track={track}
            status={statusOf(track)}
            selecting={!!selection}
            checked={!!selection?.has(track.key)}
            onTap={onTap}
            onLongPress={onLongPress}
          />
        </div>
      ))}
      <div ref={end} className="h-px" />
      {loadingMore ? (
        <p
          role="status"
          className="py-4 text-center text-[13px] text-[var(--color-text-dim)]"
        >
          {t("catalog.streaming.loadingMore")}
        </p>
      ) : null}
    </div>
  );
}
