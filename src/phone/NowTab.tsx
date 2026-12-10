import { useEffect, useRef, useState } from "react";
import {
  Captions,
  Minus,
  Music,
  Music2,
  Pause,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  SkipBack,
  SkipForward,
  Volume2,
  MicVocal,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { currentPositionMs, send, useConnection } from "./connection";
import { formatTime } from "./format";
import { Card, LevelSlider } from "./parts";

const KEY_LIMIT = 6;
const LYRICS_KEY = "openkara.phone.lyrics";

/** Re-renders a few times a second while something plays. */
function useClock(running: boolean) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setTick((tick) => tick + 1), 250);
    return () => clearInterval(timer);
  }, [running]);
}

function Progress() {
  const { t } = useTranslation();
  const now = useConnection((s) => s.state?.now ?? null);
  const [dragMs, setDragMs] = useState<number | null>(null);
  useClock(!!now?.playing && dragMs === null);
  if (!now) return null;
  const position = dragMs ?? currentPositionMs();
  const duration = Math.max(now.durationMs, 1);
  return (
    <div className="mt-2.5">
      <input
        type="range"
        min={0}
        max={duration}
        value={Math.min(position, duration)}
        aria-label={t("player.seek")}
        aria-valuetext={formatTime(position)}
        onChange={(event) => setDragMs(Number(event.target.value))}
        onPointerUp={() => {
          if (dragMs !== null) send("player.seek", { ms: dragMs });
          setTimeout(() => setDragMs(null), 300);
        }}
        className="native-slider w-full"
      />
      <div className="mt-1 flex justify-between text-[12px] tabular-nums text-[var(--color-text-dim)]">
        <span>{formatTime(position)}</span>
        <span>{formatTime(now.durationMs)}</span>
      </div>
    </div>
  );
}

function Transport() {
  const { t } = useTranslation();
  const playing = useConnection((s) => !!s.state?.now?.playing);
  const round =
    "inline-flex items-center justify-center rounded-full transition-transform active:scale-95";
  return (
    <div className="mt-3 flex items-center justify-center gap-8">
      <button
        type="button"
        aria-label={t("player.previous")}
        onClick={() => send("player.previous")}
        className={`${round} size-12 text-[var(--color-text)]`}
      >
        <SkipBack size={26} fill="currentColor" />
      </button>
      <button
        type="button"
        aria-label={playing ? t("player.pause") : t("player.play")}
        onClick={() => send("player.toggle")}
        className={`${round} size-16 bg-[var(--color-text)] text-[var(--color-surface)]`}
      >
        {playing ? (
          <Pause size={28} fill="currentColor" />
        ) : (
          <Play size={28} fill="currentColor" className="ml-1" />
        )}
      </button>
      <button
        type="button"
        aria-label={t("player.next")}
        onClick={() => send("player.next")}
        className={`${round} size-12 text-[var(--color-text)]`}
      >
        <SkipForward size={26} fill="currentColor" />
      </button>
    </div>
  );
}

function Lyrics() {
  const { t } = useTranslation();
  const lyrics = useConnection((s) => s.state?.lyrics ?? null);
  const playing = useConnection((s) => !!s.state?.now?.playing);
  const list = useRef<HTMLDivElement>(null);
  useClock(playing);
  const position = currentPositionMs() + (lyrics?.offsetMs ?? 0);
  const lines = lyrics?.lines ?? [];
  let current = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i][0] <= position) current = i;
    else break;
  }
  useEffect(() => {
    list.current
      ?.querySelector(`[data-line="${current}"]`)
      ?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [current]);
  if (lines.length === 0) {
    return (
      <p className="flex flex-1 items-center justify-center text-[var(--color-text-dim)]">
        {t("lyrics.noLyrics")}
      </p>
    );
  }
  return (
    <div
      ref={list}
      className="min-h-0 flex-1 overflow-y-auto py-[18vh] [scrollbar-width:none] text-center [mask-image:linear-gradient(transparent,#000_20%,#000_80%,transparent)]"
    >
      {lines.map(([time, text], index) => (
        <p
          key={`${time}-${index}`}
          data-line={index}
          className={`px-2 py-1.5 transition-all ${
            index === current
              ? "text-[20px] font-semibold text-[var(--color-text)]"
              : "text-[16px] text-[var(--color-text-dim)] opacity-60"
          }`}
        >
          {text || "♪"}
        </p>
      ))}
    </div>
  );
}

