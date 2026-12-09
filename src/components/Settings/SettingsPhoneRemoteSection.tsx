import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useBackend } from "@/lib/backend";
import { usePhoneRemoteStore } from "@/runtime/phone-remote/phone-remote-store";
import type { PhoneRemoteState } from "@/types/ipc";
import { PhoneLinkQr } from "./PhoneLinkQr";
import { SettingsSectionCard } from "./SettingsSectionCard";

const POLL_MS = 2000;
const selectClassName =
  "w-full rounded-md border border-[var(--color-border-light)] bg-[var(--color-surface)] px-2 py-1.5 text-[13px] text-[var(--color-text)] focus:border-[var(--color-accent)] focus:outline-none";
const checkboxClassName =
  "h-4 w-4 rounded border-[var(--color-border-light)] bg-[var(--color-surface)] accent-[var(--color-accent)]";

export function SettingsPhoneRemoteSection() {
  const { t } = useTranslation();
  const { phoneRemote } = useBackend();
  const [state, setState] = useState<PhoneRemoteState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const separateAfterDownload = usePhoneRemoteStore(
    (store) => store.separateAfterDownload,
  );

  const apply = useCallback((next: PhoneRemoteState) => {
    setState(next);
    usePhoneRemoteStore.getState().setEnabled(next.enabled);
  }, []);

  useEffect(() => {
    void phoneRemote.getState().then(apply);
  }, [apply, phoneRemote]);

  const enabled = state?.enabled ?? false;
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => {
      void phoneRemote.getState().then(apply);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [apply, enabled, phoneRemote]);

  const run = async (action: () => Promise<PhoneRemoteState>) => {
    setBusy(true);
    setError(null);
    try {
      apply(await action());
    } catch (caught) {
      setError(String((caught as { message?: string })?.message ?? caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsSectionCard
      title={t("settings.phoneRemote.label")}
      description={t("settings.phoneRemote.description")}
    >
      <div className="space-y-4">
        <label className="flex items-center gap-3">
          <input
            type="checkbox"
            checked={enabled}
            disabled={state === null || busy}
            onChange={(event) => {
              const next = event.target.checked;
              void run(() => phoneRemote.setEnabled(next));
            }}
            className={checkboxClassName}
          />
          <span className="text-[13px] text-[var(--color-text)]">
            {t("settings.phoneRemote.enable")}
          </span>
        </label>

        {error ? (
          <p
            role="alert"
            className="text-[11px] text-[var(--color-destructive)]"
          >
            {t("settings.phoneRemote.startFailed", { error })}
          </p>
        ) : null}

        {enabled && state && state.urls.length > 0 ? (
          <PhoneLinkQr
            idPrefix="settings-phone-remote"
            urls={state.urls}
            busy={busy}
            onRenew={() => void run(() => phoneRemote.renewLink())}
            selectClassName={selectClassName}
            status={
              <p
                role="status"
                className="text-[12px] text-[var(--color-text-dim)]"
              >
                {t("settings.phoneRemote.clients", { count: state.clients })}
              </p>
            }
          />
        ) : (
          <p className="text-[12px] text-[var(--color-text-dim)]">
            {t("settings.phoneRemote.off")}
          </p>
        )}

        <label className="flex items-center gap-3 border-t border-[var(--color-border)] pt-4">
          <input
            type="checkbox"
            checked={separateAfterDownload}
            onChange={(event) =>
              usePhoneRemoteStore
                .getState()
                .setSeparateAfterDownload(event.target.checked)
            }
            className={checkboxClassName}
          />
          <span className="text-[13px] text-[var(--color-text)]">
            {t("settings.phoneRemote.separateAfterDownload")}
          </span>
        </label>
      </div>
    </SettingsSectionCard>
  );
}
