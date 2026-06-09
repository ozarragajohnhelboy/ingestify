import { useEffect } from "react";
import axios from "axios";
import { refreshAuthToken, tokenNeedsRefresh } from "../api/ad.js";

const AUTH_BASE = "/auth";
const ACTIVITY_THROTTLE_MS = 45 * 1000;
const MIN_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const BACKGROUND_CHECK_MS = 3 * 60 * 1000;

const ACTIVITY_EVENTS = ["mousedown", "keydown", "click", "touchstart", "scroll"];

/**
 * Silently renew JWT on user activity — updates sessionStorage only (no reload, no modals).
 */
export function useAuthRefresh() {
  useEffect(() => {
    let lastActivityCheck = 0;
    let lastRefreshAttempt = 0;
    let refreshInFlight = false;

    const tryRefresh = async () => {
      const token = sessionStorage.getItem("bt_jwt");
      if (!token || !tokenNeedsRefresh(token) || refreshInFlight) return;

      const now = Date.now();
      if (now - lastRefreshAttempt < MIN_REFRESH_INTERVAL_MS) return;

      lastRefreshAttempt = now;
      refreshInFlight = true;
      try {
        await refreshAuthToken();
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

    for (const event of ACTIVITY_EVENTS) {
      window.addEventListener(event, onActivity, { passive: true });
    }

    const interval = setInterval(() => {
      if (document.hidden) return;
      void tryRefresh();
    }, BACKGROUND_CHECK_MS);

    return () => {
      for (const event of ACTIVITY_EVENTS) {
        window.removeEventListener(event, onActivity);
      }
      clearInterval(interval);
    };
  }, []);
}
