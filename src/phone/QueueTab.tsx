import { useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ChevronsUp,
  EllipsisVertical,
  Play,
  SplitSquareHorizontal,
  Trash2,
  X,
} from "lucide-react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Switch } from "@/components/ui/switch";
import type { PhoneQueueSong, PhoneRequest } from "@/types/phone-remote";
import { send, useConnection } from "./connection";
import {
  ActionSheet,
  PageHeader,
  ProgressRing,
  type SheetAction,
} from "./parts";

function RequestRow({ request }: { request: PhoneRequest }) {
  const { t } = useTranslation();
  const label =
    request.status === "failed"
      ? t("catalog.streaming.statusFailed")
      : request.status === "waiting"
        ? t("catalog.streaming.statusQueued")
        : request.percent === null
          ? t("catalog.streaming.statusDownloadingUnknown")
          : t("catalog.streaming.statusDownloading", {
              percent: request.percent,
            });
  return (
    <li className="flex h-14 items-center gap-3 px-2">
      <span className="flex size-10 shrink-0 items-center justify-center">
        {request.status === "failed" ? (
          <AlertCircle size={20} className="text-[var(--color-destructive)]" />
        ) : (
          <ProgressRing
            percent={request.status === "downloading" ? request.percent : null}
            dim={request.status === "waiting"}
            label={label}
          />
        )}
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
      </div>
      <button
        type="button"
        aria-label={t("phone.dismiss", { title: request.title })}
        onClick={() => send("request.dismiss", { key: request.key })}
        className="inline-flex size-9 items-center justify-center rounded-full text-[var(--color-text-dim)] active:bg-[var(--color-ghost-hover)]"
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
    <li className="flex h-14 items-center gap-3 pl-2">
      <span className="w-6 shrink-0 text-center text-[13px] tabular-nums text-[var(--color-text-dim)]">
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

export function QueueTab() {
  const { t } = useTranslation();
  const queue = useConnection((s) => s.state?.queue ?? NO_SONGS);
  const requests = useConnection((s) => s.state?.requests ?? NO_REQUESTS);
  const separate = useConnection((s) => !!s.state?.separateAfterDownload);
  const [open, setOpen] = useState<string | null>(null);
  const index = queue.findIndex((song) => song.id === open);
  const song = index >= 0 ? queue[index] : null;

  return (
    <div className="pb-6">
      <PageHeader title={t("queue.upNext")} />
      {requests.length > 0 ? (
        <section className="mb-2">
          <h2 className="px-4 pb-1 text-[13px] font-medium text-[var(--color-text-dim)]">
            {t("phone.downloading")}
          </h2>
          <ul className="px-2">
            {requests.map((request) => (
              <RequestRow key={request.key} request={request} />
            ))}
          </ul>
        </section>
      ) : null}
      {queue.length === 0 && requests.length === 0 ? (
        <p className="px-6 py-12 text-center text-[var(--color-text-dim)]">
          {t("queue.empty")}
        </p>
      ) : (
        <ul className="px-2">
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
      <label className="mx-4 mt-4 flex items-center gap-3 rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface-muted)] p-4 text-[14px]">
        <span className="min-w-0 flex-1">
          {t("settings.phoneRemote.separateAfterDownload")}
        </span>
        <Switch
          size="lg"
          checked={separate}
          onCheckedChange={(enabled) =>
            send("settings.separateAfterDownload", { enabled })
          }
        />
      </label>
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