function KeyStepper({ pitch }: { pitch: number }) {
  const { t } = useTranslation();
  const step =
    "inline-flex size-9 items-center justify-center rounded-full border border-[var(--color-border-light)] active:bg-[var(--color-ghost-hover)] disabled:opacity-40";
  const label = pitch > 0 ? `+${pitch}` : String(pitch);
  return (
    <div className="flex items-center gap-3">
      <span className="flex size-5 shrink-0 items-center justify-center text-[var(--color-text-dim)]">
        <Music2 size={18} />
      </span>
      <span className="w-16 shrink-0 text-[13px] text-[var(--color-text-dim)]">
        {t("player.key")}
      </span>
      <div className="flex flex-1 items-center justify-end gap-2">
        <button
          type="button"
          aria-label={t("player.lowerKey")}
          disabled={pitch <= -KEY_LIMIT}
          onClick={() => send("player.pitch", { semitones: pitch - 1 })}
          className={step}
        >
          <Minus size={16} />
        </button>
        <span className="w-10 text-center text-[15px] font-semibold tabular-nums">
          {label}
        </span>
        <button
          type="button"
          aria-label={t("player.raiseKey")}
          disabled={pitch >= KEY_LIMIT}
          onClick={() => send("player.pitch", { semitones: pitch + 1 })}
          className={step}
        >
          <Plus size={16} />
        </button>
        <button
          type="button"
          aria-label={t("player.resetKey")}
          disabled={pitch === 0}
          onClick={() => send("player.pitch", { semitones: 0 })}
          className="inline-flex size-9 items-center justify-center rounded-full text-[var(--color-text-dim)] active:bg-[var(--color-ghost-hover)] disabled:opacity-40"
        >
          <RotateCcw size={16} />
        </button>
      </div>
    </div>
  );
}

/** The sound card, tucked behind a round button until it is wanted. */
function SoundPopover() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <div className="relative flex justify-end">
      {open ? (
        <>
          <button
            type="button"
            aria-label={t("common.close")}
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-40 bg-black/45"
          />
          <div
            role="dialog"
            aria-label={t("phone.sound")}
            className="absolute bottom-full right-0 z-50 mb-3 w-full"
          >
            <SoundControls />
          </div>
        </>
      ) : null}
      <button
        type="button"
        aria-label={t("phone.sound")}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={`relative z-50 inline-flex size-10 items-center justify-center rounded-full border ${
          open
            ? "border-transparent bg-[var(--color-accent)] text-white"
            : "border-[var(--color-border-light)] bg-[var(--color-surface-muted)]"
        }`}
      >
        <SlidersHorizontal size={20} />
      </button>
    </div>
  );
}

function SoundControls() {
  const { t } = useTranslation();
  const now = useConnection((s) => s.state?.now ?? null);
  if (!now) return null;
  return (
    <Card className="space-y-4 shadow-[0_12px_32px_rgba(0,0,0,0.6)]">
      <LevelSlider
        icon={<Volume2 />}
        label={t("player.volume")}
        value={now.volume}
        onChange={(level) => send("player.volume", { level })}
      />
      {now.stems ? (
        <>
          <LevelSlider
            icon={<MicVocal />}
            label={t("stems.vocals")}
            value={now.vocals}
            onChange={(level) => send("player.vocals", { level })}
          />
          <LevelSlider
            icon={<Music />}
            label={t("stems.accompaniment")}
            value={now.accompaniment}
            onChange={(level) => send("player.accompaniment", { level })}
          />
        </>
      ) : (
        <p className="text-[12px] text-[var(--color-text-dim)]">
          {t("phone.noStems")}
        </p>
      )}
      <KeyStepper pitch={now.pitch} />
    </Card>
  );
}

export function NowTab() {
  const { t } = useTranslation();
  const now = useConnection((s) => s.state?.now ?? null);
  const [showLyrics, setShowLyrics] = useState(
    () => localStorage.getItem(LYRICS_KEY) !== "off",
  );
  const toggleLyrics = () => {
    localStorage.setItem(LYRICS_KEY, showLyrics ? "off" : "on");
    setShowLyrics(!showLyrics);
  };

  if (!now) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center text-[var(--color-text-dim)]">
        <Disc3Placeholder />
        <p>{t("phone.nothingPlaying")}</p>
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col px-4 pb-3 pt-5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-2xl font-semibold tracking-tight">
            {now.title}
          </h1>
          <p className="truncate text-[var(--color-text-dim)]">
            {now.artist || t("common.unknownArtist")}
          </p>
        </div>
        <button
          type="button"
          aria-pressed={showLyrics}
          aria-label={t("phone.lyrics")}
          onClick={toggleLyrics}
          className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] ${
            showLyrics
              ? "border-transparent bg-[var(--color-accent)] text-white"
              : "border-[var(--color-border-light)] text-[var(--color-text-dim)]"
          }`}
        >
          <Captions size={15} />
          {t("phone.lyrics")}
        </button>
      </div>
      {showLyrics ? <Lyrics /> : <div className="flex-1" />}
      <SoundPopover />
      <Progress />
      <Transport />
    </div>
  );
}

function Disc3Placeholder() {
  return (
    <span className="flex size-20 items-center justify-center rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface-muted)]">
      <Music2 size={32} />
    </span>
  );
}
