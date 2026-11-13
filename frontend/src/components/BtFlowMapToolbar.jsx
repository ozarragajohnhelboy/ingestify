import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ARROW_TEMPLATE_META,
  ARROW_TEMPLATES,
  arrowTemplateSvgMarkup,
} from "../lib/flowArrowDraw.js";
import { BT_FLOW_GRID_VIEW_ENABLED } from "../lib/featureFlags.js";

const DROPDOWN_TOOLS = [
  { id: "arrows", label: "Arrows", title: "Arrow tools" },
  { id: "rotate", label: "Rotate", title: "Rotate selected arrows" },
];

const TEMPLATE_SHORT_LABEL = {
  through: "Through",
  left: "Left",
  right: "Right",
  uturn: "U-Turn",
};

const ARROW_SIZE_MIN = 16;
const ARROW_SIZE_MAX = 72;
const ARROW_SIZE_DEFAULT = 31;

const ROTATE_ACTIONS = [
  { id: "left", label: "Left", title: "Nudge left (−5°). Hold to keep rotating.", hold: true },
  { id: "right", label: "Right", title: "Nudge right (+5°). Hold to keep rotating.", hold: true },
];

const ROTATE_HOLD_DELAY_MS = 350;
const ROTATE_HOLD_INTERVAL_MS = 50;

function IconArrows({ className = "" }) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M7 7h11M7 7l3-3M7 7l3 3M17 17H6M17 17l-3-3M17 17l-3 3"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconMap({ className = "" }) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M3 6.5l6-2.5 6 2.5 6-2.5v13l-6 2.5-6-2.5-6 2.5V6.5z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path d="M9 4v13M15 6.5v13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function IconGrid({ className = "" }) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M4 4h7v7H4V4zM13 4h7v7h-7V4zM4 13h7v7H4v-7zM13 13h7v7h-7v-7z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconGlobalView({ className = "" }) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <rect x="3" y="3" width="18" height="18" rx="2.5" stroke="currentColor" strokeWidth="2" />
      <path
        d="M9 3v18M15 3v18M3 9h18M3 15h18"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function IconRotate({ className = "" }) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M4 12a8 8 0 0 1 13.66-5.66M20 4v5h-5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M20 12a8 8 0 0 1-13.66 5.66M4 20v-5h5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconTrash({ className = "" }) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M4 7h16M9 7V5h6v2M10 11v6M14 11v6M6 7l1 12h10l1-12"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Classic flip-horizontal (mirror left↔right) icon. */
function IconFlipHorizontal({ className = "" }) {
  return (
    <svg className={className} width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M12 3v18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray="2.5 2.5" />
      <path d="M8 7L3 12l5 5V7z" fill="currentColor" opacity="0.95" />
      <path d="M16 7l5 5-5 5V7z" fill="currentColor" opacity="0.45" stroke="currentColor" strokeWidth="1.25" />
    </svg>
  );
}

/** Classic flip-vertical (mirror up↕down) icon. */
function IconFlipVertical({ className = "" }) {
  return (
    <svg className={className} width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M3 12h18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray="2.5 2.5" />
      <path d="M7 8l5-5 5 5H7z" fill="currentColor" opacity="0.95" />
      <path d="M7 16l5 5 5-5H7z" fill="currentColor" opacity="0.45" stroke="currentColor" strokeWidth="1.25" />
    </svg>
  );
}

function IconConnections({ className = "" }) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="6" cy="12" r="2.5" stroke="currentColor" strokeWidth="2" />
      <circle cx="18" cy="12" r="2.5" stroke="currentColor" strokeWidth="2" />
      <path d="M8.5 12h7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray="3 3" />
    </svg>
  );
}

function IconIterate({ className = "" }) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M7 7h11M7 7l3-3M7 7l3 3M17 17H6M17 17l-3-3M17 17l-3 3"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const TOOL_ICONS = {
  arrows: IconArrows,
  rotate: IconRotate,
};

function MovementGlyph({ template, color, active }) {
  const mark = arrowTemplateSvgMarkup(template, { color, size: 34 });
  return (
    <svg
      width="40"
      height="40"
      viewBox={mark.viewBox}
      className={active ? "opacity-100" : "opacity-95"}
      aria-hidden
    >
      <g dangerouslySetInnerHTML={{ __html: mark.body }} /> {/* nosemgrep: typescript.react.security.audit.react-dangerouslysetinnerhtml.react-dangerouslysetinnerhtml -- SVG body is built from local arrow templates, not user HTML. */}
    </svg>
  );
}

