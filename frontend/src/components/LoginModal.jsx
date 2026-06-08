import { useState } from "react";
import { loginManual } from "../api/ad.js";

/** Manual AD login — used on dev IP where silent NTLM is unavailable. No browser popup. */
export function LoginModal({ onSuccess, d, theme }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const user = await loginManual(username.trim(), password);
      if (user) {
        onSuccess(user);
      } else {
        setError("Login failed. Check your username and password.");
      }
    } catch {
      setError("Login failed. Check your username and password.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <form
        onSubmit={handleSubmit}
        className={`w-full max-w-sm rounded-2xl border p-6 shadow-xl ${theme.card}`}
      >
        <h2 className={`text-lg font-bold mb-1 ${theme.text}`}>Sign in</h2>
        <p className={`text-xs mb-4 ${theme.textSub}`}>
          Enter your AD credentials to continue.
        </p>
        <label className={`block text-xs font-semibold mb-1 ${theme.textSub}`}>Username</label>
        <input
          type="text"
          autoComplete="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="e.g. nds-26006"
          required
          className={`w-full rounded-lg border px-3 py-2 text-sm mb-3 ${theme.input} ${theme.inputFocus}`}
        />
        <label className={`block text-xs font-semibold mb-1 ${theme.textSub}`}>Password</label>
        <input
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          className={`w-full rounded-lg border px-3 py-2 text-sm mb-3 ${theme.input} ${theme.inputFocus}`}
        />
        {error && <p className="text-xs text-red-400 mb-3">{error}</p>}
        <button
          type="submit"
          disabled={loading}
          className={`w-full rounded-lg py-2 text-sm font-semibold ${loading ? theme.btnDisabled : theme.btn}`}
        >
          {loading ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </div>
  );
}
