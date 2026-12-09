import { useTranslation } from "react-i18next";
import type { MicrophoneState } from "@/types/ipc";
import { PhoneLinkQr } from "./PhoneLinkQr";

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

  if (!state.enabled || urls.length === 0) {
    return (
      <p className="text-[12px] text-[var(--color-text-dim)]">
        {t("settings.microphone.phoneOff")}
      </p>
    );
  }

  const connected = state.phone?.connected ?? false;
  return (
    <PhoneLinkQr
      idPrefix="settings-microphone"
      urls={urls}
      busy={busy}
      onRenew={onRenew}
      selectClassName={selectClassName}
      status={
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
      }
    />
  );
}
