import { useEffect } from "react";
import { recoverAuthAfter401, refreshAuthToken, tokenNeedsRefresh } from "../api/ad.js";
const ACTIVITY_THROTTLE_MS = 45 * 1000;
const MIN_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const BACKGROUND_CHECK_MS = 3 * 60 * 1000;

const ACTIVITY_EVENTS = ["mousedown", "keydown", "click", "touchstart", "scroll"];

/**
 * Silently renew JWT on user activity — updates sessionStorage only (no reload, no modals).
 * Laptop sleep/wake and tab-restore also recover auth (refresh or silent NTLM) so
 * CSV / PRN / TRJ uploads do not 401 on a still-open tab.
 */
export function useAuthRefresh() {
  useEffect(() => {
    let lastActivityCheck = 0;
    let lastSuccessfulRefresh = 0;
    let refreshInFlight = false;

    const tryRefresh = async ({ recover = false } = {}) => {
      const token = sessionStorage.getItem("bt_jwt");
      if (!token || !tokenNeedsRefresh(token) || refreshInFlight) return;

      const now = Date.now();
      if (now - lastSuccessfulRefresh < MIN_REFRESH_INTERVAL_MS) return;

      refreshInFlight = true;
      try {
        const ok = recover ? await recoverAuthAfter401() : await refreshAuthToken();
        if (ok) lastSuccessfulRefresh = Date.now();
      } finally {
        refreshInFlight = false;
      }
    };

    const onActivity = () => {
      const now = Date.now();
      if (now - lastActivityCheck < ACTIVITY_THROTTLE_MS) return;
      lastActivityCheck = now;
      void tryRefresh();
    };

    const onWake = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      void tryRefresh({ recover: true });
    };

    for (const event of ACTIVITY_EVENTS) {
      window.addEventListener(event, onActivity, { passive: true });
    }
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("online", onWake);
    window.addEventListener("pageshow", onWake);

    const interval = setInterval(() => {
      if (document.hidden) return;
      void tryRefresh();
    }, BACKGROUND_CHECK_MS);

    return () => {
      for (const event of ACTIVITY_EVENTS) {
        window.removeEventListener(event, onActivity);
      }
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("online", onWake);
      window.removeEventListener("pageshow", onWake);
      clearInterval(interval);
    };
  }, []);
}
