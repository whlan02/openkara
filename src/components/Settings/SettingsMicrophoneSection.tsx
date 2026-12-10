import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useBackend } from "@/lib/backend";
import type { MicrophoneState, MicSource } from "@/types/ipc";
import { SettingsPhoneMicrophonePanel } from "./SettingsPhoneMicrophonePanel";
import { SettingsSectionCard } from "./SettingsSectionCard";

const LEVELS_DEBOUNCE_MS = 75;
const PHONE_POLL_MS = 2000;
const DEFAULT_DEVICE = "";

const selectClassName =
  "w-full rounded-md border border-[var(--color-border-light)] bg-[var(--color-surface)] px-2 py-1.5 text-[13px] text-[var(--color-text)] focus:border-[var(--color-accent)] focus:outline-none";

interface Levels {
  gain: number;
  reverb: number;
}

function useMicrophoneState() {
  const { microphone } = useBackend();
  const [state, setState] = useState<MicrophoneState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void microphone.getState().then((next) => {
      if (!cancelled) {
        setState(next);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [microphone]);

  const run = useCallback(async (action: () => Promise<MicrophoneState>) => {
    setBusy(true);
    try {
      setState(await action());
    } finally {
      setBusy(false);
    }
  }, []);

  const polling = state?.enabled === true && state.source === "phone";
  useEffect(() => {
    if (!polling) {
      return;
    }
    const timer = setInterval(() => {
      void microphone.getState().then(setState);
    }, PHONE_POLL_MS);
    return () => clearInterval(timer);
  }, [microphone, polling]);

  return { microphone, state, setState, busy, run };
}

function useDebouncedLevels(
  state: MicrophoneState | null,
  commit: (levels: Levels) => void,
) {
  const [draft, setDraft] = useState<Levels>({ gain: 1, reverb: 0.3 });
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef<Levels | null>(null);
  const commitRef = useRef(commit);
  commitRef.current = commit;

  useEffect(() => {
    if (state && pendingRef.current === null) {
      setDraft({ gain: state.gain, reverb: state.reverb });
    }
  }, [state]);

  const flush = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (pending) {
      commitRef.current(pending);
    }
  }, []);

  useEffect(() => () => flush(), [flush]);

  const update = (patch: Partial<Levels>) => {
    setDraft((previous) => {
      const next = { ...previous, ...patch };
      pendingRef.current = next;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(flush, LEVELS_DEBOUNCE_MS);
      return next;
    });
  };

  return { draft, update, flush };
}

