import { useEffect, useState, type ReactNode } from "react";
import {
  AlertCircle,
  ListMusic,
  Mic,
  Pause,
  Play,
  Search,
  SkipForward,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { StreamingCover } from "@/components/Catalog/StreamingCover";
import { BrowseTab } from "./BrowseTab";
import { connect, send, token, useConnection } from "./connection";
import { MicTab } from "./MicTab";
import { NowCoverBackdrop, NowTab } from "./NowTab";
import { QueueTab } from "./QueueTab";
import { SettingsSheet } from "./SettingsSheet";

type Tab = "browse" | "queue" | "mic";

function Banner() {
  const { t } = useTranslation();
  const status = useConnection((s) => s.status);
  const refused = useConnection((s) => s.refused);
  const error = useConnection((s) => s.error);
  const setError = useConnection((s) => s.setError);
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(null), 5000);
    return () => clearTimeout(timer);
  }, [error, setError]);

  const message = !token
    ? t("phone.noToken")
    : refused
      ? t(`phone.refused.${refused}`)
      : status === "lost"
        ? t("phone.lost")
        : error
          ? t("phone.failed", { message: error })
          : null;
  if (!message) return null;
  return (
    <div
      role="alert"
      className="mx-3 mt-2 flex items-start gap-2.5 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-muted)] px-3 py-2.5 text-[13px]"
    >
      <AlertCircle
        size={16}
        className="mt-px shrink-0 text-[var(--color-destructive)]"
      />
      <p className="min-w-0 flex-1">{message}</p>
      {error && !refused && status !== "lost" ? (
        <button
          type="button"
          aria-label={t("common.close")}
          onClick={() => setError(null)}
          className="-m-1 p-1 text-[var(--color-text-dim)]"
        >
          <X size={14} />
        </button>
      ) : null}
    </div>
  );
}

function Toast() {
  const toast = useConnection((s) => s.toast);
  const showToast = useConnection((s) => s.showToast);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => showToast(null), 2200);
    return () => clearTimeout(timer);
  }, [toast, showToast]);
  if (!toast) return null;
  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-0 top-[max(env(safe-area-inset-top),12px)] z-50 flex justify-center px-6"
    >
      <span className="max-w-full truncate rounded-full bg-[var(--color-text)] px-4 py-2 text-[13px] font-medium text-[var(--color-surface)] shadow-lg">
        {toast}
      </span>
    </div>
  );
}

