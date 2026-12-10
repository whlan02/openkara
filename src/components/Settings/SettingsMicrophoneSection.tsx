import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Switch } from "@/components/ui/switch";
import { useBackend } from "@/lib/backend";
import type { MicrophoneState } from "@/types/ipc";
import { SettingsPhoneMicrophonePanel } from "./SettingsPhoneMicrophonePanel";
import { SettingsSectionCard } from "./SettingsSectionCard";

const LEVELS_DEBOUNCE_MS = 75;
const PHONE_POLL_MS = 2000;
const DEFAULT_DEVICE = "";
const SOURCES = [
  ["device", "settings.microphone.sourceDevice"],
  ["phone", "settings.microphone.sourcePhone"],
] as const;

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
      action={
        <Switch
          size="md"
          aria-label={t("settings.microphone.enable")}
          checked={enabled}
          disabled={state === null || busy}
          onCheckedChange={(next) =>
            void run(() => microphone.setEnabled(next))
          }
        />
      }
    >
      {state?.error ? (
        <p role="alert" className="text-[11px] text-[var(--color-destructive)]">
          {t("settings.microphone.openFailed", { error: state.error })}
        </p>
      ) : null}

      {state && enabled ? (
        <div className="space-y-4">
          <div
            role="group"
            aria-label={t("settings.microphone.source")}
            className="flex gap-1 rounded-lg bg-[var(--color-surface-muted)] p-1"
          >
            {SOURCES.map(([source, label]) => (
              <button
                key={source}
                type="button"
                aria-pressed={state.source === source}
                disabled={busy}
                onClick={() => void run(() => microphone.setSource(source))}
                className={`flex-1 rounded-md py-1.5 text-[12px] font-medium transition-colors ${
                  state.source === source
                    ? "bg-[var(--color-border-light)] text-[var(--color-text)] shadow-sm"
                    : "text-[var(--color-text-dim)] hover:text-[var(--color-text)]"
                }`}
              >
                {t(label)}
              </button>
            ))}
          </div>

          {state.source === "phone" ? (
            <SettingsPhoneMicrophonePanel
              state={state}
              busy={busy}
              selectClassName={selectClassName}
              onRenew={() => void run(() => microphone.renewPhoneLink())}
            />
          ) : (
            <select
              id="settings-microphone-device"
              aria-label={t("settings.microphone.device")}
              className={selectClassName}
              value={state.device_id ?? DEFAULT_DEVICE}
              disabled={busy}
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
              {state.devices.map((device) => (
                <option key={device.id} value={device.id}>
                  {device.name}
                </option>
              ))}
            </select>
          )}

          <div className="space-y-2">
            <LevelSlider
              id="settings-microphone-gain"
              label={t("settings.microphone.volume")}
              value={draft.gain}
              max={maxGain}
              onChange={(gain) => update({ gain })}
              onCommit={flush}
            />
            <LevelSlider
              id="settings-microphone-reverb"
              label={t("settings.microphone.reverb")}
              value={draft.reverb}
              max={1}
              onChange={(reverb) => update({ reverb })}
              onCommit={flush}
            />
          </div>

          <div className="flex items-center justify-between gap-4 border-t border-[var(--color-border)] pt-3">
            <div className="min-w-0 space-y-0.5">
              <p className="text-[13px] text-[var(--color-text)]">
                {t("settings.microphone.popFilter")}
              </p>
              <p className="text-[11px] text-[var(--color-text-dim)]">
                {t("settings.microphone.popFilterHint")}
              </p>
            </div>
            <Switch
              size="md"
              aria-label={t("settings.microphone.popFilter")}
              checked={state.pop_filter}
              disabled={busy}
              onCheckedChange={(next) =>
                void run(() => microphone.setPopFilter(next))
              }
            />
          </div>

          {state.exclusive_supported ? (
            <div className="flex items-center justify-between gap-4 border-t border-[var(--color-border)] pt-3">
              <div className="min-w-0 space-y-0.5">
                <p className="text-[13px] text-[var(--color-text)]">
                  {t("settings.microphone.exclusive")}
                </p>
                <p className="text-[11px] text-[var(--color-text-dim)]">
                  {t("settings.microphone.exclusiveHint")}
                </p>
              </div>
              <Switch
                size="md"
                aria-label={t("settings.microphone.exclusive")}
                checked={state.exclusive}
                disabled={busy}
                onCheckedChange={(next) =>
                  void run(() => microphone.setExclusive(next))
                }
              />
            </div>
          ) : null}
        </div>
      ) : null}
    </SettingsSectionCard>
  );
}

interface LevelSliderProps {
  id: string;
  label: string;
  value: number;
  max: number;
  onChange: (value: number) => void;
  onCommit: () => void;
}

function LevelSlider({
  id,
  label,
  value,
  max,
  onChange,
  onCommit,
}: LevelSliderProps) {
  return (
    <div className="flex items-center gap-3">
      <label
        htmlFor={id}
        className="w-20 shrink-0 text-[12px] text-[var(--color-text-dim)]"
      >
        {label}
      </label>
      <input
        id={id}
        type="range"
        min={0}
        max={max}
        step={0.01}
        value={value}
        aria-label={label}
        onChange={(event) => onChange(parseFloat(event.target.value))}
        onPointerUp={onCommit}
        onKeyUp={onCommit}
        className="min-w-0 flex-1 accent-[var(--color-accent)]"
      />
      <span className="w-10 shrink-0 text-right text-[11px] tabular-nums text-[var(--color-text-dim)]">
        {Math.round(value * 100)}%
      </span>
    </div>
  );
}