export function SettingsMicrophoneSection() {
  const { t } = useTranslation();
  const { microphone, state, setState, busy, run } = useMicrophoneState();
  const { draft, update, flush } = useDebouncedLevels(state, (levels) => {
    void microphone.setLevels(levels.gain, levels.reverb).then(setState);
  });

  const enabled = state?.enabled ?? false;
  const maxGain = state?.max_gain ?? 4;

  return (
    <SettingsSectionCard
      title={t("settings.microphone.label")}
      description={t("settings.microphone.description")}
    >
      <div className="space-y-4">
        <label className="flex items-center gap-3">
          <input
            type="checkbox"
            checked={enabled}
            disabled={state === null || busy}
            onChange={(event) => {
              const next = event.target.checked;
              void run(() => microphone.setEnabled(next));
            }}
            className="h-4 w-4 rounded border-[var(--color-border-light)] bg-[var(--color-surface)] accent-[var(--color-accent)]"
          />
          <span className="text-[13px] text-[var(--color-text)]">
            {t("settings.microphone.enable")}
          </span>
        </label>

        {state?.error ? (
          <p
            role="alert"
            className="text-[11px] text-[var(--color-destructive)]"
          >
            {t("settings.microphone.openFailed", { error: state.error })}
          </p>
        ) : enabled &&
          state?.source === "device" &&
          state.active_device_name ? (
          <p className="text-[11px] text-[var(--color-text-dim)]">
            {t("settings.microphone.active", {
              device: state.active_device_name,
            })}
          </p>
        ) : null}

        <div className="space-y-2 border-t border-[var(--color-border)] pt-4">
          <label
            htmlFor="settings-microphone-source"
            className="text-[12px] font-medium text-[var(--color-text-dim)]"
          >
            {t("settings.microphone.source")}
          </label>
          <select
            id="settings-microphone-source"
            className={selectClassName}
            value={state?.source ?? "device"}
            disabled={state === null || busy}
            onChange={(event) => {
              const value = event.target.value as MicSource;
              void run(() => microphone.setSource(value));
            }}
          >
            <option value="device">
              {t("settings.microphone.sourceDevice")}
            </option>
            <option value="phone">
              {t("settings.microphone.sourcePhone")}
            </option>
          </select>
        </div>

        {state?.source === "phone" ? (
          <SettingsPhoneMicrophonePanel
            state={state}
            busy={busy}
            selectClassName={selectClassName}
            onRenew={() => void run(() => microphone.renewPhoneLink())}
          />
        ) : (
          <div className="space-y-2">
            <label
              htmlFor="settings-microphone-device"
              className="text-[12px] font-medium text-[var(--color-text-dim)]"
            >
              {t("settings.microphone.device")}
            </label>
            <select
              id="settings-microphone-device"
              className={selectClassName}
              value={state?.device_id ?? DEFAULT_DEVICE}
              disabled={state === null || busy}
              onChange={(event) => {
                const value = event.target.value;
                void run(() =>
                  microphone.setDevice(value === DEFAULT_DEVICE ? null : value),
                );
              }}
            >
              <option value={DEFAULT_DEVICE}>
                {t("settings.microphone.systemDefault")}
              </option>
              {state?.devices.map((device) => (
                <option key={device.id} value={device.id}>
                  {device.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <LevelSlider
          id="settings-microphone-gain"
          label={t("settings.microphone.volume")}
          value={draft.gain}
          max={maxGain}
          disabled={state === null}
          onChange={(gain) => update({ gain })}
          onCommit={flush}
        />
        <LevelSlider
          id="settings-microphone-reverb"
          label={t("settings.microphone.reverb")}
          value={draft.reverb}
          max={1}
          disabled={state === null}
          onChange={(reverb) => update({ reverb })}
          onCommit={flush}
        />

        {state?.exclusive_supported ? (
          <div className="space-y-1">
            <label className="flex items-center gap-3">
              <input
                type="checkbox"
                checked={state.exclusive}
                disabled={busy}
                onChange={(event) => {
                  const next = event.target.checked;
                  void run(() => microphone.setExclusive(next));
                }}
                className="h-4 w-4 rounded border-[var(--color-border-light)] bg-[var(--color-surface)] accent-[var(--color-accent)]"
              />
              <span className="text-[13px] text-[var(--color-text)]">
                {t("settings.microphone.exclusive")}
              </span>
            </label>
            <p className="text-[11px] text-[var(--color-text-dim)]">
              {t("settings.microphone.exclusiveHint")}
            </p>
          </div>
        ) : null}

        <p className="text-[11px] text-[var(--color-text-dim)]">
          {t("settings.microphone.hint")}
        </p>
      </div>
    </SettingsSectionCard>
  );
}

interface LevelSliderProps {
  id: string;
  label: string;
  value: number;
  max: number;
  disabled: boolean;
  onChange: (value: number) => void;
  onCommit: () => void;
}

function LevelSlider({
  id,
  label,
  value,
  max,
  disabled,
  onChange,
  onCommit,
}: LevelSliderProps) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <label
          htmlFor={id}
          className="text-[12px] font-medium text-[var(--color-text-dim)]"
        >
          {label}
        </label>
        <span className="text-[11px] tabular-nums text-[var(--color-text-dim)]">
          {Math.round(value * 100)}%
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={0}
        max={max}
        step={0.01}
        value={value}
        aria-label={label}
        disabled={disabled}
        onChange={(event) => onChange(parseFloat(event.target.value))}
        onPointerUp={onCommit}
        onKeyUp={onCommit}
        className="w-full accent-[var(--color-accent)]"
      />
    </div>
  );
}
