import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  DndContext,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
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

const REVERT_MS = 4000;

/** Mouse/pen only; touch scrolling is handled by TouchSensor's delay. */
class DelayedPointerSensor extends PointerSensor {
  static activators = [
    {
      eventName: "onPointerDown" as const,
      handler: ({ nativeEvent }: { nativeEvent: PointerEvent }) =>
        nativeEvent.isPrimary &&
        nativeEvent.button === 0 &&
        nativeEvent.pointerType !== "touch",
    },
  ];
}

function idsOf(songs: PhoneQueueSong[]) {
  return songs.map((song) => song.id).join("\0");
}

function mergeOrder(order: PhoneQueueSong[], snapshot: PhoneQueueSong[]) {
  if (order.length !== snapshot.length) return snapshot;
  const byId = new Map(snapshot.map((song) => [song.id, song]));
  if (order.some((song) => !byId.has(song.id))) return snapshot;
  return order.map((song) => byId.get(song.id)!);
}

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
        className="phone-progress-fill block h-full rounded-sm bg-[var(--color-accent)]"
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
    <li className="phone-row-in flex min-h-14 items-center gap-2.5 px-2 py-1.5">
      <span className="relative shrink-0">
        <StreamingCover
          url={request.cover}
          size={80}
          className="size-11 rounded-md"
        />
        {request.status === "failed" ? (
          <AlertCircle
            size={16}
            className="absolute -right-1 -top-1 rounded-full bg-[var(--color-surface-muted)] text-[var(--color-destructive)]"
          />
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
  dragging,
  attach,
  onMore,
  onPin,
}: {
  song: PhoneQueueSong;
  index: number;
  dragging: boolean;
  attach: (
    id: string,
    setNodeRef: (node: HTMLElement | null) => void,
  ) => (node: HTMLElement | null) => void;
  onMore: () => void;
  onPin: () => void;
}) {
  const { t } = useTranslation();
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: song.id });
  const vertical = transform ? { ...transform, x: 0 } : null;
  const lift = isDragging
    ? { x: 0, y: vertical?.y ?? 0, scaleX: 1.03, scaleY: 1.03 }
    : vertical;

  return (
    <li
      ref={attach(song.id, setNodeRef)}
      style={{
        transform: CSS.Transform.toString(lift),
        transition,
        zIndex: isDragging ? 2 : undefined,
      }}
      className={`phone-row-in flex h-14 select-none items-center gap-2 pl-3 pr-1 [-webkit-touch-callout:none] ${
        isDragging
          ? "rounded-xl bg-[var(--color-surface-muted)] shadow-[0_10px_28px_rgb(0_0_0/0.45)]"
          : ""
      }`}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        style={{ touchAction: isDragging || dragging ? "none" : "pan-y" }}
        onContextMenu={(event) => event.preventDefault()}
        onClick={() => {
          if (dragging || isDragging) return;
          onMore();
        }}
        className="flex min-w-0 flex-1 items-center gap-2 text-left"
      >
        <span className="w-4 shrink-0 text-center text-[12px] tabular-nums text-[var(--color-text-dim)]">
          {index + 1}
        </span>
        <StreamingCover
          url={`library-${song.id}`}
          size={80}
          className="size-11 rounded-md"
        />
        <div className="min-w-0 flex-1">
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
        </div>
      </button>
      {index > 0 ? (
        <button
          type="button"
          data-row-action=""
          onPointerDown={(event) => event.stopPropagation()}
          onTouchStart={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onPin();
          }}
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full border border-[var(--color-border)] px-2.5 text-[12px]"
        >
          <ChevronsUp size={14} />
          {t("phone.pinToTop")}
        </button>
      ) : null}
      <button
        type="button"
        data-row-action=""
        aria-label={t("phone.songActions", { title: song.title })}
        onPointerDown={(event) => event.stopPropagation()}
        onTouchStart={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          onMore();
        }}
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
  moveBy: (id: string, delta: number) => void,
  pin: (id: string) => void,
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
        onSelect: () => pin(song.id),
      },
      {
        label: t("queue.moveUp"),
        icon: <ArrowUp />,
        onSelect: () => moveBy(song.id, -1),
      },
    );
  }
  if (index < length - 1) {
    actions.push({
      label: t("queue.moveDown"),
      icon: <ArrowDown />,
      onSelect: () => moveBy(song.id, 1),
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

function useReorderFlip(orderKey: string, frozen: boolean) {
  const nodes = useRef(new Map<string, HTMLElement>());
  const prev = useRef(new Map<string, number>());
  const skip = useRef(false);
  useLayoutEffect(() => {
    const tops = new Map<string, number>();
    for (const [id, node] of nodes.current) {
      tops.set(id, node.offsetTop);
    }
    if (
      !frozen &&
      !skip.current &&
      prev.current.size > 0 &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      for (const [id, node] of nodes.current) {
        const from = prev.current.get(id);
        const to = tops.get(id);
        if (from == null || to == null) continue;
        const dy = from - to;
        if (Math.abs(dy) < 1) continue;
        node.animate(
          [
            { transform: `translateY(${dy}px)` },
            { transform: "translateY(0px)" },
          ],
          { duration: 200, easing: "ease-out" },
        );
      }
    }
    skip.current = false;
    prev.current = tops;
  }, [orderKey, frozen]);
  return {
    skipNext: () => {
      skip.current = true;
    },
    bind:
      (id: string, setNodeRef: (node: HTMLElement | null) => void) =>
      (node: HTMLElement | null) => {
        setNodeRef(node);
        if (node) nodes.current.set(id, node);
        else nodes.current.delete(id);
      },
  };
}

const NO_SONGS: PhoneQueueSong[] = [];
const NO_REQUESTS: PhoneRequest[] = [];

export function QueueTab({ onOpenNow }: { onOpenNow: () => void }) {
  const { t } = useTranslation();
  const queue = useConnection((s) => s.state?.queue ?? NO_SONGS);
  const requests = useConnection((s) => s.state?.requests ?? NO_REQUESTS);
  const now = useConnection((s) => s.state?.now ?? null);
  const [open, setOpen] = useState<string | null>(null);
  const [local, setLocal] = useState<PhoneQueueSong[] | null>(null);
  const [pending, setPending] = useState<{
    expected: string;
    baseline: string;
  } | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const ignoreClick = useRef(false);
  const songs = local ? mergeOrder(local, queue) : queue;
  const index = songs.findIndex((song) => song.id === open);
  const song = index >= 0 ? songs[index] : null;
  const orderKey = idsOf(songs);
  const flip = useReorderFlip(orderKey, !!activeId);

  useEffect(() => {
    if (!pending) return;
    const current = idsOf(queue);
    if (current === pending.expected || current !== pending.baseline) {
      setLocal(null);
      setPending(null);
    }
  }, [queue, pending]);

  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => {
      setLocal(null);
      setPending(null);
    }, REVERT_MS);
    return () => window.clearTimeout(timer);
  }, [pending]);

  const sensors = useSensors(
    useSensor(DelayedPointerSensor, {
      activationConstraint: { delay: 300, tolerance: 8 },
    }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 300, tolerance: 8 },
    }),
  );

  const commit = (
    from: PhoneQueueSong[],
    to: PhoneQueueSong[],
    skipFlip: boolean,
  ) => {
    if (idsOf(from) === idsOf(to)) return;
    if (skipFlip) flip.skipNext();
    setLocal(to);
    setPending({ expected: idsOf(to), baseline: idsOf(from) });
  };

  const moveBy = (id: string, delta: number) => {
    const from = songs.findIndex((item) => item.id === id);
    if (from < 0) return;
    const to = Math.max(0, Math.min(songs.length - 1, from + delta));
    if (from === to) return;
    commit(songs, arrayMove(songs, from, to), false);
    send("queue.move", { id, delta: to - from });
  };

  const pin = (id: string) => {
    const from = songs.findIndex((item) => item.id === id);
    if (from <= 0) {
      send("queue.next", { id });
      return;
    }
    const item = songs[from];
    commit(songs, [item, ...songs.filter((entry) => entry.id !== id)], false);
    send("queue.next", { id });
  };

  const onDragStart = () => {
    navigator.vibrate?.(12);
    setActiveId("dragging");
  };

  const onDragEnd = (event: DragEndEvent) => {
    setActiveId(null);
    ignoreClick.current = true;
    window.setTimeout(() => {
      ignoreClick.current = false;
    }, 400);
    const overId = event.over?.id;
    if (overId == null) return;
    const from = songs.findIndex((item) => item.id === event.active.id);
    const to = songs.findIndex((item) => item.id === overId);
    if (from < 0 || to < 0 || from === to) return;
    const moved = songs[from];
    commit(songs, arrayMove(songs, from, to), true);
    send("queue.move", { id: moved.id, delta: to - from });
  };

  const itemIds = useMemo(() => songs.map((item) => item.id), [songs]);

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
      {queue.length === 0 && requests.length === 0 && !local ? (
        <p className="px-6 py-12 text-center text-[var(--color-text-dim)]">
          {t("queue.empty")}
        </p>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          autoScroll
          onDragStart={onDragStart}
          onDragCancel={() => setActiveId(null)}
          onDragEnd={onDragEnd}
        >
          <SortableContext
            items={itemIds}
            strategy={verticalListSortingStrategy}
          >
            <ul>
              {songs.map((item, position) => (
                <QueueRow
                  key={item.id}
                  song={item}
                  index={position}
                  dragging={!!activeId || ignoreClick.current}
                  attach={flip.bind}
                  onMore={() => {
                    if (ignoreClick.current) return;
                    setOpen(item.id);
                  }}
                  onPin={() => pin(item.id)}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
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
          actions={songActions(song, index, songs.length, t, moveBy, pin)}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </div>
  );
}
