import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { useTranslation } from "react-i18next";
import {
  ACTIVE_BRIGHT_ALPHA,
  ACTIVE_DARK_ALPHA,
  KaraokeFillController,
} from "@/components/Lyrics/karaoke-fill";
import {
  displayWordText,
  wordTokenGap,
} from "@/components/Lyrics/lyric-line-typography";
import type { PhoneRemoteState } from "@/types/phone-remote";
import { currentPositionMs, send, useConnection } from "./connection";
import { useClock } from "./use-clock";

const FOLLOW_PAUSE_MS = 4000;

type RemoteLine = NonNullable<PhoneRemoteState["lyrics"]>["lines"][number];
type WordTiming = readonly [number, number, string];

function lineWords(line: RemoteLine): readonly WordTiming[] | null {
  const words = line[2];
  if (!words || words.length === 0) return null;
  return words;
}

function LineText({
  text,
  words,
  fill,
  offsetMs,
  playing,
  snapshotPositionMs,
}: {
  text: string;
  words: readonly WordTiming[] | null;
  fill: boolean;
  offsetMs: number;
  playing: boolean;
  snapshotPositionMs: number;
}) {
  const lineRef = useRef<HTMLSpanElement>(null);
  const wordElsRef = useRef<HTMLElement[]>([]);
  const karaokeRef = useRef<KaraokeFillController | null>(null);

  useEffect(() => {
    if (!fill || !words) {
      karaokeRef.current?.deactivateLine();
      return;
    }
    if (!karaokeRef.current) {
      karaokeRef.current = new KaraokeFillController();
    }
    const container = lineRef.current;
    const wordEls = wordElsRef.current.slice(0, words.length);
    if (
      !(container instanceof HTMLElement) ||
      wordEls.length !== words.length
    ) {
      return;
    }
    karaokeRef.current.activateLine(
      container,
      words.map(([time_ms, end_ms]) => ({ time_ms, end_ms })),
      wordEls,
    );
    const apply = () => {
      karaokeRef.current?.update(currentPositionMs() - offsetMs, playing);
    };
    apply();
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      apply();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      karaokeRef.current?.deactivateLine();
    };
  }, [fill, offsetMs, playing, words]);

  useEffect(() => {
    if (!fill || playing) return;
    karaokeRef.current?.update(currentPositionMs() - offsetMs, false);
  }, [fill, offsetMs, playing, snapshotPositionMs, words]);

  useEffect(
    () => () => {
      karaokeRef.current?.destroy();
      karaokeRef.current = null;
    },
    [],
  );

  if (!words) {
    return <>{text || "♪"}</>;
  }

  return (
    <span
      ref={lineRef}
      data-karaoke-line={fill ? "true" : undefined}
      className="min-w-0 break-words"
      style={
        fill
          ? ({
              "--bright-mask-alpha": String(ACTIVE_BRIGHT_ALPHA),
              "--dark-mask-alpha": String(ACTIVE_DARK_ALPHA),
            } as CSSProperties)
          : undefined
      }
    >
      {words.map(([timeMs, endMs, wordText], idx) => {
        const gap = wordTokenGap(wordText, words[idx + 1]?.[2]);
        const glyph = displayWordText(wordText);
        return (
          <span key={`${timeMs}-${endMs}-${idx}`}>
            <span
              ref={(el) => {
                if (el) wordElsRef.current[idx] = el;
              }}
              data-karaoke-fill={fill ? "true" : undefined}
              className="relative inline-block"
            >
              {glyph}
            </span>
            {gap}
          </span>
        );
      })}
    </span>
  );
}

export function Lyrics() {
  const { t } = useTranslation();
  const lyrics = useConnection((s) => s.state?.lyrics ?? null);
  const playing = useConnection((s) => !!s.state?.now?.playing);
  const snapshotPositionMs = useConnection(
    (s) => s.state?.now?.positionMs ?? 0,
  );
  const list = useRef<HTMLDivElement>(null);
  const pauseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [followPaused, setFollowPaused] = useState(false);
  useClock(playing);
  const offsetMs = lyrics?.offsetMs ?? 0;
  const position = currentPositionMs() - offsetMs;
  const lines = lyrics?.lines ?? [];
  let current = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i][0] <= position) current = i;
    else break;
  }

  const resumeFollow = useCallback(() => {
    if (pauseTimer.current) {
      clearTimeout(pauseTimer.current);
      pauseTimer.current = null;
    }
    setFollowPaused(false);
  }, []);

  const pauseFollow = useCallback(() => {
    if (pauseTimer.current) clearTimeout(pauseTimer.current);
    pauseTimer.current = setTimeout(() => {
      pauseTimer.current = null;
      setFollowPaused(false);
    }, FOLLOW_PAUSE_MS);
    setFollowPaused(true);
  }, []);

  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY === 0 && event.deltaX === 0) return;
      pauseFollow();
    };
    const onTouchMove = () => {
      pauseFollow();
    };
    el.addEventListener("wheel", onWheel, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: true });
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchmove", onTouchMove);
    };
  }, [lines.length, pauseFollow]);

  useEffect(
    () => () => {
      if (pauseTimer.current) clearTimeout(pauseTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (followPaused) return;
    list.current
      ?.querySelector(`[data-line="${current}"]`)
      ?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [current, followPaused, lyrics?.showRomanized, lyrics?.fontStep]);

  const size = 16 + (lyrics?.fontStep ?? 0) * 2;
  if (lines.length === 0) {
    return (
      <p className="flex flex-1 items-center justify-center text-[var(--color-text-dim)]">
        {t("lyrics.noLyrics")}
      </p>
    );
  }
  return (
    <div
      ref={list}
      className="min-h-0 flex-1 overflow-y-auto py-[18vh] text-center [mask-image:linear-gradient(transparent,#000_20%,#000_80%,transparent)] [scrollbar-width:none]"
    >
      {lines.map((line, index) => {
        const [time, text] = line;
        const words = lineWords(line);
        const visible =
          text.trim() ||
          (words
            ?.map((word) => word[2])
            .join(" ")
            .trim() ??
            "");
        return (
          <button
            key={`${time}-${index}`}
            type="button"
            data-line={index}
            aria-label={
              visible ? undefined : t("player.seekToLine", { index: index + 1 })
            }
            onClick={() => {
              resumeFollow();
              send("player.seek", { ms: Math.max(0, time + offsetMs) });
            }}
            style={{ fontSize: index === current ? size + 4 : size }}
            className={`w-full appearance-none border-0 bg-transparent px-2 py-1.5 text-center transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus-ring)] ${
              index === current
                ? "font-semibold text-[var(--color-text)]"
                : "text-[var(--color-text-dim)] opacity-60"
            }`}
          >
            <LineText
              text={text}
              words={words}
              fill={index === current && words !== null}
              offsetMs={offsetMs}
              playing={playing}
              snapshotPositionMs={snapshotPositionMs}
            />
            {lyrics?.roman[index] ? (
              <span className="block text-[0.72em] font-normal opacity-75">
                {lyrics.roman[index]}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
