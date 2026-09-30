/** @param {boolean} d dark mode */
export function getUploadTheme(d) {
  return {
    // Light: soft cool blue-gray (avoids harsh pure white / flat slate-50)
    bg: d ? "bg-[#070d1a]" : "bg-[#e2e9f2]",
    card: d ? "bg-[#0e1829] border-[#1e3052]" : "bg-[#eef2f8] border-[#c5d0de]",
    cardInner: d ? "bg-[#081020] border-[#1e3052]" : "bg-[#e8eef5] border-[#c5d0de]",
    text: d ? "text-slate-100" : "text-slate-800",
    textSub: d ? "text-slate-400" : "text-slate-600",
    textMuted: d ? "text-slate-500" : "text-slate-500",
    input: d
      ? "bg-[#0a1525] border-[#1e3052] text-slate-100 placeholder:text-slate-600"
      : "bg-[#f7fafc] border-[#b8c5d6] text-slate-800 placeholder:text-slate-400",
    inputFocus: "focus:border-blue-500 focus:ring-blue-500/20",
    btn: d ? "bg-blue-600 hover:bg-blue-500 text-white active:bg-blue-700" : "bg-blue-600 hover:bg-blue-700 text-white active:bg-blue-800",
    btnDisabled: d ? "bg-[#1a2a42] text-slate-600 cursor-not-allowed" : "bg-[#d5dde8] text-slate-500 cursor-not-allowed",
    divider: d ? "border-[#1e3052]" : "border-[#c5d0de]",
    success: d ? "bg-emerald-950/40 border-emerald-700/50 text-emerald-300" : "bg-emerald-50/90 border-emerald-300/80 text-emerald-800",
    warning: d ? "bg-amber-950/40 border-amber-700/50 text-amber-300" : "bg-amber-50/90 border-amber-300/80 text-amber-800",
    errBox: d ? "bg-red-950/40 border-red-700/50 text-red-300" : "bg-red-50/90 border-red-300/80 text-red-800",
    moreBtn: d
      ? "mt-2 text-xs font-semibold px-3 py-1.5 rounded-lg border border-[#1e3052] text-blue-400 hover:bg-[#1e3052]/60 transition-colors"
      : "mt-2 text-xs font-semibold px-3 py-1.5 rounded-lg border border-[#b8c5d6] text-blue-700 hover:bg-[#e4ebf4] transition-colors",
  };
}
