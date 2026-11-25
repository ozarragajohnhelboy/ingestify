export default function AlgManualCountsCheckbox({ checked, onChange, label = "Show rows with manual counts only", d }) {
  return (
    <label
      className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
        d
          ? "border-slate-600 text-slate-300 hover:border-blue-500/60"
          : "border-slate-300 text-slate-700 hover:border-slate-400"
      }`}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="h-4 w-4 accent-blue-600"
      />
      <span>{label}</span>
    </label>
  );
}
