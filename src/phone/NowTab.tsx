import { useEffect, useState } from "react";
import { ChevronDown, Music2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { usePlatform } from "@/platform";
import { useConnection } from "./connection";
import { Lyrics } from "./Lyrics";
import {
  LyricsSettingsButton,
  NowActions,
  Progress,
  Transport,
} from "./NowControls";

/** Blurred cover behind the fullscreen now-singing view; matches desktop stage ambience. */
export function NowCoverBackdrop() {
  const platform = usePlatform();
  const now = useConnection((s) => s.state?.now ?? null);
  const songId = now?.backdrop ? now.songId : null;
  const src = songId
    ? platform.resolveFileSrc(`library-${songId}`, "source-art")
    : null;
  const [readySrc, setReadySrc] = useState<string | null>(null);
  const [opaque, setOpaque] = useState(false);

  useEffect(() => {
    if (!src) {
      setReadySrc(null);
      setOpaque(false);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      const reduce = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      setReadySrc(src);
      if (reduce) {
        setOpaque(true);
        return;
      }
      setOpaque(false);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (!cancelled) setOpaque(true);
        });
      });
    };
    img.onerror = () => {
      if (!cancelled) {
        setReadySrc(null);
        setOpaque(false);
      }
    };
    img.src = src;
    return () => {
      cancelled = true;
    };
  }, [src]);

  if (!readySrc) return null;
  return (
    <div
      className="pointer-events-none absolute inset-0 overflow-hidden"
      aria-hidden="true"
      data-native-stage-backdrop="true"
    >
      <div
        className="absolute inset-[-6%] scale-[1.06] bg-center bg-cover transition-opacity duration-300 motion-reduce:transition-none"
        style={{
          backgroundImage: `url(${readySrc})`,
          opacity: opaque ? "var(--ambience-backdrop-opacity)" : 0,
          filter: "var(--ambience-backdrop-filter)",
        }}
      />
      <div
        className="absolute inset-0 bg-[var(--ambience-scrim)] transition-opacity duration-300 motion-reduce:transition-none"
        style={{ opacity: opaque ? 1 : 0 }}
      />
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
