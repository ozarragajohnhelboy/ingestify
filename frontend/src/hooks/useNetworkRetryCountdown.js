import { useCallback, useEffect, useRef, useState } from "react";
import { RAW_UPLOAD_NETWORK_RETRY_WAIT_MS } from "../lib/uploadTimeouts.js";

const COUNTDOWN_TICK_MS = 1000;

/**
 * One-shot countdown shown after a network outage before manual Retry is enabled.
 * Calling activate() again while active does not reset the timer.
 * syncRemaining() realigns the display to an external retry-window clock.
 */
export function useNetworkRetryCountdown(
  durationMs = RAW_UPLOAD_NETWORK_RETRY_WAIT_MS,
) {
  const startedAtRef = useRef(null);
  const [active, setActive] = useState(false);
  const [remainingMs, setRemainingMs] = useState(null);
  const [retryReady, setRetryReady] = useState(false);

  const activate = useCallback(() => {
    if (startedAtRef.current != null) {
      setActive(true);
      return;
    }
    startedAtRef.current = Date.now();
    setActive(true);
    setRemainingMs(durationMs);
    setRetryReady(false);
  }, [durationMs]);

  const syncRemaining = useCallback(
    (nextRemainingMs) => {
      const rem = Math.max(0, Number(nextRemainingMs) || 0);
      startedAtRef.current = Date.now() - (durationMs - rem);
      setActive(true);
      setRemainingMs(rem);
      setRetryReady(rem <= 0);
    },
    [durationMs],
  );

  const clear = useCallback(() => {
    startedAtRef.current = null;
    setActive(false);
    setRemainingMs(null);
    setRetryReady(false);
  }, []);

  useEffect(() => {
    if (!active) return undefined;

    const tick = () => {
      const startedAt = startedAtRef.current;
      if (startedAt == null) return;
      const remaining = Math.max(0, durationMs - (Date.now() - startedAt));
      setRemainingMs(remaining);
      setRetryReady(remaining <= 0);
    };

    tick();
    const timer = window.setInterval(tick, COUNTDOWN_TICK_MS);
    return () => window.clearInterval(timer);
  }, [active, durationMs]);

  return {
    active,
    remainingMs,
    retryReady,
    activate,
    syncRemaining,
    clear,
  };
}
