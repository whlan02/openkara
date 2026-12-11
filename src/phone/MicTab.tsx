import { useEffect, useRef, useState } from "react";
import { Mic, Volume2, Waves } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Switch } from "@/components/ui/switch";
import { send, useConnection } from "./connection";
import {
  micLevel,
  startSinging,
  stopSinging,
  useMicCapture,
} from "./mic-capture";
import { Card, LevelSlider } from "./parts";

/**
 * The mic button with the input level drawn around it: the two halos grow with
 * loudness, turn amber when loud and red near clipping.
 */
function MicButton({
  live,
  metered,
  busy,
  label,
  onToggle,
}: {
  live: boolean;
  /** The level is this phone's own, so there is something to draw. */
  metered: boolean;
  busy: boolean;
  label: string;
  onToggle: () => void;
}) {
  const inner = useRef<HTMLSpanElement>(null);
  const outer = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let frame = 0;
    const draw = () => {
      const level = metered ? micLevel() : 0;
      const color =
        level > 0.92
          ? "var(--color-destructive)"
          : level > 0.7
            ? "#fbbf24"
            : "var(--color-accent)";
      for (const [halo, reach] of [
        [inner.current, 0.34],
        [outer.current, 0.68],
      ] as const) {
        if (!halo) continue;
        halo.style.transform = `scale(${1 + level * reach})`;
        halo.style.backgroundColor = color;
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [metered]);
  const halo = `absolute size-36 rounded-full ${live ? "" : "invisible"}`;
  return (
    <div className="relative flex size-60 items-center justify-center">
      <span ref={outer} aria-hidden="true" className={`${halo} opacity-15`} />
      <span ref={inner} aria-hidden="true" className={`${halo} opacity-30`} />
      <button
        type="button"
        disabled={busy}
        aria-label={label}
        aria-pressed={live}
        onClick={onToggle}
        className={`relative inline-flex size-36 items-center justify-center rounded-full transition-transform active:scale-95 disabled:opacity-60 ${
          live
            ? "bg-[var(--color-accent)] text-white"
            : "bg-[var(--color-text)] text-[var(--color-surface)]"
        }`}
      >
        <Mic size={60} />
      </button>
    </div>
  );
}

function Segmented({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex rounded-lg bg-[var(--color-surface)] p-[3px] ring-1 ring-[var(--color-border)]"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={`h-8 flex-1 rounded-md text-[13px] font-medium ${
            value === option.value
              ? "bg-[var(--color-surface-muted)] text-[var(--color-text)] ring-1 ring-[var(--color-border-light)]"
              : "text-[var(--color-text-dim)]"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function MicTab() {
  const { t } = useTranslation();
  const mic = useConnection((s) => s.state?.microphone ?? null);
  const phase = useMicCapture((s) => s.phase);
  const message = useMicCapture((s) => s.message);
  const failed = useMicCapture((s) => s.failed);
  const singing = phase === "live";
  const [choice, setChoice] = useState<"device" | "phone" | null>(null);
  // The computer starts out on its own mic; the phone page offers itself first
  // unless that mic is already on.
  const source =
    phase !== "idle"
      ? "phone"
      : (choice ??
        (mic?.enabled && mic.source === "device" ? "device" : "phone"));
  const onComputer = source === "device";
  const live = onComputer ? !!mic?.enabled && mic.source === "device" : singing;

  const toggle = () => {
    if (!onComputer) {
      if (singing) stopSinging();
      else void startSinging();
      return;
    }
    if (live) {
      send("mic.enable", { enabled: false });
    } else {
      send("mic.source", { source: "device" });
      send("mic.enable", { enabled: true });
    }
  };
  const pick = (next: string) => {
    const picked = next === "device" ? "device" : "phone";
    if (picked === "device" && phase !== "idle") stopSinging();
    setChoice(picked);
    send("mic.source", { source: picked });
  };

  const title = live ? t("phone.mic.singing") : t("phone.mic.start");
  const status =
    !onComputer && message && message !== "live" && message !== "stopped"
      ? t(`phone.mic.message.${message}`)
      : live
        ? t("phone.mic.tapStop")
        : t("settings.microphone.hint");

  return (
    <div className="flex min-h-full flex-col px-4 pb-3 pt-4">
      <div className="flex flex-1 flex-col items-center justify-center gap-5">
        <MicButton
          live={live}
          metered={singing && !onComputer}
          busy={phase === "starting"}
          label={
            onComputer
              ? t("settings.microphone.enable")
              : singing
                ? t("phone.mic.stop")
                : t("phone.mic.sing")
          }
          onToggle={toggle}
        />
        <div className="text-center">
          <div className="text-2xl font-semibold">{title}</div>
          <p
            role="status"
            className={`mt-1.5 text-[14px] ${
              failed && !onComputer
                ? "text-[var(--color-destructive)]"
                : "text-[var(--color-text-dim)]"
            }`}
          >
            {status}
          </p>
          {singing ? (
            <p className="mt-1 text-[12px] text-[var(--color-text-dim)]">
              {t("phone.mic.keepOpen")}
            </p>
          ) : null}
        </div>
      </div>
      {mic ? (
        <Card className="space-y-4">
          <Segmented
            label={t("settings.microphone.source")}
            value={source}
            onChange={pick}
            options={[
              { value: "phone", label: t("phone.mic.thisPhone") },
              {
                value: "device",
                label: t("settings.microphone.sourceDevice"),
              },
            ]}
          />
          {onComputer ? (
            <label className="flex items-center gap-3 text-[13px]">
              <span className="shrink-0 text-[var(--color-text-dim)]">
                {t("settings.microphone.device")}
              </span>
              <select
                value={mic.deviceId ?? ""}
                onChange={(event) =>
                  send("mic.device", { deviceId: event.target.value })
                }
                className="h-9 min-w-0 flex-1 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-2"
              >
                <option value="">
                  {t("settings.microphone.systemDefault")}
                </option>
                {mic.devices.map((device) => (
                  <option key={device.id} value={device.id}>
                    {device.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <div
            role="group"
            aria-label={t("phone.mic.reverbPresets")}
            className="flex gap-2"
          >
            {(
              [
                { reverb: 0, label: t("phone.mic.reverbDry") },
                { reverb: 0.35, label: t("phone.mic.reverbKtv") },
                { reverb: 0.7, label: t("phone.mic.reverbConcert") },
              ] as const
            ).map((preset) => {
              const active = Math.abs(mic.reverb - preset.reverb) < 0.02;
              return (
                <button
                  key={preset.reverb}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    send("mic.levels", {
                      gain: mic.gain,
                      reverb: preset.reverb,
                    })
                  }
                  className={`h-9 flex-1 rounded-[10px] text-[13px] font-medium ${
                    active
                      ? "bg-[var(--color-accent)] text-white"
                      : "bg-[var(--color-surface)] text-[var(--color-text)]"
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
          <LevelSlider
            icon={<Volume2 />}
            label={t("settings.microphone.volume")}
            value={mic.gain}
            max={mic.maxGain}
            format={(gain) => `${Math.round(gain * 100)}%`}
            onChange={(gain) =>
              send("mic.levels", { gain, reverb: mic.reverb })
            }
          />
          <LevelSlider
            icon={<Waves />}
            label={t("settings.microphone.reverb")}
            value={mic.reverb}
            onChange={(reverb) =>
              send("mic.levels", { gain: mic.gain, reverb })
            }
          />
          <div className="flex items-center gap-3 border-t border-[var(--color-border)] pt-3.5">
            <span className="min-w-0 flex-1">
              <span className="block text-[14px]">
                {t("settings.microphone.popFilter")}
              </span>
              <span className="mt-0.5 block text-[12px] text-[var(--color-text-dim)]">
                {t("settings.microphone.popFilterHint")}
              </span>
            </span>
            <Switch
              size="lg"
              aria-label={t("settings.microphone.popFilter")}
              checked={mic.popFilter}
              onCheckedChange={(enabled) => send("mic.popFilter", { enabled })}
            />
          </div>
          {mic.exclusiveSupported ? (
            <div className="flex items-center gap-3 border-t border-[var(--color-border)] pt-3.5">
              <span className="min-w-0 flex-1">
                <span className="block text-[14px]">
                  {t("settings.microphone.exclusive")}
                </span>
                <span className="mt-0.5 block text-[12px] text-[var(--color-text-dim)]">
                  {t("settings.microphone.exclusiveHint")}
                </span>
              </span>
              <Switch
                size="lg"
                aria-label={t("settings.microphone.exclusive")}
                checked={mic.exclusive}
                onCheckedChange={(enabled) =>
                  send("mic.exclusive", { enabled })
                }
              />
            </div>
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}
