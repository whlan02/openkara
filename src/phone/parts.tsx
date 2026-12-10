import { useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";

const SEND_EVERY_MS = 120;

/** Page title row, the same scale as the desktop views. */
export function PageHeader({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <header className="flex min-h-9 items-center gap-3 px-4 pb-3 pt-4">
      <h1 className="min-w-0 truncate text-2xl font-semibold tracking-tight">
        {title}
      </h1>
      <div className="ml-auto flex shrink-0 items-center gap-1">{children}</div>
    </header>
  );
}

export function Card({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface-muted)] p-4 ${className}`}
    >
      {children}
    </section>
  );
}

/**
 * A level slider that follows the finger locally and sends at most every
 * {@link SEND_EVERY_MS}, so the snapshot echo never makes the thumb jump.
 */
export function LevelSlider({
  icon,
  label,
  value,
  max = 1,
  disabled,
  format = (level) => `${Math.round((level / max) * 100)}%`,
  onChange,
}: {
  icon?: ReactNode;
  label: string;
  value: number;
  max?: number;
  disabled?: boolean;
  format?: (value: number) => string;
  onChange: (value: number) => void;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  const lastSent = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shown = draft ?? value;

  const push = (next: number, at: number | null) => {
    if (timer.current) clearTimeout(timer.current);
    const wait = at === null ? 0 : SEND_EVERY_MS - (at - lastSent.current);
    if (wait <= 0) {
      if (at !== null) lastSent.current = at;
      onChange(next);
    } else {
      timer.current = setTimeout(() => push(next, null), wait);
    }
  };

  useEffect(() => {
    if (draft === null) return;
    const release = () => {
      push(draft, null);
      setTimeout(() => setDraft(null), 400);
    };
    window.addEventListener("pointerup", release, { once: true });
    window.addEventListener("touchend", release, { once: true });
    return () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("touchend", release);
    };
  });

  return (
    <label className="flex items-center gap-3">
      {icon ? (
        <span className="flex size-5 shrink-0 items-center justify-center text-[var(--color-text-dim)] [&_svg]:size-[18px]">
          {icon}
        </span>
      ) : null}
      <span className="w-16 shrink-0 text-[13px] text-[var(--color-text-dim)]">
        {label}
      </span>
      <input
        type="range"
        min={0}
        max={1000}
        value={Math.round((shown / max) * 1000)}
        disabled={disabled}
        aria-label={label}
        aria-valuetext={format(shown)}
        onChange={(event) => {
          const next = (Number(event.target.value) / 1000) * max;
          setDraft(next);
          push(next, event.timeStamp);
        }}
        className="native-slider min-w-0 flex-1"
      />
      <span className="w-11 shrink-0 text-right text-[12px] tabular-nums text-[var(--color-text-dim)]">
        {format(shown)}
      </span>
    </label>
  );
}

export function ProgressRing({
  percent,
  label,
  dim,
}: {
  percent: number | null;
  label: string;
  dim?: boolean;
}) {
  const radius = 9;
  const circumference = 2 * Math.PI * radius;
  const known = percent !== null;
  return (
    <span
      role="progressbar"
      aria-label={label}
      aria-valuenow={known ? percent : undefined}
      className={`relative inline-flex size-7 items-center justify-center ${dim ? "opacity-50" : ""}`}
    >
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        className={`size-7 -rotate-90 ${known ? "" : "animate-spin"}`}
      >
        <circle
          cx="12"
          cy="12"
          r={radius}
          fill="none"
          strokeWidth="2.5"
          className="stroke-[var(--color-border-light)]"
        />
        <circle
          cx="12"
          cy="12"
          r={radius}
          fill="none"
          strokeWidth="2.5"
          strokeLinecap="round"
          className="stroke-[var(--color-accent)]"
          strokeDasharray={circumference}
          strokeDashoffset={
            known ? circumference * (1 - percent / 100) : circumference * 0.7
          }
        />
      </svg>
    </span>
  );
}

export interface SheetAction {
  label: string;
  icon: ReactNode;
  destructive?: boolean;
  onSelect: () => void;
}

/** Bottom action sheet, the phone's version of a context menu. */
export function ActionSheet({
  title,
  subtitle,
  actions,
  onClose,
}: {
  title: string;
  subtitle?: string;
  actions: SheetAction[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end">
      <button
        type="button"
        aria-label={t("common.close")}
        className="absolute inset-0 bg-black/60"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-label={title}
        className="relative rounded-t-2xl border-t border-[var(--color-border)] bg-[var(--color-surface-muted)] px-2 pb-[max(env(safe-area-inset-bottom),12px)] pt-2"
      >
        <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-[var(--color-border-light)]" />
        <div className="flex items-center gap-3 px-3 pb-2">
          <div className="min-w-0 flex-1">
            <div className="truncate text-[15px] font-semibold">{title}</div>
            {subtitle ? (
              <div className="truncate text-[12px] text-[var(--color-text-dim)]">
                {subtitle}
              </div>
            ) : null}
          </div>
          <button
            type="button"
            aria-label={t("common.close")}
            onClick={onClose}
            className="inline-flex size-8 items-center justify-center rounded-full text-[var(--color-text-dim)] active:bg-[var(--color-ghost-hover)]"
          >
            <X size={18} />
          </button>
        </div>
        {actions.map((action) => (
          <button
            key={action.label}
            type="button"
            onClick={() => {
              onClose();
              action.onSelect();
            }}
            className={`flex h-12 w-full items-center gap-3.5 rounded-xl px-3 text-left text-[15px] active:bg-[var(--color-ghost-hover)] [&_svg]:size-5 ${
              action.destructive
                ? "text-[var(--color-destructive)]"
                : "text-[var(--color-text)]"
            }`}
          >
            <span className="text-current opacity-80">{action.icon}</span>
            {action.label}
          </button>
        ))}
      </div>
    </div>
  );
}
