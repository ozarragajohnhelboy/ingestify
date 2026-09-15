import { useMemo, useState } from "react";
import { CONNECTION_LEGS, pinLocCode } from "../lib/corridorOverrides.js";
import { resolvePinLocDisplay } from "../lib/flowCompareCore.js";

function locSortKey(code) {
  const digits = String(code || "").replace(/\D/g, "");
  return digits ? Number(digits) : Number.MAX_SAFE_INTEGER;
}

/**
 * Grid-view Edit Connections picker — same sidebar slot as Iterate Data Summary.
 * Click a card to choose the source, a free source N/S/E/W when several are open,
 * then the destination card and a free destination N/S/E/W.
 */
export function ConnectionLocationsPanel({
  pins = [],
  labels = {},
  pinDisplayNames = {},
  selectedCodes = [],
  pendingTargetCode = "",
  pendingCreateCode = "",
  pendingFromSide = "",
  occupiedByCode = {},
  activeByCode = {},
  onPickPin = null,
  onUnselectPin = null,
  onPickLeg = null,
  theme,
  d,
}) {
  const [query, setQuery] = useState("");
  const selectedSet = useMemo(
    () => new Set((selectedCodes || []).map((c) => String(c || "").trim()).filter(Boolean)),
    [selectedCodes],
  );
  const targetCode = String(pendingTargetCode || "").trim();
  const sourceCode = String(pendingCreateCode || "").trim();
  const sourceSide = String(pendingFromSide || "").trim().toLowerCase();

  const entries = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (pins || [])
      .map((pin) => {
        const code = pinLocCode(pin, labels);
        const name = String(pinDisplayNames[pin.id] || "").trim();
        const locLabel = resolvePinLocDisplay(name, code) || code || "—";
        return {
          id: pin.id,
          code,
          name,
          locLabel,
          chip: code ? `Loc ${code}` : (name || pin.id),
          selected: Boolean(code && selectedSet.has(code)),
          isTarget: Boolean(code && targetCode && code === targetCode),
          isSource: Boolean(code && sourceCode && code === sourceCode),
        };
      })
      .filter((e) => e.code)
      .filter((e) => {
        if (!needle) return true;
        return `${e.chip} ${e.name} ${e.locLabel}`.toLowerCase().includes(needle);
      })
      .sort((a, b) => locSortKey(a.code) - locSortKey(b.code) || String(a.code).localeCompare(String(b.code)));
  }, [pins, labels, pinDisplayNames, selectedSet, targetCode, sourceCode, query]);

  const waiting = selectedSet.size === 1;
  const bothSelected = selectedSet.size === 2;

  if (!(pins || []).length) {
    return (
      <p className={`px-1 py-2 text-[11px] leading-snug ${theme.textSub}`}>
        No locations on the grid yet.
      </p>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Find a location"
        aria-label="Find a location"
        className={`w-full rounded-md border px-2 py-1 text-[11px] ${
          d
            ? "border-[#1e3052] bg-[#07111f] text-slate-200 placeholder:text-slate-500"
            : "border-slate-200 bg-white text-slate-800 placeholder:text-slate-400"
        }`}
      />
      <p className={`px-0.5 text-[10px] leading-snug ${theme.textSub}`}>
        {bothSelected
          ? "Unselect one location, then click the destination card and a free N / S / E / W."
          : targetCode
            ? `Pick a free N / S / E / W on Loc ${targetCode}. Occupied legs are disabled.`
            : sourceCode && !sourceSide
              ? `Pick a free N / S / E / W on Loc ${sourceCode} as the source leg. Occupied legs are disabled.`
              : sourceCode && sourceSide
                ? `Source is Loc ${sourceCode} ${
                    CONNECTION_LEGS.find((leg) => leg.id === sourceSide)?.label || sourceSide.toUpperCase()
                  }. Click the destination card, then a free N / S / E / W.`
                : waiting
                  ? "Click a location card, then a free N / S / E / W to attach the dash."
                  : "Click a dashed line, or pick two locations. Then choose a free N / S / E / W."}
      </p>
      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto overscroll-contain pr-0.5">
        {entries.length ? entries.map((e) => {
          const occupied = occupiedByCode[e.code] || {};
          const canPickSourceLeg = e.isSource && !bothSelected;
          const canPickDestLeg = waiting && e.isTarget && !e.selected;
          const legsEnabled = canPickSourceLeg || canPickDestLeg;
          return (
            <div
              key={e.id}
              className={`rounded-lg border px-2 py-1.5 shadow-sm transition-colors ${
                e.selected
                  ? d
                    ? "border-cyan-400/50 bg-[#0b1730]"
                    : "border-cyan-300 bg-white"
                  : e.isTarget
                    ? d
                      ? "border-amber-400/50 bg-[#0b1730]"
                      : "border-amber-300 bg-white"
                    : bothSelected
                      ? d
                        ? "border-[#1e3052] bg-[#07111f]/50"
                        : "border-slate-200 bg-white/60"
                      : d
                        ? "border-[#1e3052] bg-[#07111f]/80 hover:border-cyan-400/40"
                        : "border-slate-200 bg-white/80 hover:border-cyan-300"
              }`}
            >
              <div
                role="button"
                tabIndex={0}
                onClick={() => {
                  if (e.selected || bothSelected) return;
                  if (sourceCode && !sourceSide) return;
                  onPickPin?.(e.id);
                }}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter" || ev.key === " ") {
                    ev.preventDefault();
                    if (!e.selected && !bothSelected && !(sourceCode && !sourceSide)) onPickPin?.(e.id);
                  }
                }}
                className={`flex items-center justify-between gap-2 ${
                  e.selected || bothSelected ? "" : "cursor-pointer"
                }`}
              >
                <p className={`min-w-0 truncate text-[10px] font-bold uppercase tracking-wide ${theme.textSub}`}>
                  {e.chip}
                  {e.name ? (
                    <span className={`ml-1 font-semibold normal-case tracking-normal ${theme.text}`}>
                      · {e.name}
                    </span>
                  ) : null}
                </p>
                {e.selected ? (
                  <div className="flex shrink-0 items-center gap-1">
                    {e.isSource ? (
                      <span className={`text-[9px] font-semibold uppercase tracking-wide ${
                        d ? "text-cyan-200" : "text-cyan-800"
                      }`}
                      >
                        Source
                      </span>
                    ) : null}
                    <button
                      type="button"
                      onClick={(ev) => {
                        ev.stopPropagation();
                        onUnselectPin?.(e.id);
                      }}
                      className={`rounded border px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide ${
                        d
                          ? "border-[#1e3052] text-slate-400 hover:border-rose-400/50 hover:text-rose-200"
                          : "border-slate-200 text-slate-500 hover:border-rose-300 hover:text-rose-700"
                      }`}
                    >
                      Unselect
                    </button>
                  </div>
                ) : e.isTarget ? (
                  <span className={`shrink-0 text-[9px] font-semibold uppercase tracking-wide ${
                    d ? "text-amber-200" : "text-amber-800"
                  }`}
                  >
                    Destination
                  </span>
                ) : null}
              </div>
              <div className="mt-1.5 grid grid-cols-4 gap-1">
                {CONNECTION_LEGS.map((leg) => {
                  const armOccupied = Boolean(occupied[leg.id]);
                  const inactive = Boolean(activeByCode[e.code]) && !activeByCode[e.code][leg.id];
                  const taken = armOccupied || inactive;
                  const isPickedSource = e.isSource && sourceSide && sourceSide === leg.id;
                  const canClick = legsEnabled && !taken;
                  return (
                    <button
                      key={leg.id}
                      type="button"
                      disabled={!canClick}
                      title={
                        armOccupied
                          ? `${leg.label} is already connected`
                          : inactive
                            ? `${leg.label} is not an active road on this location`
                            : canClick && canPickSourceLeg
                              ? `Use ${leg.label} as the source leg`
                              : canClick
                                ? `Connect to ${leg.label}`
                                : waiting
                                  ? "Click this location first, then pick a free leg"
                                  : "Unselect one end of a dash first"
                      }
                      onClick={(ev) => {
                        ev.stopPropagation();
                        if (!canClick) return;
                        onPickLeg?.(e.id, leg.id);
                      }}
                      className={`rounded border px-0 py-1 text-[10px] font-bold leading-none ${
                        taken
                          ? d
                            ? "cursor-not-allowed border-[#1e3052] bg-[#07111f] text-slate-600"
                            : "cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400"
                          : isPickedSource
                            ? d
                              ? "border-cyan-300 bg-cyan-500/25 text-cyan-50"
                              : "border-cyan-500 bg-cyan-100 text-cyan-900"
                          : canClick
                            ? d
                              ? "border-cyan-500/40 bg-cyan-500/10 text-cyan-100 hover:bg-cyan-500/20"
                              : "border-cyan-300 bg-cyan-50 text-cyan-800 hover:bg-cyan-100"
                            : d
                              ? "cursor-not-allowed border-[#1e3052] text-slate-500"
                              : "cursor-not-allowed border-slate-200 text-slate-400"
                      }`}
                    >
                      {leg.label}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        }) : (
          <p className={`px-1 py-2 text-[11px] ${theme.textSub}`}>No matching locations.</p>
        )}
      </div>
    </div>
  );
}
