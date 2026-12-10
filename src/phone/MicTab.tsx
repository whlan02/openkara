import { useEffect, useRef } from "react";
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
import { Card, LevelSlider, PageHeader } from "./parts";

const SEGMENTS = 24;

/**
 * Segmented input meter on a −60…0 dBFS scale: normal singing lights the
 * green half, loud passages reach amber, clipping turns the end red.
 */
function LevelMeter({ live }: { live: boolean }) {
  const { t } = useTranslation();
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let frame = 0;
    const draw = () => {
      const lit = Math.round(micLevel() * SEGMENTS);
      bar.current
        ?.querySelectorAll<HTMLElement>("[data-seg]")
        .forEach((seg, i) => {
          seg.dataset.on = i < lit ? "true" : "false";
        });
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <div
      ref={bar}
      aria-hidden="true"
      title={t("phone.mic.level")}
      className={`flex h-3 gap-[3px] ${live ? "" : "opacity-40"}`}
    >
      {Array.from({ length: SEGMENTS }, (_, i) => {
        const color =
          i >= SEGMENTS - 2
            ? "data-[on=true]:bg-[var(--color-destructive)]"
            : i >= SEGMENTS * 0.7
              ? "data-[on=true]:bg-amber-400"
              : "data-[on=true]:bg-[var(--color-success)]";
        return (
          <span
            key={i}
            data-seg
            data-on="false"
            className={`flex-1 rounded-[2px] bg-[var(--color-border)] transition-colors duration-75 ${color}`}
          />
        );
      })}
    </div>
  );
}

function SingButton() {
  const { t } = useTranslation();
  const phase = useMicCapture((s) => s.phase);
  const message = useMicCapture((s) => s.message);
  const failed = useMicCapture((s) => s.failed);
  const live = phase === "live";
  return (
    <Card className="flex flex-col items-center gap-4 py-7">
      <button
        type="button"
        disabled={phase === "starting"}
        aria-pressed={live}
        onClick={() => (live ? stopSinging() : void startSinging())}
        className={`relative inline-flex size-28 items-center justify-center rounded-full transition-all active:scale-95 disabled:opacity-60 ${
          live
            ? "bg-[var(--color-accent)] text-white shadow-[0_0_0_10px_color-mix(in_srgb,var(--color-accent)_22%,transparent)]"
            : "bg-[var(--color-text)] text-[var(--color-surface)]"
        }`}
      >
        <Mic size={44} />
      </button>
      <div className="text-center">
        <div className="text-[17px] font-semibold">
          {live ? t("phone.mic.stop") : t("phone.mic.sing")}
        </div>
        <p
          role="status"
          className={`mt-1 text-[13px] ${
            failed
              ? "text-[var(--color-destructive)]"
              : "text-[var(--color-text-dim)]"
          }`}
        >
          {message ? t(`phone.mic.message.${message}`) : t("phone.mic.ready")}
        </p>
      </div>
      <div className="w-full px-2">
        <LevelMeter live={live} />
      </div>
    </Card>
  );
}

function Segmented({
  value,
  options,
  onChange,
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex rounded-lg bg-[var(--color-surface)] p-[3px] ring-1 ring-[var(--color-border)]">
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
  const live = useMicCapture((s) => s.phase === "live");
  return (
    <div className="pb-6">
      <PageHeader title={t("phone.tab.mic")} />
      <div className="space-y-3 px-4">
        <SingButton />
        {mic ? (
          <Card className="space-y-4">
            <label className="flex items-center gap-3 text-[14px]">
              <span className="min-w-0 flex-1">
                {t("settings.microphone.enable")}
              </span>
              <Switch
                checked={mic.enabled}
                onCheckedChange={(enabled) => send("mic.enable", { enabled })}
              />
            </label>
            <div className="space-y-2">
              <div className="text-[13px] text-[var(--color-text-dim)]">
                {t("settings.microphone.source")}
              </div>
              <Segmented
                value={mic.source}
                onChange={(source) => send("mic.source", { source })}
                options={[
                  {
                    value: "device",
                    label: t("settings.microphone.sourceDevice"),
                  },
                  { value: "phone", label: t("phone.mic.thisPhone") },
                ]}
              />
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
          </Card>
        ) : null}
        <p className="px-1 text-[12px] leading-relaxed text-[var(--color-text-dim)]">
          {live ? t("phone.mic.keepOpen") : t("settings.microphone.hint")}
        </p>
      </div>
    </div>
  );
}
