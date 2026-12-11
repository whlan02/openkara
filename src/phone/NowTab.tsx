import { useEffect, useRef } from "react";
import { ChevronDown, Music2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { currentPositionMs, useConnection } from "./connection";
import {
  LyricsSettingsButton,
  NowActions,
  Progress,
  Transport,
} from "./NowControls";
import { useClock } from "./use-clock";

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
      className="min-h-0 flex-1 overflow-y-auto py-[18vh] text-center [mask-image:linear-gradient(transparent,#000_20%,#000_80%,transparent)] [scrollbar-width:none]"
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

export function NowTab({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const now = useConnection((s) => s.state?.now ?? null);

  if (!now) {
    return (
      <div className="flex h-full flex-col">
        <NowHeader onClose={onClose} />
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 text-center text-[var(--color-text-dim)]">
          <span className="flex size-20 items-center justify-center rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface-muted)]">
            <Music2 size={32} />
          </span>
          <p>{t("phone.nothingPlaying")}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col px-4 pb-4">
      <NowHeader onClose={onClose} />
      <div className="px-2 pb-1 pt-1 text-center">
        <h1 className="truncate text-2xl font-semibold tracking-tight">
          {now.title}
        </h1>
        <p className="truncate text-[var(--color-text-dim)]">
          {now.artist || t("common.unknownArtist")}
        </p>
      </div>
      <Lyrics />
      <NowActions />
      <Progress />
      <Transport />
    </div>
  );
}

function NowHeader({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center px-0 pt-1">
      <button
        type="button"
        aria-label={t("phone.collapse")}
        onClick={onClose}
        className="inline-flex size-11 shrink-0 items-center justify-center"
      >
        <ChevronDown size={24} />
      </button>
      <span className="min-w-0 flex-1 text-center text-[13px] text-[var(--color-text-dim)]">
        {t("phone.singingNow")}
      </span>
      <LyricsSettingsButton />
    </div>
  );
}
