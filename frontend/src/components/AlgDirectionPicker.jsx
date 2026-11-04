import { algDirectionMismatchMessage, algPairFromKey, algPairKey } from "../lib/algReportBatch.js";

/**
 * Chooses the ATR pair shown on Algorithm Counts: NT/ST or ET/WT.
 * The labels change. The TRJ numbers stay in the same columns.
 */
export default function AlgDirectionPicker({ location, pair, onChange, d, theme, inputCls }) {
  const pairs = location?.direction_pairs || [];
  if (pairs.length < 2) return null;
  const current = algPairKey(pair || location.algorithm_movements);
  const mismatch = algDirectionMismatchMessage(location);

  return (
    <div className="mb-4">
      <label className={`flex max-w-xs flex-col gap-1 text-sm ${theme.text}`}>
        <span className={`text-xs font-semibold uppercase tracking-wider ${theme.textMuted}`}>
          Algorithm Counts direction
        </span>
        <select
          aria-label="Algorithm Counts direction"
          value={current}
          onChange={(event) => onChange(algPairFromKey(event.target.value))}
          className={inputCls}
        >
          {pairs.map((item) => (
            <option key={algPairKey(item)} value={algPairKey(item)}>
              {item.join(" / ")}
            </option>
          ))}
        </select>
      </label>
      {mismatch ? (
        <p role="status" className={`mt-2 max-w-xl text-sm ${d ? "text-amber-300" : "text-amber-700"}`}>
          {mismatch}
        </p>
      ) : null}
    </div>
  );
}
