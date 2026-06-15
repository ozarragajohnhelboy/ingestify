/**
 * Shown when NTLM / AD sign-in fails (wrong or cancelled credentials).
 */
export function AuthCredentialsModal({ onRetry, onDismiss, d, theme }) {
  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center px-4"
      style={{ background: "rgba(0,0,0,0.6)", backdropFilter: "blur(4px)" }}
      onClick={onDismiss}
      role="presentation"
    >
      <div
        className={`w-full max-w-md rounded-2xl border p-6 shadow-2xl space-y-4 ${theme.card}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-credentials-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <span
            className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl text-lg ${
              d ? "bg-red-500/15 text-red-300" : "bg-red-100 text-red-700"
            }`}
            aria-hidden
          >
            !
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="auth-credentials-title" className={`text-base font-bold ${theme.text}`}>
              Sign-in failed
            </h2>
            <p className={`mt-2 text-sm leading-relaxed ${theme.textSub}`}>
              Invalid credentials. Please log in with your employee ID and device password.
            </p>
          </div>
        </div>
        <div className="flex gap-3 pt-1">
          <button
            type="button"
            onClick={onDismiss}
            className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-all duration-150 ${
              d
                ? "border-[#1e3052] text-slate-200 hover:border-blue-500/60 hover:bg-[#0a1525]/60"
                : "border-slate-300 text-slate-700 hover:border-slate-400 hover:bg-slate-50"
            }`}
          >
            OK
          </button>
          <button
            type="button"
            onClick={onRetry}
            className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-semibold shadow-sm transition-all duration-150 ${
              d
                ? "bg-blue-600 hover:bg-blue-500 text-white"
                : "bg-blue-600 hover:bg-blue-700 text-white"
            }`}
          >
            Try again
          </button>
        </div>
      </div>
    </div>
  );
}
