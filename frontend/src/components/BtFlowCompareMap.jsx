import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  GoogleMap,
  OverlayView,
  useJsApiLoader,
} from "@react-google-maps/api";
import {
  buildLocationDisplayId,
  comparisonBadgeStyle,
  computeMapComparisonBadges,
  buildGeocodeQuery,
  boundsFromCoords,
  DEFAULT_MAP_CENTER,
  intervalMinutes,
  isPointInBounds,
  locationDropdownLabel,
  locationRowKey,
  mergeProjectLocations,
  minutesToHHMM,
  normalizeLocIndex,
  OUT_OF_SCOPE_PIN_MESSAGE,
} from "../lib/flowCompareCore.js";
import { fetchProjectLocations } from "../api/ops.js";

const FLOW_COMPARE_HELP_LINES = [
  "Search an address, then click Go (or pick a suggestion) to move the map.",
  "Use the Location dropdown to focus one site or fit all project locations on the map.",
  "Click the map to add pins — they auto-number as 001, 002, 003…",
  "Pins outside the All locations area are gray and do not load flow data.",
  "Pick Period (AM, Noon, PM, or Whole day) and Type to load flow values.",
  "Adjust From/To manually if needed — matching Period buttons turn blue (e.g. 8:00 am–12:00 pm highlights AM and Noon). Click a Period preset to select one only.",
  "After searching a new address, click ↩ beside Go to restore the project location view.",
  "Click a pin to open its info panel; click the same pin again to close it. Multiple pins can stay open.",
  "Check two or more adjacent pins to open the Iterate panel (bottom-left).",
  "Colored badges between pins show match % · difference · reverse % (zoom in to see them).",
];

