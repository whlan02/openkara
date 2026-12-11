import { useEffect, useState } from "react";

/** Re-renders a few times a second while something plays. */
export function useClock(running: boolean) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setTick((tick) => tick + 1), 250);
    return () => clearInterval(timer);
  }, [running]);
}
