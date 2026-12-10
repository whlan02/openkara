import { memo, useEffect, useRef } from "react";
import { AlertCircle, Check, Download, ListPlus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { StreamingCover } from "@/components/Catalog/StreamingCover";
import type { PhoneTrack } from "@/types/phone-remote";
import { formatTime } from "./format";
import { ProgressRing } from "./parts";
import { canRequest, type RowStatus, useRowStatus } from "./row-status";
import { useLongPress } from "./use-long-press";

function RowAction({
  track,
  status,
}: {
  track: PhoneTrack;
  status: RowStatus;
}) {
  const { t } = useTranslation();
  const icon =
    "inline-flex size-8 items-center justify-center rounded-full text-[var(--color-text-dim)]";
  const { request } = status;
  if (status.queued) {
    return (
      <span
        role="img"
        aria-label={t("phone.queued")}
        className={`${icon} text-[var(--color-success)]`}
      >
        <Check size={18} />
      </span>
    );
  }
  if (request?.status === "waiting") {
    return (
      <ProgressRing
        percent={null}
        dim
        label={t("catalog.streaming.statusQueued")}
      />
    );
  }
  if (request?.status === "downloading") {
    return (
      <ProgressRing
        percent={request.percent}
        label={
          request.percent === null
            ? t("catalog.streaming.statusDownloadingUnknown")
            : t("catalog.streaming.statusDownloading", {
                percent: request.percent,
              })
        }
      />
    );
  }
  if (request?.status === "failed") {
    return (
      <span
        role="img"
        aria-label={t("catalog.streaming.statusFailed")}
        className={`${icon} text-[var(--color-destructive)]`}
      >
        <AlertCircle size={18} />
      </span>
    );
  }
  if (!track.available) return null;
  return (
    <span aria-hidden="true" className={icon}>
      {track.librarySongId ? <ListPlus size={18} /> : <Download size={18} />}
    </span>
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
    <button
      type="button"
      role={selecting ? "checkbox" : undefined}
      aria-checked={selecting ? checked : undefined}
      aria-disabled={selecting && !selectable ? true : undefined}
      {...press.handlers}
      onClick={() => {
        if (press.fired.current) return;
        onTap(track);
      }}
      className={`flex h-14 w-full select-none items-center gap-3 rounded-[10px] px-2 text-left [-webkit-touch-callout:none] active:bg-[var(--color-ghost-hover)] ${
        checked ? "bg-[var(--color-ghost-hover)]" : ""
      }`}
    >
      {selecting ? (
        <span
          aria-hidden="true"
          className={`flex size-5 shrink-0 items-center justify-center rounded-full border ${
            checked
              ? "border-transparent bg-[var(--color-accent)] text-white"
              : "border-[var(--color-border-light)]"
          } ${selectable ? "" : "opacity-30"}`}
        >
          {checked ? <Check size={13} strokeWidth={3} /> : null}
        </span>
      ) : null}
      <div
        className={`flex min-w-0 flex-1 items-center gap-3 ${dim ? "opacity-30" : ""}`}
      >
        <StreamingCover
          url={track.cover}
          size={80}
          muted={dim}
          className="size-10 rounded-md"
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
      </div>
      <span className="flex w-8 shrink-0 justify-center">
        <RowAction track={track} status={status} />
      </span>
    </button>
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
