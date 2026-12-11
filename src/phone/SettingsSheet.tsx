import { useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Switch } from "@/components/ui/switch";
import { SUPPORTED_LANGUAGES } from "@/lib/i18n";
import { send, useConnection, type Refusal } from "./connection";
import { chooseLanguage, storedChoice } from "./language";

function connectionCopy(
  status: "connecting" | "ready" | "lost",
  refused: Refusal | null,
  t: TFunction,
) {
  if (refused) return t(`phone.refused.${refused}`);
  if (status === "ready") return t("phone.connected");
  if (status === "lost") return t("phone.lost");
  return t("phone.connecting");
}

/** Bottom sheet: language, auto-separate, and whether the computer is reachable. */
export function SettingsSheet({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const status = useConnection((s) => s.status);
  const refused = useConnection((s) => s.refused);
  const separate = useConnection((s) => !!s.state?.separateAfterDownload);
  const [choice, setChoice] = useState(storedChoice);
  const ready = status === "ready" && !refused;
  const detail = connectionCopy(status, refused, t);

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <button
        type="button"
        aria-label={t("common.close")}
        className="phone-sheet-mask absolute inset-0 bg-black/50"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-label={t("phone.settings")}
        className="phone-sheet-panel relative max-h-[min(88dvh,720px)] overflow-y-auto rounded-t-[20px] bg-[var(--color-surface-muted)] px-4 pb-[max(env(safe-area-inset-bottom),24px)] pt-4"
      >
        <div className="mb-3.5 flex items-center">
          <h1 className="min-w-0 flex-1 text-[20px] font-semibold">
            {t("phone.settings")}
          </h1>
          <button
            type="button"
            onClick={onClose}
            className="text-[15px] text-[var(--color-accent)]"
          >
            {t("phone.done")}
          </button>
        </div>
        <label className="mb-3.5 flex items-center gap-3 rounded-[14px] bg-[var(--color-surface)] px-3.5 py-2.5 text-[15px]">
          <span className="min-w-0 flex-1">{t("phone.language")}</span>
          <select
            value={choice}
            onChange={(event) => {
              chooseLanguage(event.target.value);
              setChoice(event.target.value);
            }}
            // Under 16px Safari zooms into the focused field.
            className="h-9 max-w-[60%] rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-muted)] px-2 text-[16px]"
          >
            <option value="">{t("phone.followComputer")}</option>
            {SUPPORTED_LANGUAGES.map((language) => (
              <option key={language.code} value={language.code}>
                {t(language.nameKey)}
              </option>
            ))}
          </select>
        </label>
        <p className="px-1 pb-1.5 text-[12px] text-[var(--color-text-dim)]">
          {t("phone.tab.browse")}
        </p>
        <div className="mb-3.5 rounded-[14px] bg-[var(--color-surface)]">
          <div className="flex items-center gap-3 px-3.5 py-2.5">
            <span className="min-w-0 flex-1 text-[15px]">
              {t("phone.separateAfterDownload")}
            </span>
            <Switch
              size="lg"
              aria-label={t("phone.separateAfterDownload")}
              checked={separate}
              onCheckedChange={(enabled) =>
                send("settings.separateAfterDownload", { enabled })
              }
            />
          </div>
          <p className="px-3.5 pb-2.5 text-[12px] text-[var(--color-text-dim)]">
            {t("phone.separateAfterDownloadHint")}
          </p>
        </div>
        <p className="px-1 pb-1.5 text-[12px] text-[var(--color-text-dim)]">
          {t("phone.connection")}
        </p>
        <div className="rounded-[14px] bg-[var(--color-surface)]">
          <div className="flex items-center gap-2 px-3.5 py-3 text-[15px]">
            <span
              aria-hidden="true"
              className={`size-2 shrink-0 rounded-full ${
                ready
                  ? "bg-[var(--color-success)]"
                  : "bg-[var(--color-destructive)]"
              }`}
            />
            <span className="min-w-0 flex-1">{detail}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
