import { useCallback, useEffect, useReducer, useState } from "react";
import { browserReportsOnline, probeUploadConnectivity } from "../lib/connectivityProbe.js";

const CONNECTIVITY_POLL_MS = 2000;
const RECONNECT_SUCCESSES_REQUIRED = 2;

const INITIAL_STATE = {
  interruptionActive: false,
  connectivityOk: true,
  consecutiveSuccesses: 0,
};

export function networkGateReducer(state, action) {
  switch (action.type) {
    case "mark_interruption":
      return {
        interruptionActive: true,
        connectivityOk: false,
        consecutiveSuccesses: 0,
      };
    case "clear_interruption":
      return INITIAL_STATE;
    case "connectivity_result":
      if (!state.interruptionActive) return state;
      if (!action.ok) {
        return { ...state, connectivityOk: false, consecutiveSuccesses: 0 };
      }
      {
        const consecutiveSuccesses = state.consecutiveSuccesses + 1;
        return {
          ...state,
          consecutiveSuccesses,
          connectivityOk: consecutiveSuccesses >= RECONNECT_SUCCESSES_REQUIRED,
        };
      }
    default:
      return state;
  }
}

export { INITIAL_STATE };

/**
 * Blocks raw uploads after a network interruption until the app backend is
 * reachable again. `markNetworkInterruption` atomically disables upload in
 * the same render.
 */
export function useRawUploadNetworkGate(enabled = true) {
  const [state, dispatch] = useReducer(networkGateReducer, INITIAL_STATE);
  const [browserOnline, setBrowserOnline] = useState(browserReportsOnline);

  const markNetworkInterruption = useCallback(() => {
    dispatch({ type: "mark_interruption" });
  }, []);

  const clearNetworkInterruption = useCallback(() => {
    dispatch({ type: "clear_interruption" });
  }, []);

  useEffect(() => {
    const syncBrowserOnline = () => setBrowserOnline(browserReportsOnline());
    syncBrowserOnline();
    window.addEventListener("online", syncBrowserOnline);
    window.addEventListener("offline", syncBrowserOnline);
    return () => {
      window.removeEventListener("online", syncBrowserOnline);
      window.removeEventListener("offline", syncBrowserOnline);
    };
  }, []);

  useEffect(() => {
    if (!enabled || !state.interruptionActive) return;
    if (state.connectivityOk && browserOnline) {
      clearNetworkInterruption();
    }
  }, [
    enabled,
    state.interruptionActive,
    state.connectivityOk,
    browserOnline,
    clearNetworkInterruption,
  ]);

  useEffect(() => {
    if (!enabled || !state.interruptionActive) return undefined;

    let cancelled = false;
    let probing = false;

    const report = (ok) => {
      if (!cancelled) dispatch({ type: "connectivity_result", ok });
    };

    const poll = async () => {
      if (cancelled || probing) return;
      if (!browserReportsOnline()) {
        report(false);
        return;
      }
      probing = true;
      try {
        const ok = await probeUploadConnectivity(1500);
        report(ok);
      } finally {
        probing = false;
      }
    };

    void poll();
    const timer = window.setInterval(() => {
      void poll();
    }, CONNECTIVITY_POLL_MS);
    const onOffline = () => report(false);
    const onOnline = () => void poll();
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, [enabled, state.interruptionActive]);

  const uploadOnlineReady =
    !state.interruptionActive || (state.connectivityOk && browserOnline);
  const uploadWaitingForReconnect = state.interruptionActive && !uploadOnlineReady;

  return {
    networkInterruptionActive: state.interruptionActive,
    markNetworkInterruption,
    clearNetworkInterruption,
    uploadOnlineReady,
    uploadWaitingForReconnect,
  };
}

/** @deprecated Use useRawUploadNetworkGate */
export function useUploadConnectivityGate(networkInterruptionActive, enabled = true) {
  const gate = useRawUploadNetworkGate(enabled);
  return {
    uploadConnectivityOk: gate.uploadOnlineReady,
    uploadOnlineReady: !networkInterruptionActive || gate.uploadOnlineReady,
    uploadWaitingForReconnect: networkInterruptionActive && !gate.uploadOnlineReady,
  };
}
