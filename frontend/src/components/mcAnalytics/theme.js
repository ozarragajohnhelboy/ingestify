import { CLASS_PALETTE_DARK, CLASS_PALETTE_LIGHT } from "./constants.js";
import { heatCellColor } from "./utils.js";

export function getMcTheme(d, heatmap) {
  const heatLow = d ? "rgba(30,41,59,0.4)" : "rgba(241,245,249,0.8)";

  return {
    d,
    card: d ? "rounded-xl border bg-slate-800/50 border-slate-700/50" : "rounded-xl border bg-white border-slate-200",
    accentColor: d ? "#38bdf8" : "#3b82f6",
    accentStroke: d ? "#0ea5e9" : "#2563eb",
    barColor: d ? "#818cf8" : "#4f46e5",
    axisColor: d ? "#94a3b8" : "#475569",
    gridColor: d ? "rgba(71,85,105,0.2)" : "rgba(148,163,184,0.15)",
    secTitle: `text-[10px] font-bold uppercase tracking-wider mb-3 ${d ? "text-slate-400" : "text-slate-600"}`,
    chipBase: "text-[11px] px-2.5 py-0.5 rounded-full border font-medium cursor-pointer select-none transition-all duration-150",
    chipOn: d ? "bg-sky-500/20 border-sky-400/60 text-sky-300" : "bg-blue-100 border-blue-300 text-blue-700",
    chipOff: d ? "border-slate-600/50 text-slate-400 hover:border-slate-500 hover:text-slate-300" : "border-slate-200 text-slate-500 hover:border-slate-300",
    palette: d ? CLASS_PALETTE_DARK : CLASS_PALETTE_LIGHT,
    heatBg(val) {
      if (val == null || val === 0) return heatLow;
      return heatCellColor(val, heatmap?.max, heatmap?.min ?? 0) ?? heatLow;
    },
  };
}
