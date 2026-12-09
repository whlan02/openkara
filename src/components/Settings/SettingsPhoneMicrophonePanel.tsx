import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { MicrophoneState } from "@/types/ipc";

const QR_SIZE = 176;

interface SettingsPhoneMicrophonePanelProps {
  state: MicrophoneState;
  busy: boolean;
  onRenew: () => void;
  selectClassName: string;
}

export function SettingsPhoneMicrophonePanel({
  state,
  busy,
  onRenew,
  selectClassName,
}: SettingsPhoneMicrophonePanelProps) {
  const { t } = useTranslation();
  const urls = state.phone?.urls ?? [];
  const [selected, setSelected] = useState(0);

  useEffect(() => {
    if (selected >= urls.length) {
      setSelected(0);
    }
  }, [selected, urls.length]);

  if (!state.enabled || urls.length === 0) {
    return (
      <p className="text-[12px] text-[var(--color-text-dim)]">
        {t("settings.microphone.phoneOff")}
      </p>
    );
  }

  const url = urls[selected] ?? urls[0];
  const connected = state.phone?.connected ?? false;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start gap-4">
        <div className="rounded-md bg-white p-2">
          <QRCodeSVG
            value={url}
            size={QR_SIZE}
            level="M"
            title={t("settings.microphone.phoneScan")}
          />
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <p className="text-[12px] text-[var(--color-text)]">
            {t("settings.microphone.phoneScan")}
          </p>
          <p
            role="status"
            className={
              connected
                ? "text-[12px] font-medium text-[var(--color-accent)]"
                : "text-[12px] text-[var(--color-text-dim)]"
            }
          >
            {connected
              ? t("settings.microphone.phoneConnected")
              : t("settings.microphone.phoneWaiting")}
          </p>
          {urls.length > 1 ? (
            <div className="space-y-1">
              <label
                htmlFor="settings-microphone-phone-address"
                className="text-[11px] text-[var(--color-text-dim)]"
              >
                {t("settings.microphone.phoneAddress")}
              </label>
              <select
                id="settings-microphone-phone-address"
                className={selectClassName}
                value={selected}
                onChange={(event) => setSelected(Number(event.target.value))}
              >
                {urls.map((candidate, index) => (
                  <option key={candidate} value={index}>
                    {new URL(candidate).host}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          <button
            type="button"
            disabled={busy}
            onClick={onRenew}
            className="rounded-md border border-[var(--color-border-light)] px-3 py-1.5 text-[12px] text-[var(--color-text)] hover:border-[var(--color-accent)] disabled:opacity-50"
          >
            {t("settings.microphone.phoneRenew")}
          </button>
          <p className="text-[11px] text-[var(--color-text-dim)]">
            {t("settings.microphone.phoneRenewHint")}
          </p>
        </div>
      </div>
      <p className="text-[11px] text-[var(--color-text-dim)]">
        {t("settings.microphone.phoneCertHint")}
      </p>
      <p className="text-[11px] text-[var(--color-text-dim)]">
        {t("settings.microphone.phoneNetworkHint")}
      </p>
    </div>
  );
}
