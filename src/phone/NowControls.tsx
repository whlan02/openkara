import { type ReactNode, useState } from "react";
import {
  LoaderCircle,
  MicVocal,
  Minus,
  Music,
  Pause,
  Play,
  Plus,
  RotateCcw,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Volume2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Switch } from "@/components/ui/switch";
import { currentPositionMs, send, useConnection } from "./connection";
import { formatTime } from "./format";
import { LevelSlider } from "./parts";
import { useClock } from "./use-clock";

const KEY_LIMIT = 6;
const OFFSET_STEP_MS = 500;
const FONT_LIMIT = 2;
const FONT_STEP_KEYS = [
  "lyrics.fontSizeExtraSmall",
  "lyrics.fontSizeSmall",
  "lyrics.fontSizeMedium",
  "lyrics.fontSizeLarge",
  "lyrics.fontSizeExtraLarge",
] as const;

/** One labelled -/value/+/reset row, the shape of the lyrics controls. */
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

function Sheet({
  label,
  children,
  onClose,
}: {
  label: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <button
        type="button"
        aria-label={t("common.close")}
        onClick={onClose}
        className="fixed inset-0 z-40 bg-black/50"
      />
      <div
        role="dialog"
        aria-label={label}
        className="fixed inset-x-0 bottom-0 z-50 flex flex-col gap-5 rounded-t-[20px] bg-[var(--color-surface-muted)] px-4 pb-[max(env(safe-area-inset-bottom),28px)] pt-4"
      >
        <div className="text-[17px] font-semibold">{label}</div>
        {children}
      </div>
    </>
  );
}

function LyricsSheet({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const lyrics = useConnection((s) => s.state?.lyrics ?? null);
  if (!lyrics) return null;
  const { offsetMs, fontStep } = lyrics;
  return (
    <Sheet label={t("phone.lyricsSettings")} onClose={onClose}>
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
      {lyrics.lines.length > 0 ? (
        <label className="flex items-center justify-between gap-3 text-[15px]">
          <span className="flex items-center gap-1.5">
            {lyrics.romanizing ? (
              <LoaderCircle size={14} className="animate-spin" />
            ) : null}
            {t("phone.romanize")}
          </span>
          <Switch
            size="lg"
            checked={lyrics.showRomanized}
            onCheckedChange={(show) => send("lyrics.romanize", { show })}
          />
        </label>
      ) : null}
    </Sheet>
  );
}

function MixSheet({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const now = useConnection((s) => s.state?.now ?? null);
  if (!now) return null;
  return (
    <Sheet label={t("phone.sound")} onClose={onClose}>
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
    </Sheet>
  );
}

export function LyricsSettingsButton() {
  const { t } = useTranslation();
  const hasLyrics = useConnection(
    (s) => (s.state?.lyrics?.lines.length ?? 0) > 0,
  );
  const [open, setOpen] = useState(false);
  if (!hasLyrics) return <span className="size-11 shrink-0" />;
  return (
    <>
      <button
        type="button"
        aria-label={t("phone.lyricsSettings")}
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="inline-flex size-11 shrink-0 items-center justify-center text-[15px] font-semibold"
      >
        Aa
      </button>
      {open ? <LyricsSheet onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function tileClass(active?: boolean) {
  return `flex h-[60px] min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-[14px] text-[12px] ${
    active
      ? "bg-[var(--color-accent)] text-white"
      : "bg-[var(--color-surface-muted)] text-[var(--color-text)]"
  }`;
}

export function NowActions() {
  const { t } = useTranslation();
  const now = useConnection((s) => s.state?.now ?? null);
  const [mix, setMix] = useState(false);
  if (!now) return null;
  const karaoke = now.vocals === 0;
  const pitchLabel = now.pitch > 0 ? `+${now.pitch}` : String(now.pitch);
  return (
    <div className="relative">
      <div className="flex gap-2">
        {now.stems ? (
          <button
            type="button"
            aria-pressed={!karaoke}
            onClick={() => send("player.vocals", { level: karaoke ? 1 : 0 })}
            className={tileClass(!karaoke)}
          >
            <MicVocal size={20} />
            <span>
              {karaoke ? t("phone.instrumental") : t("phone.original")}
            </span>
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => send("player.seek", { ms: 0 })}
          className={tileClass()}
        >
          <RotateCcw size={20} />
          <span>{t("phone.restart")}</span>
        </button>
        <div className={tileClass()}>
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label={t("player.lowerKey")}
              disabled={now.pitch <= -KEY_LIMIT}
              onClick={() => send("player.pitch", { semitones: now.pitch - 1 })}
              className="inline-flex size-7 items-center justify-center disabled:opacity-40"
            >
              <Minus size={16} />
            </button>
            <span className="min-w-8 text-center text-[13px] font-semibold tabular-nums">
              {pitchLabel}
            </span>
            <button
              type="button"
              aria-label={t("player.raiseKey")}
              disabled={now.pitch >= KEY_LIMIT}
              onClick={() => send("player.pitch", { semitones: now.pitch + 1 })}
              className="inline-flex size-7 items-center justify-center disabled:opacity-40"
            >
              <Plus size={16} />
            </button>
          </div>
          <span>{t("player.key")}</span>
        </div>
        <button
          type="button"
          aria-expanded={mix}
          aria-label={t("phone.sound")}
          onClick={() => setMix(true)}
          className={tileClass()}
        >
          <SlidersHorizontal size={20} />
          <span>{t("phone.sound")}</span>
        </button>
      </div>
      {mix ? <MixSheet onClose={() => setMix(false)} /> : null}
    </div>
  );
}

export function Progress() {
  const { t } = useTranslation();
  const now = useConnection((s) => s.state?.now ?? null);
  const [dragMs, setDragMs] = useState<number | null>(null);
  useClock(!!now?.playing && dragMs === null);
  if (!now) return null;
  const position = dragMs ?? currentPositionMs();
  const duration = Math.max(now.durationMs, 1);
  return (
    <div className="mt-4">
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
      <div className="mt-2 flex justify-between text-[12px] tabular-nums text-[var(--color-text-dim)]">
        <span>{formatTime(position)}</span>
        <span>{formatTime(now.durationMs)}</span>
      </div>
    </div>
  );
}

export function Transport() {
  const { t } = useTranslation();
  const playing = useConnection((s) => !!s.state?.now?.playing);
  const round =
    "inline-flex items-center justify-center rounded-full transition-transform active:scale-95";
  return (
    <div className="mt-2 flex items-center justify-center gap-9">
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
