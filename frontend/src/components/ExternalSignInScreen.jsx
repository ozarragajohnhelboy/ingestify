import { useState } from "react";
import { INVALID_CREDENTIALS_MESSAGE } from "../api/ad.js";
import { ThemeModeToggle } from "./AppToolsSideNav.jsx";

/**
 * Sign-in for partners/contractors outside the NDS network.
 * Credentials are checked against `tbl_users` only.
 */
export function ExternalSignInScreen({
  onPasswordLogin,
  invalidCredentials,
  error,
  d = true,
  onToggleTheme,
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (busy || username.trim() === "" || password === "") return;
    setBusy(true);
    try {
      await onPasswordLogin(username.trim(), password);
    } finally {
      setBusy(false);
      setPassword("");
    }
  };

  const card = d
    ? "border-[#1e3052] bg-[#0b1628] text-slate-100"
    : "border-slate-200 bg-white text-slate-900";
  const field = d
    ? "border-[#1e3052] bg-[#070d1a] text-slate-100 placeholder:text-slate-500"
    : "border-slate-300 bg-white text-slate-900 placeholder:text-slate-400";
  const sub = d ? "text-slate-400" : "text-slate-600";

  return (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center px-4"
      style={{ background: d ? "#070d1a" : "#e8eef5" }}
    >
      {onToggleTheme ? (
        <div className="absolute right-4 top-4 sm:right-6 sm:top-6">
          <ThemeModeToggle d={d} onToggle={onToggleTheme} compact />
        </div>
      ) : null}
      <div className={`w-full max-w-md rounded-2xl border p-8 shadow-2xl space-y-6 ${card}`}>
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-blue-400">Ingestify</p>
          <h1 className="mt-2 text-2xl font-bold">Sign in to continue</h1>
          <p className={`mt-2 text-sm ${sub}`}>
            Sign in with the username and password NDS issued you.
          </p>
        </div>

        {(invalidCredentials || error) && (
          <p
            className={`rounded-xl px-3 py-2 text-sm ${
              error
                ? d
                  ? "bg-amber-500/15 text-amber-200"
                  : "bg-amber-50 text-amber-800"
                : d
                  ? "bg-red-500/15 text-red-300"
                  : "bg-red-50 text-red-700"
            }`}
            role="alert"
          >
            {error || INVALID_CREDENTIALS_MESSAGE}
          </p>
        )}

        <form className="space-y-4" onSubmit={submit}>
          <label className="block space-y-1.5 text-sm">
            <span className={sub}>Username</span>
            <input
              type="text"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="your.username"
              disabled={busy}
              className={`w-full rounded-xl border px-3 py-2.5 outline-none focus:border-blue-500 ${field}`}
            />
          </label>
          <label className="block space-y-1.5 text-sm">
            <span className={sub}>Password</span>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={busy}
              className={`w-full rounded-xl border px-3 py-2.5 outline-none focus:border-blue-500 ${field}`}
            />
          </label>
          <button
            type="submit"
            disabled={busy || username.trim() === "" || password === ""}
            className="w-full rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
          >
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </div>
    </div>
  );
}
