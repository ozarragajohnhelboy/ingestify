import { useCallback, useEffect, useState } from "react";
import {
  bootstrapAuth,
  clearAuthToken,
  fetchAuthMode,
  loginWithAdPassword,
  loginWithPassword,
} from "../api/ad.js";
import { AUTH_EXPIRED_EVENT, api } from "../api/client.js";
import { ExternalSignInScreen } from "./ExternalSignInScreen.jsx";
import { InternalSignInScreen } from "./InternalSignInScreen.jsx";
import { AUTH_FORCE_EXTERNAL_UI } from "../lib/featureFlags.js";

const UNKNOWN_MODE = { network: "external", ntlm: false, externalAccounts: true };
const FORCED_EXTERNAL_MODE = { network: "external", ntlm: false, externalAccounts: true };

/**
 * Blocks the app until a JWT exists.
 * External → tbl_users form. Internal → NTLM then staff AD form on failure.
 * Theme toggle on login screens persists into the app (localStorage).
 * Seamless NTLM never shows these screens — theme stays as stored / default.
 */
export function AuthGate({ children, onSignedIn, d = true, onToggleTheme }) {
  const [phase, setPhase] = useState("checking");
  const [mode, setMode] = useState(UNKNOWN_MODE);
  const [invalidCredentials, setInvalidCredentials] = useState(false);
  const [error, setError] = useState("");

  const notifySignedIn = useCallback(() => {
    onSignedIn?.();
    window.dispatchEvent(new Event("bt-auth-ready"));
  }, [onSignedIn]);

  const runNtlm = useCallback(async () => {
    setPhase("checking");
    setError("");
    const attempt = await bootstrapAuth();
    setInvalidCredentials(Boolean(attempt.invalidCredentials));
    setError(attempt.error || "");
    if (attempt.user) {
      setPhase("signed-in");
      notifySignedIn();
    } else {
      setPhase("signed-out");
    }
  }, [notifySignedIn]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const token = sessionStorage.getItem("bt_jwt");
      if (token) {
        try {
          await api.get("/ad/me");
          if (!cancelled) {
            setPhase("signed-in");
            notifySignedIn();
          }
          return;
        } catch {
          clearAuthToken();
        }
      }

      const current = AUTH_FORCE_EXTERNAL_UI
        ? FORCED_EXTERNAL_MODE
        : await fetchAuthMode();
      if (cancelled) return;
      setMode(current);

      if (current.ntlm) {
        await runNtlm();
      } else {
        setPhase("signed-out");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [notifySignedIn, runNtlm]);

  useEffect(() => {
    const onExpired = () => {
      void (async () => {
        const current = AUTH_FORCE_EXTERNAL_UI
          ? FORCED_EXTERNAL_MODE
          : await fetchAuthMode();
        setMode(current);
        setPhase("signed-out");
      })();
    };
    window.addEventListener(AUTH_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, onExpired);
  }, []);

  const handleExternalLogin = useCallback(
    async (username, password) => {
      const attempt = await loginWithPassword(username, password);
      setInvalidCredentials(Boolean(attempt.invalidCredentials));
      setError(attempt.error || "");
      if (attempt.user) {
        setPhase("signed-in");
        notifySignedIn();
      }
    },
    [notifySignedIn],
  );

  const handleAdLogin = useCallback(
    async (username, password) => {
      const attempt = await loginWithAdPassword(username, password);
      setInvalidCredentials(Boolean(attempt.invalidCredentials));
      setError(attempt.error || "");
      if (attempt.user) {
        setPhase("signed-in");
        notifySignedIn();
      }
    },
    [notifySignedIn],
  );

  const handleRetryWindows = useCallback(() => {
    clearAuthToken();
    void runNtlm();
  }, [runNtlm]);

  if (phase === "checking") {
    return (
      <div
        className="fixed inset-0 z-[200] flex items-center justify-center text-sm"
        style={{ background: d ? "#070d1a" : "#e8eef5", color: d ? "#94a3b8" : "#475569" }}
      >
        Checking your sign-in…
      </div>
    );
  }

  if (phase === "signed-out") {
    if (mode.network === "internal") {
      return (
        <InternalSignInScreen
          onRetryWindows={handleRetryWindows}
          onAdLogin={handleAdLogin}
          invalidCredentials={invalidCredentials}
          error={error}
          showWindowsSignIn={mode.ntlm}
          d={d}
          onToggleTheme={onToggleTheme}
        />
      );
    }
    return (
      <ExternalSignInScreen
        onPasswordLogin={handleExternalLogin}
        invalidCredentials={invalidCredentials}
        error={error}
        d={d}
        onToggleTheme={onToggleTheme}
      />
    );
  }

  return children;
}
