import { useTranslation } from "react-i18next";
import { usePhoneRemoteStore } from "@/runtime/phone-remote/phone-remote-store";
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
  const remoteOn = usePhoneRemoteStore((store) => store.enabled);
  const urls = state.phone?.urls ?? [];
  const connected = state.phone?.connected ?? false;
  const status = (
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
  );

  // Phone Remote already shows a code that opens the same page.
  if (remoteOn) {
    return (
      <div className="space-y-1">
        {status}
        {connected ? null : (
          <p className="text-[11px] text-[var(--color-text-dim)]">
            {t("settings.microphone.phoneUseRemote")}
          </p>
        )}
      </div>
    );
  }
  if (urls.length === 0) return status;

  return (
    <PhoneLinkQr
      idPrefix="settings-microphone"
      urls={urls}
      busy={busy}
      onRenew={onRenew}
      selectClassName={selectClassName}
      status={status}
    />
  );
}
