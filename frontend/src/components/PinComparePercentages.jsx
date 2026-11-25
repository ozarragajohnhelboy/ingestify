import { useEffect, useState } from "react";
import {
  comparisonBadgeBoundLabel,
  comparisonBadgeTooltip,
  comparisonToneClass,
  sortComparisonBadgesByBound,
} from "../lib/flowCompareCore.js";
import { remapBoundLabel } from "../lib/locationOrientation.js";

function compareSummary(groups) {
  if (!groups?.length) return "";
  if (groups.length === 1) return `Compare with Loc ${groups[0].partnerLabel}`;
  return `Compare (${groups.length} partners)`;
}

/**
 * Collapsible connection percentages for the traffic-flow card.
 * Scrolls internally so the schematic above it keeps a fixed size.
 */
export function PinComparePercentages({
  pinId,
  pinLabel = "",
  comparisonGroups = [],
  northApproach = null,
  d = false,
}) {
  const groups = Array.isArray(comparisonGroups) ? comparisonGroups : [];
  const partnerKey = groups.map((group) => group.partnerId).join("|");
  const [open, setOpen] = useState(true);

  useEffect(() => {
    if (partnerKey) setOpen(true);
  }, [partnerKey]);

  if (!groups.length) return null;

  const summary = compareSummary(groups);
  const locFor = (id) => {
    if (String(id) === String(pinId)) return pinLabel || id;
    const group = groups.find((item) => String(item.partnerId) === String(id));
    return group?.partnerLabel || id;
  };

  return (
    <div
      data-testid="traffic-flow-compare"
      className={`mt-3 overflow-hidden rounded-lg border ${
        d ? "border-[#1e3052]" : "border-slate-200"
      }`}
    >
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[11px] font-semibold transition-colors ${
          d ? "text-slate-300 hover:bg-[#122447]" : "text-slate-600 hover:bg-slate-50"
        }`}
        aria-expanded={open}
      >
        <span className="min-w-0 truncate">{summary}</span>
        <span className={`shrink-0 text-[10px] ${d ? "text-slate-500" : "text-slate-400"}`} aria-hidden>
          {open ? "▾" : "▸"}
        </span>
      </button>
      {open ? (
        <div
          data-testid="traffic-flow-compare-list"
          className="themed-scroll max-h-40 space-y-2 overflow-y-auto px-3 pb-2.5"
        >
          {groups.map((group) => (
            <div key={group.partnerId} className="space-y-1">
              {groups.length > 1 ? (
                <p className={`text-[10px] font-semibold ${d ? "text-slate-400" : "text-slate-500"}`}>
                  Loc {group.partnerLabel}
                  <span className="ml-1 font-normal opacity-70">
                    ({group.axisLabel || (group.direction === "v" ? "N↔S" : group.direction === "h" ? "W↔E" : "")})
                  </span>
                </p>
              ) : null}
              <div className="flex flex-col gap-1.5">
                {sortComparisonBadgesByBound(group.badges.map((badge) => ({
                  ...badge,
                  boundLabel: remapBoundLabel(
                    comparisonBadgeBoundLabel(badge),
                    northApproach,
                  ),
                }))).map((badge) => {
                  const bound = comparisonBadgeBoundLabel(badge);
                  return (
                    <span
                      key={badge.id}
                      title={comparisonBadgeTooltip(badge, locFor)}
                      className={`inline-flex w-fit items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold leading-tight ${comparisonToneClass(badge.cmp.tone, d)}`}
                    >
                      {bound ? (
                        <span
                          className={`shrink-0 rounded px-1 py-px text-[9px] font-bold uppercase tracking-wide ${
                            d ? "bg-black/25 text-slate-100" : "bg-white/80 text-slate-800"
                          }`}
                        >
                          {bound}
                        </span>
                      ) : null}
                      <span>{badge.cmp.text}</span>
                    </span>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
