import { ChevronDown, Music2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useConnection } from "./connection";
import { Lyrics } from "./Lyrics";
import {
  LyricsSettingsButton,
  NowActions,
  Progress,
  Transport,
} from "./NowControls";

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
