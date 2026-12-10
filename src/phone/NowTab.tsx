import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  Captions,
  LoaderCircle,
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
  Type,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Switch } from "@/components/ui/switch";
import { currentPositionMs, send, useConnection } from "./connection";
import { formatTime } from "./format";
import { Card, LevelSlider } from "./parts";

const KEY_LIMIT = 6;
const LYRICS_KEY = "openkara.phone.lyrics";
const OFFSET_STEP_MS = 500;
const FONT_LIMIT = 2;
const FONT_STEP_KEYS = [
  "lyrics.fontSizeExtraSmall",
  "lyrics.fontSizeSmall",
  "lyrics.fontSizeMedium",
  "lyrics.fontSizeLarge",
  "lyrics.fontSizeExtraLarge",
] as const;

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
  const position = currentPositionMs() - (lyrics?.offsetMs ?? 0);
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
  }, [current, lyrics?.showRomanized, lyrics?.fontStep]);
  const size = 16 + (lyrics?.fontStep ?? 0) * 2;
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
          style={{ fontSize: index === current ? size + 4 : size }}
          className={`px-2 py-1.5 transition-all ${
            index === current
              ? "font-semibold text-[var(--color-text)]"
              : "text-[var(--color-text-dim)] opacity-60"
          }`}
        >
          {text || "♪"}
          {lyrics?.roman[index] ? (
            <span className="block text-[0.72em] font-normal opacity-75">
              {lyrics.roman[index]}
            </span>
          ) : null}
        </p>
      ))}
    </div>
  );
}

/** One labelled -/value/+/reset row, the shape of the key control. */
function Stepper({
  label,
  value,
  lowerLabel,
  raiseLabel,
  resetLabel,
  atMin,
  atMax,
  atDefault,
  onStep,
}: {
  label: string;
  value: string;
  lowerLabel: string;
  raiseLabel: string;
  resetLabel: string;
  atMin?: boolean;
  atMax?: boolean;
  atDefault: boolean;
  /** -1 lower, 1 raise, 0 reset. */
  onStep: (direction: -1 | 0 | 1) => void;
}) {
  const step =
    "inline-flex size-9 items-center justify-center rounded-full border border-[var(--color-border-light)] active:bg-[var(--color-ghost-hover)] disabled:opacity-40";
  return (
    <div className="flex items-center gap-3">
      <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--color-text-dim)]">
        {label}
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label={lowerLabel}
          disabled={atMin}
          onClick={() => onStep(-1)}
          className={step}
        >
          <Minus size={16} />
        </button>
        <span className="w-14 text-center text-[15px] font-semibold tabular-nums">
          {value}
        </span>
        <button
          type="button"
          aria-label={raiseLabel}
          disabled={atMax}
          onClick={() => onStep(1)}
          className={step}
        >
          <Plus size={16} />
        </button>
        <button
          type="button"
          aria-label={resetLabel}
          disabled={atDefault}
          onClick={() => onStep(0)}
          className="inline-flex size-9 items-center justify-center rounded-full text-[var(--color-text-dim)] active:bg-[var(--color-ghost-hover)] disabled:opacity-40"
        >
          <RotateCcw size={16} />
        </button>
      </div>
    </div>
  );
}

/** Timing and size of the lyrics, shared with the computer. */
function LyricsControls() {
  const { t } = useTranslation();
  const lyrics = useConnection((s) => s.state?.lyrics ?? null);
  if (!lyrics) return null;
  const { offsetMs, fontStep } = lyrics;
  return (
    <Card className="space-y-4 shadow-[0_12px_32px_rgba(0,0,0,0.6)]">
      <Stepper
        label={t("phone.lyricsOffset")}
        value={`${offsetMs >= 0 ? "+" : ""}${(offsetMs / 1000).toFixed(1)}s`}
        lowerLabel={t("lyrics.offsetDecrease")}
        raiseLabel={t("lyrics.offsetIncrease")}
        resetLabel={t("lyrics.offsetReset")}
        atDefault={offsetMs === 0}
        onStep={(direction) =>
          send("lyrics.offset", { deltaMs: direction * OFFSET_STEP_MS })
        }
      />
      <Stepper
        label={t("phone.lyricsSize")}
        value={t(FONT_STEP_KEYS[fontStep + FONT_LIMIT])}
        lowerLabel={t("lyrics.fontSizeDecrease")}
        raiseLabel={t("lyrics.fontSizeIncrease")}
        resetLabel={t("lyrics.fontSizeReset")}
        atMin={fontStep <= -FONT_LIMIT}
        atMax={fontStep >= FONT_LIMIT}
        atDefault={fontStep === 0}
        onStep={(delta) => send("lyrics.font", { delta })}
      />
    </Card>
  );
}

function RomanizeSwitch() {
  const { t } = useTranslation();
  const lyrics = useConnection((s) => s.state?.lyrics ?? null);
  if (!lyrics || lyrics.lines.length === 0) return null;
  return (
    <label className="flex h-8 shrink-0 items-center gap-1.5 text-[13px] text-[var(--color-text-dim)]">
      {lyrics.romanizing ? (
        <LoaderCircle size={14} className="animate-spin" />
      ) : null}
      {t("phone.romanize")}
      <Switch
        size="md"
        checked={lyrics.showRomanized}
        onCheckedChange={(show) => send("lyrics.romanize", { show })}
      />
    </label>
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

/** The lyric and sound cards, each tucked behind a round button. */
function Popovers() {
  const { t } = useTranslation();
  const hasLyrics = useConnection(
    (s) => (s.state?.lyrics?.lines.length ?? 0) > 0,
  );
  const [open, setOpen] = useState<"lyrics" | "sound" | null>(null);
  const trigger = (id: "lyrics" | "sound", label: string, icon: ReactNode) => (
    <button
      type="button"
      aria-label={label}
      aria-expanded={open === id}
      onClick={() => setOpen(open === id ? null : id)}
      className={`relative z-50 inline-flex size-10 items-center justify-center rounded-full border ${
        open === id
          ? "border-transparent bg-[var(--color-accent)] text-white"
          : "border-[var(--color-border-light)] bg-[var(--color-surface-muted)]"
      }`}
    >
      {icon}
    </button>
  );
  return (
    <div className="relative flex justify-between">
      {open ? (
        <>
          <button
            type="button"
            aria-label={t("common.close")}
            onClick={() => setOpen(null)}
            className="fixed inset-0 z-40 bg-black/45"
          />
          <div
            role="dialog"
            aria-label={
              open === "sound" ? t("phone.sound") : t("phone.lyricsSettings")
            }
            className="absolute bottom-full right-0 z-50 mb-3 w-full"
          >
            {open === "sound" ? <SoundControls /> : <LyricsControls />}
          </div>
        </>
      ) : null}
      {hasLyrics ? (
        trigger("lyrics", t("phone.lyricsSettings"), <Type size={20} />)
      ) : (
        <span />
      )}
      {trigger("sound", t("phone.sound"), <SlidersHorizontal size={20} />)}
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
        {showLyrics ? <RomanizeSwitch /> : null}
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
      <Popovers />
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
