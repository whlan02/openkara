import { useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ChevronRight,
  ChevronsUp,
  EllipsisVertical,
  Play,
  SplitSquareHorizontal,
  Trash2,
  X,
} from "lucide-react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { StreamingCover } from "@/components/Catalog/StreamingCover";
import type { PhoneQueueSong, PhoneRequest } from "@/types/phone-remote";
import { send, useConnection } from "./connection";
import { ActionSheet, PageHeader, type SheetAction } from "./parts";

function requestLabel(request: PhoneRequest, t: TFunction) {
  if (request.status === "failed") return t("catalog.streaming.statusFailed");
  if (request.status === "waiting") return t("phone.statusWaitingDownload");
  if (request.status === "waitingSeparation") {
    return t("phone.statusWaitingSeparation");
  }
  if (request.status === "separating") {
    return request.percent === null
      ? t("phone.statusSeparatingUnknown")
      : t("phone.statusSeparating", { percent: request.percent });
  }
  return request.percent === null
    ? t("catalog.streaming.statusDownloadingUnknown")
    : t("catalog.streaming.statusDownloading", { percent: request.percent });
}

function barWidth(percent: number | null, idle: boolean) {
  if (percent === null) return idle ? "0%" : "30%";
  return `${percent}%`;
}

function ProgressSegment({
  label,
  percent,
  idle,
}: {
  label: string;
  percent: number | null;
  idle: boolean;
}) {
  return (
    <span
      role="progressbar"
      aria-label={label}
      aria-valuenow={percent === null ? undefined : percent}
      className="block h-[3px] min-w-0 flex-1 overflow-hidden rounded-sm bg-[var(--color-border)]"
    >
      <span
        className="block h-full rounded-sm bg-[var(--color-accent)]"
        style={{ width: barWidth(percent, idle) }}
      />
    </span>
  );
}

function RequestRow({ request }: { request: PhoneRequest }) {
  const { t } = useTranslation();
  const separate = useConnection((s) => !!s.state?.separateAfterDownload);
  const label = requestLabel(request, t);
  const download =
    request.status === "downloading"
      ? { percent: request.percent, idle: false }
      : request.status === "waitingSeparation" ||
          request.status === "separating"
        ? { percent: 100, idle: false }
        : { percent: 0, idle: true };
  const split =
    request.status === "separating"
      ? { percent: request.percent, idle: false }
      : { percent: 0, idle: true };
  return (
    <li className="flex min-h-14 items-center gap-3 px-2 py-1.5">
      <span className="flex size-5 shrink-0 items-center justify-center">
        {request.status === "failed" ? (
          <AlertCircle size={20} className="text-[var(--color-destructive)]" />
        ) : null}
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[15px] font-semibold">
          {request.title}
        </div>
        <div
          className={`truncate text-[12px] ${
            request.status === "failed"
              ? "text-[var(--color-destructive)]"
              : "text-[var(--color-text-dim)]"
          }`}
        >
          {label}
        </div>
        {request.status !== "failed" ? (
          <span className="mt-1.5 flex gap-0.5">
            <ProgressSegment
              label={label}
              percent={download.percent}
              idle={download.idle}
            />
            {separate ? (
              <ProgressSegment
                label={label}
                percent={split.percent}
                idle={split.idle}
              />
            ) : null}
          </span>
        ) : null}
      </div>
      <button
        type="button"
        aria-label={t("phone.dismiss", { title: request.title })}
        onClick={() => send("request.dismiss", { key: request.key })}
        className="inline-flex size-10 shrink-0 items-center justify-center rounded-full text-[var(--color-text-dim)] active:bg-[var(--color-ghost-hover)]"
      >
        <X size={18} />
      </button>
    </li>
  );
}

function QueueRow({
  song,
  index,
  onMore,
}: {
  song: PhoneQueueSong;
  index: number;
  onMore: () => void;
}) {
  const { t } = useTranslation();
  return (
    <li className="flex h-14 items-center gap-3 pl-4 pr-1">
      <span className="w-5 shrink-0 text-center text-[13px] tabular-nums text-[var(--color-text-dim)]">
        {index + 1}
      </span>
      <button
        type="button"
        onClick={onMore}
        className="min-w-0 flex-1 text-left"
      >
        <div className="truncate text-[15px] font-semibold">{song.title}</div>
        <div className="flex items-center gap-1.5 truncate text-[12px] text-[var(--color-text-dim)]">
          {song.separated ? (
            <span className="shrink-0 rounded border border-[var(--color-border-light)] px-1 text-[10px] leading-4">
              {t("phone.karaokeReady")}
            </span>
          ) : null}
          <span className="truncate">
            {song.artist || t("common.unknownArtist")}
          </span>
        </div>
      </button>
      {index > 0 ? (
        <button
          type="button"
          onClick={() => send("queue.next", { id: song.id })}
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-[var(--color-border)] px-2.5 text-[12px]"
        >
          <ChevronsUp size={14} />
          {t("phone.pinToTop")}
        </button>
      ) : null}
      <button
        type="button"
        aria-label={t("phone.songActions", { title: song.title })}
        onClick={onMore}
        className="inline-flex size-10 shrink-0 items-center justify-center rounded-full text-[var(--color-text-dim)] active:bg-[var(--color-ghost-hover)]"
      >
        <EllipsisVertical size={18} />
      </button>
    </li>
  );
}