function PanelCloseButton({ d, onClick, label }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-sm font-bold transition-colors ${
        d
          ? "text-amber-300 hover:bg-[#122447] hover:text-amber-200"
          : "text-amber-700 hover:bg-amber-50 hover:text-amber-800"
      }`}
      aria-label={label}
      title="Close"
    >
      ×
    </button>
  );
}

/**
 * Header map tools (Arrows / View Whole Map / Rotate).
 * Arrow tools apply to the legs view via toolsApiRef.
 */
export function BtFlowMapToolbar({
  theme,
  d,
  className = "",
  toolsApiRef = null,
  viewMode = "legs",
  onViewModeChange,
  iterateMode = false,
  onIterateModeChange = null,
  selectedCount = 0,
  onClearSelectedPins = null,
  connectionEditMode = false,
  onConnectionEditModeChange = null,
  connectionSelected = false,
  connectionDirty = false,
  canResetConnections = false,
  onRemoveConnection = null,
  onSaveConnections = null,
  onCancelConnections = null,
  onResetConnections = null,
  connectionHint = "",
  globalViewOpen = false,
  onGlobalViewOpenChange = null,
}) {
  const [activeTool, setActiveTool] = useState(null);
  const [template, setTemplate] = useState("through");
  const [arrowSize, setArrowSize] = useState(ARROW_SIZE_DEFAULT);
  const [panelPos, setPanelPos] = useState({ top: 0, left: 0 });
  const [toolHint, setToolHint] = useState("");
  const rootRef = useRef(null);
  const panelRef = useRef(null);
  const connectionsBtnRef = useRef(null);
  const connectionsPanelRef = useRef(null);
  const [connectionsPanelPos, setConnectionsPanelPos] = useState({ top: 0, left: 0 });
  const rotateHoldDelayRef = useRef(null);
  const rotateHoldIntervalRef = useRef(null);
  const mapMode = viewMode === "map";

  const updatePanelPos = () => {
    // Anchor to the legs/map stage top-left (same corner as the canvas chrome).
    const stage = document.querySelector("[data-bt-flow-stage]");
    if (stage) {
      const r = stage.getBoundingClientRect();
      setPanelPos({
        top: Math.round(r.top + 12),
        left: Math.round(r.left + 12),
      });
      return;
    }
    const el = rootRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPanelPos({
      top: Math.round(r.bottom + 8),
      left: Math.round(r.left),
    });
  };

  const updateConnectionsPanelPos = () => {
    const el = connectionsBtnRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setConnectionsPanelPos({
      top: Math.round(r.bottom + 8),
      left: Math.round(r.left),
    });
  };

  useLayoutEffect(() => {
    if (!activeTool || (activeTool !== "arrows" && activeTool !== "rotate")) {
      return undefined;
    }
    updatePanelPos();
    const onWin = () => updatePanelPos();
    window.addEventListener("resize", onWin);
    window.addEventListener("scroll", onWin, true);
    return () => {
      window.removeEventListener("resize", onWin);
      window.removeEventListener("scroll", onWin, true);
    };
  }, [activeTool]);

  useLayoutEffect(() => {
    if (!connectionEditMode || mapMode) return undefined;
    updateConnectionsPanelPos();
    const onWin = () => updateConnectionsPanelPos();
    window.addEventListener("resize", onWin);
    window.addEventListener("scroll", onWin, true);
    return () => {
      window.removeEventListener("resize", onWin);
      window.removeEventListener("scroll", onWin, true);
    };
  }, [connectionEditMode, mapMode]);

  useEffect(() => {
    if (connectionEditMode) setActiveTool(null);
  }, [connectionEditMode]);

  useEffect(() => {
    if (!activeTool) return undefined;
    const onDoc = (e) => {
      const t = e.target;
      if (rootRef.current?.contains(t)) return;
      if (panelRef.current?.contains(t)) return;
      setActiveTool(null);
    };
    const onKey = (e) => {
      if (e.key === "Escape") setActiveTool(null);
    };
    const timer = window.setTimeout(() => {
      document.addEventListener("mousedown", onDoc);
    }, 0);
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [activeTool]);

  useEffect(() => {
    if (!toolHint) return undefined;
    const t = window.setTimeout(() => setToolHint(""), 2200);
    return () => window.clearTimeout(t);
  }, [toolHint]);

  // Arrow tools only work in legs view.
  useEffect(() => {
    if (mapMode && (activeTool === "arrows" || activeTool === "rotate")) {
      setActiveTool(null);
    }
  }, [mapMode, activeTool]);

  const requireGridTools = () => {
    if (mapMode) {
      setToolHint("Switch to the legs view to use arrow tools");
      return null;
    }
    const api = toolsApiRef?.current;
    if (!api) {
      setToolHint("Switch to the legs view to use arrow tools");
      return null;
    }
    return api;
  };

  const onPickTemplate = (t) => {
    setTemplate(t);
    const api = requireGridTools();
    if (!api) return;
    api.placeTemplate?.(t);
  };

  const onRotateAction = (actionId, opts = {}) => {
    const api = requireGridTools();
    if (!api) return false;
    if (!api.hasSelection?.()) {
      setToolHint("Highlight an arrow first");
      return false;
    }
    return api.rotateSelected?.(actionId, opts) !== false;
  };

  const onFlipAction = (axis) => {
    const api = requireGridTools();
    if (!api) return false;
    if (!api.hasSelection?.()) {
      setToolHint("Highlight an arrow first");
      return false;
    }
    return api.flipSelected?.(axis) !== false;
  };

  const stopRotateHold = () => {
    const wasHolding =
      rotateHoldDelayRef.current != null || rotateHoldIntervalRef.current != null;
    if (rotateHoldDelayRef.current != null) {
      window.clearTimeout(rotateHoldDelayRef.current);
      rotateHoldDelayRef.current = null;
    }
    if (rotateHoldIntervalRef.current != null) {
      window.clearInterval(rotateHoldIntervalRef.current);
      rotateHoldIntervalRef.current = null;
    }
    if (wasHolding) {
      toolsApiRef?.current?.commitLayouts?.();
    }
  };

  const startRotateHold = (actionId) => {
    if (rotateHoldDelayRef.current != null) {
      window.clearTimeout(rotateHoldDelayRef.current);
      rotateHoldDelayRef.current = null;
    }
    if (rotateHoldIntervalRef.current != null) {
      window.clearInterval(rotateHoldIntervalRef.current);
      rotateHoldIntervalRef.current = null;
    }
    const ok = onRotateAction(actionId, { commit: false, bounce: true });
    if (!ok) return;
    rotateHoldDelayRef.current = window.setTimeout(() => {
      rotateHoldDelayRef.current = null;
      rotateHoldIntervalRef.current = window.setInterval(() => {
        const api = toolsApiRef?.current;
        if (!api?.hasSelection?.()) {
          stopRotateHold();
          return;
        }
        api.rotateSelected?.(actionId, { commit: false, bounce: false });
      }, ROTATE_HOLD_INTERVAL_MS);
    }, ROTATE_HOLD_DELAY_MS);
  };

  useEffect(() => () => stopRotateHold(), []);

  const onDeleteArrow = () => {
    const api = requireGridTools();
    if (!api) return;
    if (!api.hasSelection?.()) {
      setToolHint("Highlight an arrow first");
      return;
    }
    api.deleteSelected?.();
  };

  const panelBg = d
    ? "border-[#1e3052] bg-[#0a1525] text-slate-200 shadow-2xl"
    : "border-slate-200 bg-white text-slate-700 shadow-xl";

  const toolHintCls =
    "mt-1.5 whitespace-nowrap rounded-md border border-amber-500 bg-amber-100 px-2.5 py-1 text-center text-[11px] font-semibold text-amber-950 shadow-md";

  const closePanel = () => {
    setActiveTool(null);
  };

  const btnCls = (on, tone = "blue") => {
    if (on && tone === "amber") {
      return `inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold shadow-sm transition-colors ${
        d
          ? "border-amber-400/60 bg-amber-500/25 text-amber-100"
          : "border-amber-400 bg-amber-100 text-amber-900"
      }`;
    }
    if (on && tone === "cyan") {
      return `inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold shadow-sm transition-colors ${
        d
          ? "border-cyan-400/60 bg-cyan-500/25 text-cyan-100"
          : "border-cyan-400 bg-cyan-100 text-cyan-900"
      }`;
    }
    return `inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold shadow-sm transition-colors ${
      on
        ? d
          ? "border-blue-400/60 bg-blue-500/25 text-blue-100"
          : "border-blue-300 bg-blue-100 text-blue-800"
        : d
          ? "border-[#1e3052] bg-[#0b1730] text-slate-300 hover:border-slate-500 hover:bg-[#122447] hover:text-slate-100"
          : "border-slate-300 bg-white text-slate-600 hover:border-slate-400 hover:bg-slate-50 hover:text-slate-900"
    }`;
  };

  const dropdown =
    typeof document !== "undefined" && (activeTool === "arrows" || activeTool === "rotate")
      ? createPortal(
          <div
            ref={panelRef}
            style={{
              position: "fixed",
              top: panelPos.top,
              left: panelPos.left,
              transform: "none",
              zIndex: 200,
            }}
          >
            {activeTool === "arrows" ? (
              <div
                className={`flex max-w-[min(100vw-2rem,42rem)] flex-wrap items-center gap-2 rounded-xl border px-3 py-2 ${panelBg}`}
                role="dialog"
                aria-label="Arrow movement tools"
              >
                <span
                  className={`shrink-0 text-[11px] font-semibold ${d ? "text-amber-200/90" : "text-amber-700"}`}
                >
                  Movement:
                </span>

                <div className="flex flex-wrap items-end gap-1">
                  {ARROW_TEMPLATES.map((t) => {
                    const meta = ARROW_TEMPLATE_META[t];
                    const on = template === t;
                    return (
                      <button
                        key={t}
                        type="button"
                        onClick={() => onPickTemplate(t)}
                        className={`flex min-w-[3.75rem] flex-col items-center gap-1 rounded-lg px-2.5 py-2 transition-colors ${
                          on
                            ? d
                              ? "bg-blue-500/20 ring-1 ring-inset ring-blue-400/60"
                              : "bg-blue-50 ring-1 ring-inset ring-blue-300"
                            : d
                              ? "hover:bg-[#122447]"
                              : "hover:bg-slate-50"
                        }`}
                        aria-pressed={on}
                        title={`Plot ${meta.label} on legs view`}
                      >
                        <MovementGlyph template={t} color={meta.color} active={on} />
                        <span className={`text-[10px] font-semibold leading-none ${theme.textSub}`}>
                          {TEMPLATE_SHORT_LABEL[t] || meta.label}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div
                  className={`mx-0.5 hidden h-8 w-px sm:block ${d ? "bg-[#1e3052]" : "bg-slate-200"}`}
                  aria-hidden
                />

                <div className="flex min-w-[9rem] flex-1 items-center gap-2 sm:min-w-[11rem]">
                  <span className={`shrink-0 text-[11px] font-semibold ${theme.textSub}`}>Size</span>
                  <input
                    type="range"
                    min={ARROW_SIZE_MIN}
                    max={ARROW_SIZE_MAX}
                    step={1}
                    value={arrowSize}
                    onChange={(e) => {
                      const next = Number(e.target.value);
                      setArrowSize(next);
                      const api = requireGridTools();
                      api?.setArrowSize?.(next);
                    }}
                    className="h-1.5 w-full min-w-[4.5rem] cursor-pointer accent-blue-500"
                    aria-label="Arrow size"
                  />
                  <span
                    className={`w-9 shrink-0 text-right text-[11px] font-semibold tabular-nums ${theme.text}`}
                  >
                    {arrowSize} m
                  </span>
                </div>

                <button
                  type="button"
                  onClick={onDeleteArrow}
                  className={`inline-flex h-8 items-center gap-1 rounded-md border px-2 text-[11px] font-semibold transition-colors ${
                    d
                      ? "border-red-500/40 text-red-300 hover:bg-red-500/15"
                      : "border-red-300 text-red-700 hover:bg-red-50"
                  }`}
                  title="Delete highlighted arrow (Delete key)"
                  aria-label="Delete highlighted arrow"
                >
                  <IconTrash />
                  Delete
                </button>

                <PanelCloseButton d={d} onClick={closePanel} label="Close arrow tools" />
              </div>
            ) : null}

            {activeTool === "rotate" ? (
              <div
                className={`flex flex-wrap items-center gap-1 rounded-xl border px-2 py-1.5 ${panelBg}`}
                role="menu"
                aria-label="Rotate arrows"
              >
                <span
                  className={`shrink-0 px-1.5 text-[11px] font-semibold ${
                    d ? "text-amber-200/90" : "text-amber-700"
                  }`}
                >
                  Rotate:
                </span>
                {ROTATE_ACTIONS.map((action) => (
                  <button
                    key={action.id}
                    type="button"
                    role="menuitem"
                    title={action.title}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.currentTarget.setPointerCapture?.(e.pointerId);
                      startRotateHold(action.id);
                    }}
                    onPointerUp={() => stopRotateHold()}
                    onPointerCancel={() => stopRotateHold()}
                    onPointerLeave={() => stopRotateHold()}
                    className={`select-none rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                      d ? "text-slate-200 hover:bg-[#122447]" : "text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {action.label}
                  </button>
                ))}
                <div
                  className={`mx-0.5 hidden h-6 w-px sm:block ${d ? "bg-[#1e3052]" : "bg-slate-200"}`}
                  aria-hidden
                />
                <button
                  type="button"
                  role="menuitem"
                  title="Flip horizontal (mirror left ↔ right)"
                  onClick={() => onFlipAction("x")}
                  className={`inline-flex h-8 w-8 select-none items-center justify-center rounded-md transition-colors ${
                    d ? "text-slate-200 hover:bg-[#122447]" : "text-slate-700 hover:bg-slate-100"
                  }`}
                  aria-label="Flip horizontal"
                >
                  <IconFlipHorizontal />
                </button>
                <button
                  type="button"
                  role="menuitem"
                  title="Flip vertical (mirror up ↕ down)"
                  onClick={() => onFlipAction("y")}
                  className={`inline-flex h-8 w-8 select-none items-center justify-center rounded-md transition-colors ${
                    d ? "text-slate-200 hover:bg-[#122447]" : "text-slate-700 hover:bg-slate-100"
                  }`}
                  aria-label="Flip vertical"
                >
                  <IconFlipVertical />
                </button>
                <PanelCloseButton d={d} onClick={closePanel} label="Close rotate tools" />
              </div>
            ) : null}

            {toolHint ? (
              <p className={toolHintCls}>
                {toolHint}
              </p>
            ) : null}
          </div>,
          document.body,
        )
      : toolHint && typeof document !== "undefined"
        ? createPortal(
            <div
              style={{
                position: "fixed",
                top: panelPos.top,
                left: panelPos.left,
                transform: "none",
                zIndex: 200,
              }}
            >
              <p className={`whitespace-nowrap rounded-lg border border-amber-500 bg-amber-100 px-3 py-1.5 text-center text-[11px] font-semibold text-amber-950 shadow-md`}>
                {toolHint}
              </p>
            </div>,
            document.body,
          )
        : null;

  const connectionsMenuCls = d
    ? "text-slate-200 hover:bg-[#122447]"
    : "text-slate-700 hover:bg-slate-100";

  const connectionsDropdown =
    connectionEditMode && !mapMode && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={connectionsPanelRef}
            style={{
              position: "fixed",
              top: connectionsPanelPos.top,
              left: connectionsPanelPos.left,
              transform: "none",
              zIndex: 200,
            }}
          >
            <div
              className={`flex max-w-[min(100vw-2rem,36rem)] flex-col gap-1.5 rounded-xl border px-2 py-1.5 ${panelBg}`}
              role="menu"
              aria-label="Edit diagram connections"
            >
              <div className="flex flex-wrap items-center gap-1">
                <span
                  className={`shrink-0 px-1.5 text-[11px] font-semibold ${
                    d ? "text-cyan-200/90" : "text-cyan-800"
                  }`}
                >
                  Connections:
                </span>
              <button
                type="button"
                role="menuitem"
                onClick={() => onRemoveConnection?.()}
                disabled={!connectionSelected}
                title="Remove the selected dashed connection"
                className={`select-none rounded-md px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${connectionsMenuCls}`}
              >
                Remove
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => onResetConnections?.()}
                disabled={!canResetConnections}
                title="Restore the original system-generated connections"
                className={`select-none rounded-md px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${connectionsMenuCls}`}
              >
                Reset to auto
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => onSaveConnections?.()}
                title="Save connection corrections. Traffic counts are not changed."
                className={`select-none rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  connectionDirty
                    ? d
                      ? "bg-cyan-500/25 text-cyan-100 hover:bg-cyan-500/35"
                      : "bg-cyan-100 text-cyan-900 hover:bg-cyan-200"
                    : connectionsMenuCls
                }`}
              >
                Save
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => onCancelConnections?.()}
                title="Discard unsaved connection edits"
                className={`select-none rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${connectionsMenuCls}`}
              >
                Cancel
              </button>
              </div>
              <p
                className={`px-1.5 text-[11px] font-medium leading-snug ${
                  d ? "text-cyan-100/90" : "text-cyan-900"
                }`}
              >
                {connectionHint
                  || "Click a dashed line to select both locations, or pick two locations to add a connection"}
              </p>
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <div ref={rootRef} className={`relative flex items-center ${className}`}>
      <div className="flex items-center gap-2.5" role="toolbar" aria-label="Map tools">
        {/* Arrow tools only in Grid view — main map shows the view toggle alone. */}
        {!mapMode
          ? DROPDOWN_TOOLS.map((t) => {
            const on = activeTool === t.id;
            const Icon = TOOL_ICONS[t.id];
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  if (connectionEditMode) return;
                  setActiveTool((prev) => (prev === t.id ? null : t.id));
                }}
                className={btnCls(on)}
                aria-pressed={on}
                aria-expanded={on && (t.id === "arrows" || t.id === "rotate")}
                title={t.title}
              >
                {Icon ? <Icon className="shrink-0 opacity-90" /> : null}
                {t.label}
              </button>
            );
          })
          : null}
        {!mapMode ? (
        <button
          ref={connectionsBtnRef}
          type="button"
          onClick={() => {
            setActiveTool(null);
            onConnectionEditModeChange?.(!connectionEditMode);
          }}
          className={btnCls(connectionEditMode, "cyan")}
          aria-pressed={connectionEditMode}
          aria-expanded={connectionEditMode}
          title={
            connectionEditMode
              ? "Editing diagram connections — unselect one end, then pick the new location"
              : "Edit diagram connections — fix dashed links between locations"
          }
        >
          <IconConnections className="shrink-0 opacity-90" />
          Edit Connections
        </button>
        ) : null}
        <button
          type="button"
          onClick={() => onIterateModeChange?.(!iterateMode)}
          className={btnCls(iterateMode, "amber")}
          aria-pressed={iterateMode}
          title={
            iterateMode
              ? "Iterate Mode on — click pins to select or deselect for Iterate"
              : "Iterate Mode — click pins on the map or grid to select for Iterate"
          }
        >
          <IconIterate className="shrink-0 opacity-90" />
          Iterate Mode
        </button>
        {mapMode && iterateMode && selectedCount > 0 ? (
          <button
            type="button"
            onClick={() => onClearSelectedPins?.()}
            className={btnCls(false)}
            title="Clear all selected Iterate pins. Map position, zoom, and filters stay the same."
          >
            <IconTrash className="shrink-0 opacity-90" />
            Clear selected pins
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => onGlobalViewOpenChange?.(!globalViewOpen)}
          className={btnCls(globalViewOpen)}
          aria-pressed={globalViewOpen}
          title={
            globalViewOpen
              ? "Global View is open — close the all-locations overview"
              : "Global View — all locations side by side with connection percentages and flagged data"
          }
        >
          <IconGlobalView className="shrink-0 opacity-90" />
          Global View
        </button>
        {BT_FLOW_GRID_VIEW_ENABLED ? (
        <button
          type="button"
          onClick={() => {
            const next = mapMode ? "legs" : "map";
            onViewModeChange?.(next);
            setActiveTool(null);
          }}
          className={btnCls(mapMode)}
          aria-pressed={mapMode}
          title={mapMode ? "Switch to legs / grid view" : "Show the whole Google Map"}
        >
          {mapMode ? (
            <IconGrid className="shrink-0 opacity-90" />
          ) : (
            <IconMap className="shrink-0 opacity-90" />
          )}
          {mapMode ? "Grid view" : "View Whole Map"}
        </button>
        ) : null}
      </div>
      {dropdown}
      {connectionsDropdown}
    </div>
  );
}