function MiniPlayer({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation();
  const now = useConnection((s) => s.state?.now ?? null);
  if (!now) return null;
  const progress = now.durationMs > 0 ? now.positionMs / now.durationMs : 0;
  return (
    <div className="mx-3 flex items-center gap-1 rounded-full bg-[var(--color-surface-muted)] py-1.5 pl-1.5 pr-2 shadow-[0_6px_20px_rgb(0_0_0/0.45)] ring-1 ring-inset ring-[var(--color-border)]">
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
      >
        <span
          className={`flex size-11 shrink-0 animate-spin items-center justify-center rounded-full bg-black [animation-duration:14s] motion-reduce:animate-none ${now.playing ? "" : "[animation-play-state:paused]"}`}
        >
          {/* A library song's art; other songs fall back to the note tile. */}
          <StreamingCover
            url={`library-${now.songId}`}
            size={64}
            eager
            className="size-8 rounded-full"
          />
        </span>
        <span className="min-w-0 truncate text-[14px]">
          <span className="font-semibold">{now.title}</span>
          {now.artist ? (
            <span className="text-[12px] text-[var(--color-text-dim)]">
              {" "}
              - {now.artist}
            </span>
          ) : null}
        </span>
      </button>
      <button
        type="button"
        aria-label={now.playing ? t("player.pause") : t("player.play")}
        onClick={() => send("player.toggle")}
        className="relative inline-flex size-10 shrink-0 items-center justify-center rounded-full active:bg-[var(--color-ghost-hover)]"
      >
        <svg
          viewBox="0 0 36 36"
          aria-hidden="true"
          fill="none"
          strokeWidth="2"
          className="absolute inset-0.5 -rotate-90"
        >
          <circle
            cx="18"
            cy="18"
            r="16"
            className="stroke-[var(--color-border-light)]"
          />
          <circle
            cx="18"
            cy="18"
            r="16"
            pathLength={1}
            strokeDasharray={`${Math.min(1, progress)} 1`}
            className="stroke-[var(--color-text)]"
          />
        </svg>
        {now.playing ? (
          <Pause size={15} fill="currentColor" />
        ) : (
          <Play size={15} fill="currentColor" className="ml-0.5" />
        )}
      </button>
      <button
        type="button"
        aria-label={t("player.next")}
        onClick={() => send("player.next")}
        className="inline-flex size-10 shrink-0 items-center justify-center rounded-full active:bg-[var(--color-ghost-hover)]"
      >
        <SkipForward size={20} fill="currentColor" />
      </button>
    </div>
  );
}

function TabButton({
  active,
  icon,
  label,
  badge,
  onClick,
}: {
  active: boolean;
  icon: ReactNode;
  label: string;
  badge?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      onClick={onClick}
      className={`relative flex flex-1 flex-col items-center gap-1 pb-1.5 pt-2.5 text-[11px] font-medium transition-colors [&_svg]:size-[22px] ${
        active ? "text-[var(--color-accent)]" : "text-[var(--color-text-dim)]"
      }`}
    >
      {icon}
      {label}
      {badge ? (
        <span className="absolute left-1/2 top-1 ml-2 min-w-4 rounded-full bg-[var(--color-accent)] px-1 text-[10px] leading-4 text-white">
          {badge}
        </span>
      ) : null}
    </button>
  );
}

export function PhoneApp() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>(token ? "browse" : "mic");
  const [nowOpen, setNowOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const queued = useConnection(
    (s) => (s.state?.queue.length ?? 0) + (s.state?.requests.length ?? 0),
  );
  useEffect(() => {
    document.title = "OpenKara";
    connect();
  }, []);
  useEffect(() => {
    if (!nowOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setNowOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [nowOpen]);

  return (
    <div className="phone-app flex h-dvh flex-col bg-background text-foreground">
      <div
        className="flex min-h-0 flex-1 flex-col"
        aria-hidden={nowOpen || undefined}
      >
        <Banner />
        <Toast />
        <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div key={tab} className="phone-tab-enter">
            {tab === "browse" ? (
              <BrowseTab onOpenSettings={() => setSettingsOpen(true)} />
            ) : null}
            {tab === "queue" ? (
              <QueueTab onOpenNow={() => setNowOpen(true)} />
            ) : null}
            {tab === "mic" ? <MicTab /> : null}
          </div>
        </main>
        <div className="shrink-0 pb-[env(safe-area-inset-bottom)] pt-1.5">
          <MiniPlayer onOpen={() => setNowOpen(true)} />
          <nav className="flex" aria-label={t("phone.tabs")}>
            <TabButton
              active={tab === "browse"}
              icon={<Search />}
              label={t("phone.tab.browse")}
              onClick={() => setTab("browse")}
            />
            <TabButton
              active={tab === "queue"}
              icon={<ListMusic />}
              label={t("phone.tab.queue")}
              badge={queued}
              onClick={() => setTab("queue")}
            />
            <TabButton
              active={tab === "mic"}
              icon={<Mic />}
              label={t("phone.tab.mic")}
              onClick={() => setTab("mic")}
            />
          </nav>
        </div>
      </div>
      {nowOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t("phone.tab.now")}
          className="phone-now-enter fixed inset-0 z-40 flex flex-col overflow-hidden bg-background pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
        >
          <NowCoverBackdrop />
          <div className="relative z-10 flex min-h-0 flex-1 flex-col">
            <Banner />
            <NowTab onClose={() => setNowOpen(false)} />
          </div>
        </div>
      ) : null}
      {settingsOpen ? (
        <SettingsSheet onClose={() => setSettingsOpen(false)} />
      ) : null}
    </div>
  );
}