export function FlowCompareHelp({ theme, d, className = "" }) {
  const [open, setOpen] = useState(false);

  return (
    <div
      className={`relative inline-flex ${className}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        className={`flex h-5 w-5 items-center justify-center rounded-full border text-[11px] font-bold leading-none transition-colors ${
          d
            ? "border-slate-500 text-slate-300 hover:border-slate-400 hover:bg-[#1e3052]"
            : "border-slate-400 text-slate-600 hover:border-slate-500 hover:bg-slate-100"
        }`}
        aria-label="How to use flow comparison"
      >
        ?
      </button>
      {open && (
        <div
          className={`absolute right-0 top-full z-[80] mt-1.5 w-72 rounded-lg border p-3 text-left shadow-xl ${
            d ? "border-[#1e3052] bg-[#0a1525] text-slate-200" : "border-slate-200 bg-white text-slate-700"
          }`}
        >
          <p className={`mb-2 text-xs font-bold ${theme.text}`}>How to use</p>
          <ol className="list-decimal space-y-1.5 pl-4 text-[11px] leading-snug">
            {FLOW_COMPARE_HELP_LINES.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

const MAP_LIBRARIES = ["places"];
const MAP_MIN_HEIGHT_PX = 520;
const MAP_HEIGHT_CSS = "min(520px, calc(92vh - 280px))";
/** Comparison % badges only show at this zoom or closer (higher number = more zoomed in). */
const COMPARISON_BADGE_MIN_ZOOM = 14;
const MAP_OPTIONS = {
  disableDefaultUI: false,
  zoomControl: true,
  streetViewControl: false,
  mapTypeControl: true,
  fullscreenControl: true,
};

const PIN_W = 40;
const PIN_H = 52;
const POPUP_W = 260;
// Offset: container is POPUP_W wide, centered; pin tip (bottom of SVG) at lat/lng
function getPinOffset() {
  return { x: -(POPUP_W / 2), y: -PIN_H };
}

function onlyDigits(value) {
  return String(value || "").replace(/\D/g, "");
}

// SVG teardrop pin — tip at the bottom-center
function PinSVG({ fillColor }) {
  return (
    <svg
      width={PIN_W}
      height={PIN_H}
      viewBox="0 0 28 36"
      style={{
        display: "block",
        filter: "drop-shadow(0 2px 4px rgba(0,0,0,0.45))",
      }}
    >
      <path
        d="M14 34 C11 28 3 22 3 13 A11 11 0 0 1 25 13 C25 22 17 28 14 34 Z"
        fill={fillColor}
      />
      <circle cx="14" cy="13" r="5.5" fill="white" opacity="0.22" />
    </svg>
  );
}

function PinMarker({
  pin,
  values,
  visibleSlots,
  displayName,
  pinCode,
  inScope = true,
  onNameChange,
  onValueChange,
  checked,
  onCheckedChange,
  onRemove,
  isOpen,
  onToggleOpen,
  onInteractionStart,
  onInteractionEnd,
  theme,
  d,
  zIndex,
}) {
  const [editName, setEditName] = useState(() => displayName || pinCode || "");

  useEffect(() => {
    setEditName(displayName || pinCode || "");
  }, [displayName, pinCode, pin.id]);

  const matched = inScope && visibleSlots.length > 0;
  const pinColor = !inScope
    ? "#9ca3af"
    : checked
      ? "#d97706"
      : matched
        ? "#2563eb"
        : "#eab308";

  const stopMapClick = (e) => {
    e.stopPropagation();
  };

  const startPinInteraction = (e) => {
    e.stopPropagation();
    onInteractionStart?.();
  };

  const endPinInteraction = (e) => {
    e.stopPropagation();
    onInteractionEnd?.();
  };

  const shortLabel = String(displayName || pinCode || "").slice(0, 28);

  const handlePinToggle = (e) => {
    stopMapClick(e);
    onToggleOpen?.();
  };

  return (
    <OverlayView
      position={{ lat: pin.lat, lng: pin.lng }}
      mapPaneName={OverlayView.OVERLAY_MOUSE_TARGET}
      zIndex={isOpen ? zIndex + 500 : zIndex}
      getPixelPositionOffset={getPinOffset}
    >
      <div
        style={{
          position: "relative",
          width: POPUP_W,
          height: PIN_H + 22,
          overflow: "visible",
          pointerEvents: "auto",
        }}
      >
        {isOpen && (
          <div
            style={{
              position: "absolute",
              bottom: PIN_H + 2,
              left: 0,
              width: POPUP_W,
              zIndex: 20,
            }}
            className={`rounded-xl border shadow-2xl ${
              d ? "border-[#1e3052] bg-[#0a1525]" : "border-slate-200 bg-white"
            }`}
            onMouseDown={startPinInteraction}
            onMouseUp={endPinInteraction}
            onClick={stopMapClick}
          >
            <div
              className={`flex items-start gap-2 border-b px-3 py-2.5 ${
                d ? "border-[#1e3052]" : "border-slate-100"
              }`}
            >
              <div className="min-w-0 flex-1">
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => {
                    const next = e.target.value;
                    setEditName(next);
                    onNameChange(next, false);
                  }}
                  onMouseDown={stopMapClick}
                  onClick={stopMapClick}
                  onFocus={startPinInteraction}
                  onBlur={() => {
                    onNameChange(editName, true);
                    endPinInteraction();
                  }}
                  placeholder="001 or file name"
                  className={`w-full rounded border px-1.5 py-0.5 text-xs font-bold leading-snug outline-none focus:ring-1 ${
                    d ? "border-[#1e3052] bg-[#0d1a2e] text-slate-100 focus:ring-blue-500" : "border-slate-200 bg-white text-slate-900 focus:ring-blue-400"
                  }`}
                  aria-label="File name"
                />
                {pinCode && (
                  <p className={`mt-0.5 text-[10px] ${d ? "text-slate-500" : "text-slate-400"}`}>
                    Loc {pinCode}
                  </p>
                )}
              </div>
              <button
                type="button"
                role="checkbox"
                aria-checked={checked}
                aria-label="Include in Iterate"
                title="Include in Iterate"
                disabled={!inScope}
                onMouseDown={stopMapClick}
                onClick={(e) => {
                  if (!inScope) return;
                  stopMapClick(e);
                  onCheckedChange(!checked);
                }}
                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border-2 text-[10px] font-bold leading-none transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  checked
                    ? "border-yellow-500 bg-yellow-500 text-white"
                    : d
                      ? "border-slate-500 bg-[#0d1a2e] text-transparent"
                      : "border-slate-400 bg-white text-transparent"
                }`}
              >
                {checked ? "✓" : ""}
              </button>
              <button
                type="button"
                onMouseDown={stopMapClick}
                onClick={(e) => { stopMapClick(e); onRemove(); }}
                className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold transition-colors ${
                  d
                    ? "text-red-400 hover:bg-red-950/40 hover:text-red-300"
                    : "text-red-500 hover:bg-red-50 hover:text-red-700"
                }`}
              >
                Remove pin
              </button>
            </div>

            {!inScope ? (
              <p className={`px-3 py-3 text-xs leading-snug ${d ? "text-slate-400" : "text-slate-500"}`}>
                {OUT_OF_SCOPE_PIN_MESSAGE}
              </p>
            ) : visibleSlots.length > 0 ? (
              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 px-3 py-3">
                {visibleSlots.map((slotKey) => (
                  <div key={slotKey} className="flex items-center justify-between gap-2">
                    <span
                      className={`text-[10px] font-semibold uppercase tracking-wide ${
                        d ? "text-slate-400" : "text-slate-500"
                      }`}
                    >
                      {slotKey}
                    </span>
                    <input
                      type="text"
                      inputMode={values?.[slotKey] === "null" ? "text" : "numeric"}
                      value={values?.[slotKey] ?? ""}
                      readOnly={values?.[slotKey] === "null"}
                      onChange={(e) => {
                        if (values?.[slotKey] === "null") return;
                        onValueChange(slotKey, onlyDigits(e.target.value));
                      }}
                      onMouseDown={stopMapClick}
                      onClick={stopMapClick}
                      className={`w-14 rounded border text-center text-xs font-mono tabular-nums py-1 focus:outline-none focus:ring-1 ${theme.input} ${theme.inputFocus}`}
                      aria-label={`${displayName || pinCode} ${slotKey}`}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <p className={`px-3 py-3 text-xs leading-snug ${d ? "text-slate-500" : "text-slate-400"}`}>
                {pinCode
                  ? `No matching file for "${editName || pinCode}"`
                  : "Add pin to load file"}
              </p>
            )}

            <div
              style={{
                position: "absolute",
                bottom: -7,
                left: "50%",
                transform: "translateX(-50%)",
                width: 0,
                height: 0,
                borderLeft: "7px solid transparent",
                borderRight: "7px solid transparent",
                borderTop: d ? "7px solid #1e3052" : "7px solid #e2e8f0",
              }}
            />
          </div>
        )}

        <div
          style={{
            position: "absolute",
            left: "50%",
            top: 0,
            transform: "translateX(-50%)",
            lineHeight: 0,
            cursor: "pointer",
          }}
          onMouseDown={startPinInteraction}
          onMouseUp={endPinInteraction}
          onClick={handlePinToggle}
          role="button"
          tabIndex={0}
          aria-expanded={isOpen}
          aria-label={isOpen ? "Close pin info" : "Open pin info"}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              handlePinToggle(e);
            }
          }}
        >
          <PinSVG fillColor={pinColor} />
        </div>

        {!isOpen && shortLabel && (
          <div
            style={{
              position: "absolute",
              top: PIN_H + 4,
              left: "50%",
              transform: "translateX(-50%)",
              maxWidth: POPUP_W,
              cursor: "pointer",
            }}
            onClick={handlePinToggle}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handlePinToggle(e);
              }
            }}
            className={`truncate rounded px-2 py-0.5 text-[10px] font-bold leading-snug shadow-sm ${
              d ? "bg-[#0a1525]/95 text-yellow-200 ring-1 ring-yellow-600/40" : "bg-yellow-50/95 text-yellow-900 ring-1 ring-yellow-300"
            }`}
            title={displayName || pinCode}
          >
            {shortLabel}
          </div>
        )}
      </div>
    </OverlayView>
  );
}

function ComparisonBadge({ badge, d }) {
  const stackIndex = badge.stackIndex ?? 0;
  const rowH = 26;

  return (
    <OverlayView
      position={{ lat: badge.lat, lng: badge.lng }}
      mapPaneName={OverlayView.OVERLAY_MOUSE_TARGET}
      getPixelPositionOffset={(width, height) => ({
        x: -(width || 0) / 2,
        y: -(height || 18) / 2 - stackIndex * rowH,
      })}
    >
      <div
        className="whitespace-nowrap rounded-md px-2.5 py-1 font-mono text-[11px] font-bold leading-tight shadow-lg"
        style={{
          ...comparisonBadgeStyle(badge.cmp.tone, d),
          display: "inline-block",
          boxShadow: "0 2px 8px rgba(0,0,0,0.35)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {badge.cmp.text}
      </div>
    </OverlayView>
  );
}

function MapIteratePanel({ iteratePairs, selectedCount, theme, d }) {
  const [minimized, setMinimized] = useState(false);

  const panelBg = d ? "rgba(10, 21, 37, 0.7)" : "rgba(255, 255, 255, 0.7)";
  const shellCls = `flex flex-col overflow-hidden rounded-xl border shadow-2xl backdrop-blur-sm ${
    d ? "border-[#1e3052]" : "border-slate-200"
  }`;

  if (selectedCount < 2) return null;

  const headerBtnCls = `rounded-md px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
    d ? "text-slate-400 hover:bg-[#1e3052] hover:text-slate-200" : "text-slate-500 hover:bg-slate-100 hover:text-slate-700"
  }`;

  if (minimized) {
    return (
      <div
        className={`${shellCls} w-auto`}
        style={{ pointerEvents: "auto", background: panelBg }}
      >
        <button
          type="button"
          onClick={() => setMinimized(false)}
          className={`flex items-center gap-2 px-3 py-2 text-xs font-semibold ${theme.text}`}
          title="Expand iterate panel"
        >
          <span>Iterate</span>
          <span className={`text-[10px] font-normal ${theme.textSub}`}>
            {iteratePairs.length} pair(s)
          </span>
          <span className={headerBtnCls} aria-hidden>▲</span>
        </button>
      </div>
    );
  }

  if (!iteratePairs.length) {
    return (
      <div
        className={`${shellCls} w-[min(520px,92vw)]`}
        style={{ pointerEvents: "auto", background: panelBg }}
      >
        <div className={`flex items-center justify-between border-b px-3 py-2 ${d ? "border-[#1e3052]" : "border-slate-100"}`}>
          <span className={`text-xs font-semibold ${theme.text}`}>Iterate</span>
          <button type="button" onClick={() => setMinimized(true)} className={headerBtnCls} title="Minimize">
            ▼
          </button>
        </div>
        <p className={`px-3 py-3 text-xs leading-snug ${theme.textSub}`}>
          No adjacent pairs among checked pins. Check pins that are next to each other on the map.
        </p>
      </div>
    );
  }

  const thCls = `border px-2 py-1 text-right text-[10px] font-semibold uppercase ${
    d ? "border-[#1e3052]/80 bg-[#0d1a2e]/70 text-slate-400" : "border-slate-200/80 bg-slate-50/70 text-slate-500"
  }`;
  const tdCls = `border px-2 py-0.5 text-right font-mono text-[10px] tabular-nums ${
    d ? "border-[#1e3052]/80 text-slate-200" : "border-slate-200/80 text-slate-800"
  }`;

  return (
    <div
      className={`${shellCls} max-h-[55vh] w-[min(520px,92vw)]`}
      style={{ pointerEvents: "auto", background: panelBg }}
    >
      <div className={`flex shrink-0 items-start justify-between gap-2 border-b px-3 py-2 ${d ? "border-[#1e3052]" : "border-slate-100"}`}>
        <div className="min-w-0">
          <p className={`text-xs font-bold ${theme.text}`}>Iterate</p>
          <p className={`text-[10px] ${theme.textSub}`}>{iteratePairs.length} pair(s) · {selectedCount} checked</p>
        </div>
        <button type="button" onClick={() => setMinimized(true)} className={headerBtnCls} title="Minimize">
          ▼
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2 space-y-3">
        {iteratePairs.map((pair, i) => (
          <div
            key={i}
            className={`rounded-lg border ${d ? "border-[#1e3052]/80 bg-[#0d1a2e]/40" : "border-slate-200/80 bg-white/40"}`}
          >
            <div className={`flex flex-wrap items-center gap-1.5 border-b px-2.5 py-1.5 text-[10px] font-semibold ${d ? "border-[#1e3052] text-slate-200" : "border-slate-200 text-slate-700"}`}>
              <span className="truncate max-w-[9rem]" title={pair.labelA}>{pair.labelA}</span>
              <span className={d ? "text-slate-500" : "text-slate-400"}>↔</span>
              <span className="truncate max-w-[9rem]" title={pair.labelB}>{pair.labelB}</span>
            </div>
            <div className="space-y-2 p-2">
              {pair.sections.map((sec) => {
                if (!sec.rows?.length) return null;
                let totalDif = 0;
                return (
                  <div key={sec.title}>
                    <p className={`mb-1 text-[9px] font-bold uppercase tracking-wide ${theme.textSub}`}>
                      {sec.title}
                    </p>
                    <div className="overflow-x-auto">
                      <table className={`w-full min-w-[14rem] border-collapse ${d ? "border border-[#1e3052]" : "border border-slate-200"}`}>
                        <thead>
                          <tr>
                            <th className={`${thCls} text-left`}>Time</th>
                            <th className={thCls}>Dif</th>
                            <th className={`${thCls} max-w-[4rem] truncate`}>{pair.labelA}</th>
                            <th className={`${thCls} max-w-[4rem] truncate`}>{pair.labelB}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {sec.rows.map((r) => {
                            const a = r.aVals[sec.slotA] ?? 0;
                            const b = r.bVals[sec.slotB] ?? 0;
                            const dif = b - a;
                            totalDif += dif;
                            const difCls = dif === 0
                              ? (d ? "text-slate-500" : "text-slate-400")
                              : dif > 0 ? "text-emerald-500" : "text-red-400";
                            return (
                              <tr key={r.label}>
                                <td className={`${tdCls} text-left whitespace-nowrap`}>
                                  {minutesToHHMM(intervalMinutes(r.label))}
                                </td>
                                <td className={`${tdCls} ${difCls}`}>{dif}</td>
                                <td className={tdCls}>{a}</td>
                                <td className={tdCls}>{b}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot>
                          <tr>
                            <td className={`${tdCls} text-left font-bold`}>Total</td>
                            <td className={`${tdCls} font-bold ${totalDif === 0 ? (d ? "text-slate-500" : "text-slate-400") : totalDif > 0 ? "text-emerald-500" : "text-red-400"}`}>
                              {totalDif}
                            </td>
                            <td className={tdCls} colSpan={2} />
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

const INTERSECTION_ZOOM = 19;
const ALL_LOCATIONS_KEY = "all";
/** Larger padding = more zoomed out when fitting every project location. */
const FIT_BOUNDS_PADDING = 52;

function ProjectLocationSelect({
  projectId,
  locations,
  selectedKey,
  onSelect,
  theme,
  d,
  disabled,
}) {
  const selectCls = `max-w-[min(22rem,42vw)] rounded-lg border px-2.5 py-1.5 text-xs ${theme.input} ${theme.inputFocus} focus:outline-none focus:ring-2 disabled:opacity-50`;

  return (
    <label className="flex shrink-0 flex-col gap-0.5">
      <span className={`text-[11px] font-semibold uppercase tracking-wide ${theme.textMuted}`}>Location</span>
      <select
        className={selectCls}
        value={selectedKey}
        disabled={disabled || !locations.length}
        onChange={(e) => onSelect(e.target.value)}
        aria-label="Project location"
      >
        <option value={ALL_LOCATIONS_KEY}>All locations</option>
        {locations.map((loc) => {
          const rowKey = locationRowKey(loc);
          return (
            <option key={rowKey} value={rowKey}>
              {locationDropdownLabel(projectId, loc)}
            </option>
          );
        })}
      </select>
    </label>
  );
}

function AddressSearchBar({
  map,
  theme,
  d,
  onNavigate,
  onRequestClear,
  canClear,
  projectId,
  projectLocations,
  selectedLocationKey,
  onLocationSelect,
  locationSelectDisabled,
  onSearchLocation,
  onResetProjectLocation,
  canResetProjectLocation,
  searchResetSignal,
}) {
  const inputRef = useRef(null);
  const autocompleteRef = useRef(null);
  const geocoderRef = useRef(null);
  const skipGeocodeRef = useRef(false);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");

  useEffect(() => {
    if (inputRef.current) inputRef.current.value = "";
    setSearchError("");
  }, [searchResetSignal]);

  const goToLocation = useCallback((lat, lng) => {
    onNavigate?.(lat, lng, INTERSECTION_ZOOM);
    map?.panTo({ lat, lng });
    map?.setZoom(INTERSECTION_ZOOM);
    setSearchError("");
    onSearchLocation?.();
  }, [map, onNavigate, onSearchLocation]);

  const geocodeAddress = useCallback((queryOverride) => {
    const query = (queryOverride ?? inputRef.current?.value ?? "").trim();
    if (!query) { setSearchError("Enter an address to search."); return; }
    if (!window.google?.maps) return;
    if (!geocoderRef.current) geocoderRef.current = new window.google.maps.Geocoder();
    setSearching(true);
    setSearchError("");
    geocoderRef.current.geocode({ address: query }, (results, status) => {
      setSearching(false);
      if (status !== "OK" || !results?.[0]?.geometry?.location) {
        setSearchError("Address not found. Try a more specific search.");
        return;
      }
      const result = results[0];
      const loc = result.geometry.location;
      goToLocation(loc.lat(), loc.lng());
    });
  }, [goToLocation]);

  const bindAutocomplete = useCallback(() => {
    if (!window.google?.maps?.places || !inputRef.current || autocompleteRef.current) return;
    const ac = new window.google.maps.places.Autocomplete(inputRef.current, {
      fields: ["geometry", "formatted_address", "name"],
    });
    ac.addListener("place_changed", () => {
      const place = ac.getPlace();
      const location = place?.geometry?.location;
      if (location) {
        skipGeocodeRef.current = true;
        goToLocation(location.lat(), location.lng());
        window.setTimeout(() => { skipGeocodeRef.current = false; }, 400);
        return;
      }
      geocodeAddress();
    });
    autocompleteRef.current = ac;
  }, [goToLocation, geocodeAddress]);

  const btnCls = d
    ? "border-blue-500/60 bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-50"
    : "border-blue-600 bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50";
  const clearCls = d
    ? "border-[#1e3052] text-slate-300 hover:bg-[#1e3052]/60 disabled:opacity-50"
    : "border-slate-300 text-slate-600 hover:bg-slate-100 disabled:opacity-50";
  const resetCls = d
    ? "border-[#1e3052] text-slate-300 hover:bg-[#1e3052]/60 hover:text-slate-100 disabled:opacity-40"
    : "border-slate-300 text-slate-600 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-40";

  const handleResetProjectLocation = useCallback(() => {
    if (!canResetProjectLocation) return;
    onResetProjectLocation?.();
  }, [canResetProjectLocation, onResetProjectLocation]);

  return (
    <div className={`flex flex-wrap items-center gap-x-2 gap-y-1 border-b px-4 py-1.5 ${theme.divider}`}>
      <span className={`shrink-0 self-center text-[11px] font-semibold uppercase tracking-wide ${theme.textMuted}`}>Address</span>
      <input
        ref={(el) => { inputRef.current = el; if (el) bindAutocomplete(); }}
        type="text"
        placeholder="Search address…"
        className={`w-1/4 min-w-[10rem] max-w-md self-center rounded-lg border px-3 py-2 text-sm ${theme.input} ${theme.inputFocus} focus:outline-none focus:ring-2`}
        onFocus={bindAutocomplete}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          if (!skipGeocodeRef.current) geocodeAddress();
        }}
        aria-label="Search address"
      />
      <button
        type="button"
        onClick={() => geocodeAddress()}
        disabled={searching}
        className={`shrink-0 self-center rounded-lg border px-3 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed ${btnCls}`}
      >
        {searching ? "…" : "Go"}
      </button>
      <button
        type="button"
        onClick={handleResetProjectLocation}
        disabled={!canResetProjectLocation}
        title="Reset to project locations"
        aria-label="Reset to project locations"
        className={`flex h-9 w-9 shrink-0 items-center justify-center self-center rounded-full border text-base font-bold leading-none transition-colors disabled:cursor-not-allowed ${resetCls}`}
      >
        ↩
      </button>
      <button
        type="button"
        onClick={onRequestClear}
        disabled={!canClear}
        className={`shrink-0 self-center rounded-lg border px-3 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed ${clearCls}`}
      >
        Clear
      </button>
      <div className="ml-auto flex min-w-0 items-center gap-4">
        <ProjectLocationSelect
          projectId={projectId}
          locations={projectLocations}
          selectedKey={selectedLocationKey}
          onSelect={onLocationSelect}
          theme={theme}
          d={d}
          disabled={locationSelectDisabled}
        />
        <FlowCompareHelp theme={theme} d={d} className="shrink-0" />
      </div>
      {searchError ? (
        <span className={`w-full text-[11px] ${d ? "text-red-300" : "text-red-600"}`}>{searchError}</span>
      ) : null}
    </div>
  );
}

export default function BtFlowCompareMap({
  pins,
  setPins,
  cells,
  nodeSlots,
  labels,
  pinDisplayNames,
  setLabels,
  setCells,
  setNodeSlots,
  setNodeKeys,
  selectedKeys,
  toggleNodeSelection,
  onAddPin,
  onScopeBoundsUpdated,
  onRemovePin,
  onPinNameChange,
  iteratePairs,
  onRequestClear,
  canClear,
  projectId,
  fileLocIndexes = [],
  theme,
  d,
}) {
  const mapRef = useRef(null);
  const [map, setMap] = useState(null);
  const [center, setCenter] = useState(() => ({ ...DEFAULT_MAP_CENTER }));
  const [zoom, setZoom] = useState(11);
  const mapContainerRef = useRef(null);
  const suppressMapClickRef = useRef(false);
  const pinInteractionRef = useRef(false);
  const mapListenersRef = useRef([]);
  const [openPinIds, setOpenPinIds] = useState(() => new Set());
  const [projectLocations, setProjectLocations] = useState([]);
  const [selectedLocationKey, setSelectedLocationKey] = useState(ALL_LOCATIONS_KEY);
  const [locationMapMode, setLocationMapMode] = useState("project");
  const [searchResetSignal, setSearchResetSignal] = useState(0);
  const projectLocationsGen = useRef(0);
  const locationCoordsByKeyRef = useRef({});
  const locationScopeBoundsRef = useRef(null);
  const selectedLocationKeyRef = useRef(ALL_LOCATIONS_KEY);
  const fitMapToCoordsRef = useRef(null);
  const navigateMapToRef = useRef(null);
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || "";

  useEffect(() => {
    selectedLocationKeyRef.current = selectedLocationKey;
  }, [selectedLocationKey]);

  const { isLoaded, loadError } = useJsApiLoader({
    id: "bt-flow-compare-map",
    googleMapsApiKey: apiKey,
    libraries: MAP_LIBRARIES,
  });

  const badges = useMemo(() => {
    if (pins.length < 2) return [];
    return computeMapComparisonBadges(pins, cells, nodeSlots);
  }, [pins, cells, nodeSlots]);

  const badgesOverlayKey = useMemo(
    () => badges.map((b) => `${b.id}:${b.cmp.text}:${b.stackIndex ?? 0}`).join("|"),
    [badges],
  );

  const refreshOverlays = useCallback((mapInstance) => {
    if (!mapInstance || !window.google?.maps?.event) return;
    window.google.maps.event.trigger(mapInstance, "resize");
    const c = mapInstance.getCenter();
    if (c) mapInstance.panTo(c);
  }, []);

  const addPin = useCallback((lat, lng) => {
    const bounds = locationScopeBoundsRef.current;
    const inScope = isPointInBounds(lat, lng, bounds);
    onAddPin?.(lat, lng, { inScope });
    window.requestAnimationFrame(() => refreshOverlays(map));
    window.setTimeout(() => refreshOverlays(map), 50);
  }, [onAddPin, map, refreshOverlays]);

  const syncViewportState = useCallback((mapInstance) => {
    if (!mapInstance) return;
    const mc = mapInstance.getCenter();
    const mz = mapInstance.getZoom();
    if (mc) {
      const lat = mc.lat();
      const lng = mc.lng();
      setCenter((prev) =>
        Math.abs(prev.lat - lat) < 1e-8 && Math.abs(prev.lng - lng) < 1e-8
          ? prev
          : { lat, lng },
      );
    }
    if (mz != null) setZoom((prev) => (prev === mz ? prev : mz));
  }, []);

  const triggerMapResize = useCallback((mapInstance) => {
    if (!mapInstance || !window.google?.maps?.event) return;
    window.google.maps.event.trigger(mapInstance, "resize");
    const c = mapInstance.getCenter();
    const z = mapInstance.getZoom();
    if (c) mapInstance.setCenter(c);
    if (z != null) mapInstance.setZoom(z);
  }, []);

  const handlePinInteractionStart = useCallback(() => {
    pinInteractionRef.current = true;
    suppressMapClickRef.current = true;
    map?.setOptions({ draggable: false });
  }, [map]);

  const handlePinInteractionEnd = useCallback(() => {
    window.setTimeout(() => {
      pinInteractionRef.current = false;
      suppressMapClickRef.current = false;
      map?.setOptions({ draggable: true });
    }, 150);
  }, [map]);

  const handleMapLoad = useCallback((mapInstance) => {
    mapRef.current = mapInstance;
    setMap(mapInstance);
    mapListenersRef.current.forEach((l) => l.remove());
    mapListenersRef.current = [];

    const dragStart = mapInstance.addListener("dragstart", () => {
      suppressMapClickRef.current = true;
    });
    const dragEnd = mapInstance.addListener("dragend", () => {
      window.setTimeout(() => {
        if (!pinInteractionRef.current) suppressMapClickRef.current = false;
      }, 200);
    });
    const mapClick = mapInstance.addListener("click", (event) => {
      if (suppressMapClickRef.current || pinInteractionRef.current) return;
      const latLng = event.latLng;
      if (!latLng) return;
      addPin(latLng.lat(), latLng.lng());
    });

    const tilesLoaded = mapInstance.addListener("tilesloaded", () => {
      refreshOverlays(mapInstance);
    });
    const zoomChanged = mapInstance.addListener("zoom_changed", () => {
      const mz = mapInstance.getZoom();
      if (mz != null) setZoom(mz);
    });

    mapListenersRef.current = [dragStart, dragEnd, mapClick, tilesLoaded, zoomChanged];

    const runResize = () => triggerMapResize(mapInstance);
    runResize();
    window.requestAnimationFrame(runResize);
    window.setTimeout(runResize, 50);
    window.setTimeout(runResize, 200);
    window.setTimeout(runResize, 500);
  }, [addPin, triggerMapResize, refreshOverlays]);

  const handleMapIdle = useCallback(() => {
    syncViewportState(mapRef.current);
  }, [syncViewportState]);

  const navigateMapTo = useCallback((lat, lng, nextZoom = 16) => {
    const nextCenter = { lat, lng };
    setCenter(nextCenter);
    setZoom(nextZoom);
    mapRef.current?.panTo(nextCenter);
    mapRef.current?.setZoom(nextZoom);
  }, []);

  const fitMapToCoords = useCallback((coords) => {
    if (!mapRef.current || !coords.length || !window.google?.maps) return;
    if (coords.length === 1) {
      navigateMapTo(coords[0].lat, coords[0].lng, INTERSECTION_ZOOM);
      return;
    }
    const bounds = new window.google.maps.LatLngBounds();
    coords.forEach((coord) => bounds.extend({ lat: coord.lat, lng: coord.lng }));
    mapRef.current.fitBounds(bounds, FIT_BOUNDS_PADDING);
    const mc = mapRef.current.getCenter();
    const mz = mapRef.current.getZoom();
    if (mc) setCenter({ lat: mc.lat(), lng: mc.lng() });
    if (mz != null) setZoom(mz);
  }, [navigateMapTo]);

  useEffect(() => {
    fitMapToCoordsRef.current = fitMapToCoords;
    navigateMapToRef.current = navigateMapTo;
  }, [fitMapToCoords, navigateMapTo]);

  const resolveCoordForKey = useCallback((key) => {
    const map = locationCoordsByKeyRef.current;
    if (!key || key === ALL_LOCATIONS_KEY) return null;
    return map[key]
      || map[normalizeLocIndex(key)]
      || map[String(parseInt(key, 10))]
      || map[String(key).padStart(3, "0")]
      || null;
  }, []);

  const allProjectCoords = useCallback(() => {
    return Object.values(locationCoordsByKeyRef.current).filter(Boolean);
  }, []);

  const focusProjectLocation = useCallback((key) => {
    if (key === ALL_LOCATIONS_KEY) {
      const coords = allProjectCoords();
      if (coords.length) fitMapToCoords(coords);
      return;
    }
    const coord = resolveCoordForKey(key);
    if (coord) navigateMapTo(coord.lat, coord.lng, INTERSECTION_ZOOM);
  }, [allProjectCoords, fitMapToCoords, navigateMapTo, resolveCoordForKey]);

  const handleLocationSelect = useCallback((key) => {
    setSelectedLocationKey(key);
    setLocationMapMode("project");
    setSearchResetSignal((n) => n + 1);
    focusProjectLocation(key);
  }, [focusProjectLocation]);

  const handleResetProjectLocation = useCallback(() => {
    if (!projectLocations.length) return;
    setLocationMapMode("project");
    setSelectedLocationKey(ALL_LOCATIONS_KEY);
    setSearchResetSignal((n) => n + 1);
    focusProjectLocation(ALL_LOCATIONS_KEY);
  }, [focusProjectLocation, projectLocations.length]);

  const canResetProjectLocation =
    locationMapMode === "search" && projectLocations.length > 0;

  useEffect(() => {
    const pid = String(projectId || "").trim();
    if (!pid || !isLoaded) return undefined;

    const gen = projectLocationsGen.current + 1;
    projectLocationsGen.current = gen;
    let cancelled = false;
    locationCoordsByKeyRef.current = {};
    const fileIndexes = Array.isArray(fileLocIndexes) ? fileLocIndexes : [];

    (async () => {
      try {
        const payload = await fetchProjectLocations(pid);
        if (cancelled || gen !== projectLocationsGen.current) return;

        const apiLocations = Array.isArray(payload?.locations) ? payload.locations : [];
        const locations = mergeProjectLocations(apiLocations, fileIndexes);
        setProjectLocations(locations);
        setSelectedLocationKey(ALL_LOCATIONS_KEY);
        setLocationMapMode("project");
        if (!locations.length) {
          locationCoordsByKeyRef.current = {};
          locationScopeBoundsRef.current = null;
          onScopeBoundsUpdated?.(null);
          return;
        }

        if (!window.google?.maps?.Geocoder) return;
        const geocoder = new window.google.maps.Geocoder();
        const coordsByKey = {};
        const geocoded = [];

        await Promise.all(
          locations.map((loc) => new Promise((resolve) => {
            const rowKey = locationRowKey(loc);
            const query = String(buildGeocodeQuery(loc) || loc.geocode_query || loc.address_label || "").trim();
            if (!rowKey || !query) {
              resolve();
              return;
            }
            geocoder.geocode({ address: query }, (results, status) => {
              if (status === "OK" && results?.[0]?.geometry?.location) {
                const point = results[0].geometry.location;
                const coord = { lat: point.lat(), lng: point.lng() };
                coordsByKey[rowKey] = coord;
                const norm = normalizeLocIndex(loc.loc_index);
                if (norm) coordsByKey[norm] = coord;
                geocoded.push(coord);
              }
              resolve();
            });
          })),
        );

        if (cancelled || gen !== projectLocationsGen.current) return;
        locationCoordsByKeyRef.current = coordsByKey;
        const scopeCoords = locations
          .map((loc) => coordsByKey[locationRowKey(loc)])
          .filter(Boolean);
        const scopeBounds = boundsFromCoords(scopeCoords);
        locationScopeBoundsRef.current = scopeBounds;
        onScopeBoundsUpdated?.(scopeBounds);
        const activeKey = selectedLocationKeyRef.current;
        if (activeKey === ALL_LOCATIONS_KEY) {
          if (geocoded.length) fitMapToCoordsRef.current?.(geocoded);
        } else {
          const coord = resolveCoordForKey(activeKey);
          if (coord) navigateMapToRef.current?.(coord.lat, coord.lng, INTERSECTION_ZOOM);
          else if (geocoded.length) fitMapToCoordsRef.current?.(geocoded);
        }
      } catch {
        if (!cancelled) locationCoordsByKeyRef.current = {};
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [projectId, isLoaded, fileLocIndexes, resolveCoordForKey, onScopeBoundsUpdated]);

  useEffect(() => {
    if (!map || !mapContainerRef.current) return undefined;
    const runResize = () => triggerMapResize(map);
    runResize();
    const observer = new ResizeObserver(() => runResize());
    observer.observe(mapContainerRef.current);
    window.setTimeout(runResize, 0);
    window.setTimeout(runResize, 150);
    window.setTimeout(runResize, 400);
    return () => observer.disconnect();
  }, [map, triggerMapResize]);

  useEffect(() => {
    const validIds = new Set(pins.map((p) => p.id));
    setOpenPinIds((prev) => {
      let changed = false;
      const next = new Set();
      for (const id of prev) {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [pins]);

  useEffect(() => {
    if (!map) return undefined;
    const run = () => refreshOverlays(map);
    run();
    const raf = window.requestAnimationFrame(run);
    const t1 = window.setTimeout(run, 50);
    const t2 = window.setTimeout(run, 200);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [map, pins, badgesOverlayKey, cells, nodeSlots, refreshOverlays]);

  useEffect(() => () => {
    mapListenersRef.current.forEach((l) => l.remove());
    mapListenersRef.current = [];
    mapRef.current = null;
  }, []);

  const removePin = useCallback((pinId) => {
    setOpenPinIds((prev) => {
      if (!prev.has(pinId)) return prev;
      const next = new Set(prev);
      next.delete(pinId);
      return next;
    });
    onRemovePin?.(pinId);
  }, [onRemovePin]);

  const togglePinOpen = useCallback((pinId) => {
    setOpenPinIds((prev) => {
      const next = new Set(prev);
      if (next.has(pinId)) next.delete(pinId);
      else next.add(pinId);
      return next;
    });
  }, []);

  if (!apiKey) {
    return (
      <p className={`p-4 text-sm ${theme.textSub}`}>
        Google Maps API key is missing. Set VITE_GOOGLE_MAPS_API_KEY in frontend/.env.local.
      </p>
    );
  }
  if (loadError) {
    return (
      <p className={`p-4 text-sm ${d ? "text-red-300" : "text-red-700"}`}>
        Failed to load Google Maps. Enable Maps JavaScript API and Places API for your key.
      </p>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <AddressSearchBar
        map={map}
        theme={theme}
        d={d}
        projectId={projectId}
        projectLocations={projectLocations}
        selectedLocationKey={selectedLocationKey}
        onLocationSelect={handleLocationSelect}
        locationSelectDisabled={locationMapMode === "search"}
        onSearchLocation={() => setLocationMapMode("search")}
        onResetProjectLocation={handleResetProjectLocation}
        canResetProjectLocation={canResetProjectLocation}
        searchResetSignal={searchResetSignal}
        onNavigate={(lat, lng, nextZoom = INTERSECTION_ZOOM) => navigateMapTo(lat, lng, nextZoom)}
        onRequestClear={onRequestClear}
        canClear={canClear}
      />
      <div
        ref={mapContainerRef}
        className="relative w-full flex-1"
        style={{ height: MAP_HEIGHT_CSS, minHeight: MAP_MIN_HEIGHT_PX }}
      >
        {!isLoaded ? (
          <div className={`flex h-full items-center justify-center text-sm ${theme.textSub}`}>
            Loading map…
          </div>
        ) : (
          <GoogleMap
            mapContainerStyle={{ width: "100%", height: "100%" }}
            center={center}
            zoom={zoom}
            options={MAP_OPTIONS}
            onLoad={handleMapLoad}
            onIdle={handleMapIdle}
          >
            {zoom >= COMPARISON_BADGE_MIN_ZOOM &&
              badges.map((badge) => (
                <ComparisonBadge
                  key={`${badge.id}-${badge.cmp.text}-${badge.stackIndex ?? 0}`}
                  badge={badge}
                  d={d}
                />
              ))}

            {pins.map((pin, index) => (
              <PinMarker
                key={pin.id}
                pin={pin}
                zIndex={100 + index}
                values={cells[pin.id]}
                visibleSlots={nodeSlots[pin.id] || []}
                displayName={pinDisplayNames?.[pin.id] ?? ""}
                pinCode={labels[pin.id] ?? ""}
                inScope={pin.inScope !== false}
                onNameChange={(name, commit) => onPinNameChange?.(pin.id, name, commit)}
                onValueChange={(slotKey, value) => {
                  setCells((prev) => ({
                    ...prev,
                    [pin.id]: { ...(prev[pin.id] || {}), [slotKey]: value },
                  }));
                }}
                checked={selectedKeys.includes(pin.id)}
                onCheckedChange={(on) => toggleNodeSelection(pin.id, on)}
                isOpen={openPinIds.has(pin.id)}
                onToggleOpen={() => togglePinOpen(pin.id)}
                onRemove={() => removePin(pin.id)}
                onInteractionStart={handlePinInteractionStart}
                onInteractionEnd={handlePinInteractionEnd}
                theme={theme}
                d={d}
              />
            ))}
          </GoogleMap>
        )}

        <div className="pointer-events-none absolute bottom-3 left-3 z-20">
          <MapIteratePanel
            iteratePairs={iteratePairs}
            selectedCount={selectedKeys.length}
            theme={theme}
            d={d}
          />
        </div>
      </div>
    </div>
  );
}