function songActions(
  song: PhoneQueueSong,
  index: number,
  length: number,
  t: TFunction,
): SheetAction[] {
  const actions: SheetAction[] = [
    {
      label: t("phone.playNow"),
      icon: <Play />,
      onSelect: () => send("queue.play", { id: song.id }),
    },
  ];
  if (index > 0) {
    actions.push(
      {
        label: t("phone.playNext"),
        icon: <ChevronsUp />,
        onSelect: () => send("queue.next", { id: song.id }),
      },
      {
        label: t("queue.moveUp"),
        icon: <ArrowUp />,
        onSelect: () => send("queue.move", { id: song.id, delta: -1 }),
      },
    );
  }
  if (index < length - 1) {
    actions.push({
      label: t("queue.moveDown"),
      icon: <ArrowDown />,
      onSelect: () => send("queue.move", { id: song.id, delta: 1 }),
    });
  }
  if (!song.separated) {
    actions.push({
      label: t("phone.separate"),
      icon: <SplitSquareHorizontal />,
      onSelect: () => send("song.separate", { id: song.id }),
    });
  }
  actions.push({
    label: t("phone.remove"),
    icon: <Trash2 />,
    destructive: true,
    onSelect: () => send("queue.remove", { id: song.id }),
  });
  return actions;
}

// Stable fallbacks: a new array per read would re-render without end.
const NO_SONGS: PhoneQueueSong[] = [];
const NO_REQUESTS: PhoneRequest[] = [];

export function QueueTab({ onOpenNow }: { onOpenNow: () => void }) {
  const { t } = useTranslation();
  const queue = useConnection((s) => s.state?.queue ?? NO_SONGS);
  const requests = useConnection((s) => s.state?.requests ?? NO_REQUESTS);
  const now = useConnection((s) => s.state?.now ?? null);
  const [open, setOpen] = useState<string | null>(null);
  const index = queue.findIndex((song) => song.id === open);
  const song = index >= 0 ? queue[index] : null;

  return (
    <div className="pb-6">
      <PageHeader title={t("phone.tab.queue")} />
      {now ? (
        <button
          type="button"
          onClick={onOpenNow}
          className="mx-3 mb-3 flex w-[calc(100%-1.5rem)] items-center gap-3 rounded-2xl bg-[var(--color-surface-muted)] p-3 text-left"
        >
          <StreamingCover
            url={`library-${now.songId}`}
            size={80}
            eager
            className="size-[52px] rounded-[10px]"
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[16px] font-semibold">
              {now.title}
            </span>
            <span className="block truncate text-[12px] text-[var(--color-text-dim)]">
              {now.artist || t("common.unknownArtist")}
            </span>
          </span>
          <span className="shrink-0 text-[12px] text-[var(--color-accent)]">
            {t("phone.singingNow")}
          </span>
          <ChevronRight
            size={16}
            className="shrink-0 text-[var(--color-text-dim)]"
          />
        </button>
      ) : null}
      {queue.length === 0 && requests.length === 0 ? (
        <p className="px-6 py-12 text-center text-[var(--color-text-dim)]">
          {t("queue.empty")}
        </p>
      ) : (
        <ul>
          {queue.map((item, position) => (
            <QueueRow
              key={item.id}
              song={item}
              index={position}
              onMore={() => setOpen(item.id)}
            />
          ))}
        </ul>
      )}
      {requests.length > 0 ? (
        <section className="mt-2">
          <h2 className="px-4 pb-1 text-[13px] font-medium text-[var(--color-text-dim)]">
            {t("phone.preparing")}
          </h2>
          <ul className="px-2">
            {requests.map((request) => (
              <RequestRow key={request.key} request={request} />
            ))}
          </ul>
        </section>
      ) : null}
      {song ? (
        <ActionSheet
          title={song.title}
          subtitle={song.artist}
          actions={songActions(song, index, queue.length, t)}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </div>
  );
}
