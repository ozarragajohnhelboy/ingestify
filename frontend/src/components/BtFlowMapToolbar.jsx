import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ARROW_TEMPLATE_META,
  ARROW_TEMPLATES,
  arrowTemplateSvgMarkup,
} from "../lib/flowArrowDraw.js";

const TOOLS = [
  { id: "arrows", label: "Arrows", title: "Arrow tools" },
  { id: "grid", label: "Grid", title: "Grid tools (coming soon)" },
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
  { id: "flip", label: "Flip", title: "Flip arrow 180°", hold: false },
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

function IconGrid({ className = "" }) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M4 4h6v6H4V4zm10 0h6v6h-6V4zM4 14h6v6H4v-6zm10 0h6v6h-6v-6z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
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

const TOOL_ICONS = {
  arrows: IconArrows,
  grid: IconGrid,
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
      <g dangerouslySetInnerHTML={{ __html: mark.body }} />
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
 * Header map tools (Arrows / Grid / Rotate).
 * When View Grid Map is open, toolsApiRef exposes place / rotate / delete.
 */
export function BtFlowMapToolbar({ theme, d, className = "", toolsApiRef = null }) {
  const [activeTool, setActiveTool] = useState(null);
  const [template, setTemplate] = useState("through");
  const [arrowSize, setArrowSize] = useState(ARROW_SIZE_DEFAULT);
  const [panelPos, setPanelPos] = useState({ top: 0, left: 0 });
  const [toolHint, setToolHint] = useState("");
  const rootRef = useRef(null);
  const panelRef = useRef(null);
  const rotateHoldDelayRef = useRef(null);
  const rotateHoldIntervalRef = useRef(null);

  const updatePanelPos = () => {
    const el = rootRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPanelPos({
      top: Math.round(r.bottom + 8),
      left: Math.round(r.left + r.width / 2),
    });
  };

  useLayoutEffect(() => {
    if (!activeTool || (activeTool !== "arrows" && activeTool !== "rotate" && activeTool !== "grid")) {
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

  const requireGridTools = () => {
    const api = toolsApiRef?.current;
    if (!api) {
      setToolHint("Open View Traffic Flow on a pin first");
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

  const closePanel = () => setActiveTool(null);

  const dropdown =
    typeof document !== "undefined" &&
    (activeTool === "arrows" || activeTool === "rotate" || activeTool === "grid")
      ? createPortal(
          <div
            ref={panelRef}
            style={{
              position: "fixed",
              top: panelPos.top,
              left: panelPos.left,
              transform: "translateX(-50%)",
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
                        title={`Plot ${meta.label} on traffic flow map`}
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
                    onChange={(e) => setArrowSize(Number(e.target.value))}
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
                className={`flex items-center gap-1 rounded-xl border px-2 py-1.5 ${panelBg}`}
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
                    onClick={action.hold ? undefined : () => onRotateAction(action.id)}
                    onPointerDown={
                      action.hold
                        ? (e) => {
                            e.preventDefault();
                            e.currentTarget.setPointerCapture?.(e.pointerId);
                            startRotateHold(action.id);
                          }
                        : undefined
                    }
                    onPointerUp={action.hold ? () => stopRotateHold() : undefined}
                    onPointerCancel={action.hold ? () => stopRotateHold() : undefined}
                    onPointerLeave={action.hold ? () => stopRotateHold() : undefined}
                    className={`select-none rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                      d ? "text-slate-200 hover:bg-[#122447]" : "text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {action.label}
                  </button>
                ))}
                <PanelCloseButton d={d} onClick={closePanel} label="Close rotate tools" />
              </div>
            ) : null}

            {activeTool === "grid" ? (
              <div
                className={`whitespace-nowrap rounded-lg border px-3 py-1.5 text-[11px] ${panelBg} ${theme.textSub}`}
              >
                Coming soon
              </div>
            ) : null}

            {toolHint ? (
              <p
                className={`mt-1.5 text-center text-[11px] font-medium ${
                  d ? "text-amber-200" : "text-amber-800"
                }`}
              >
                {toolHint}
              </p>
            ) : null}
          </div>,
          document.body,
        )
      : null;

  return (
    <div ref={rootRef} className={`relative flex items-center ${className}`}>
      <div className="flex items-center gap-2.5" role="toolbar" aria-label="Map tools">
        {TOOLS.map((t) => {
          const on = activeTool === t.id;
          const Icon = TOOL_ICONS[t.id];
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTool((prev) => (prev === t.id ? null : t.id))}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold shadow-sm transition-colors ${
                on
                  ? d
                    ? "border-blue-400/60 bg-blue-500/25 text-blue-100"
                    : "border-blue-300 bg-blue-100 text-blue-800"
                  : d
                    ? "border-[#1e3052] bg-[#0b1730] text-slate-300 hover:border-slate-500 hover:bg-[#122447] hover:text-slate-100"
                    : "border-slate-300 bg-white text-slate-600 hover:border-slate-400 hover:bg-slate-50 hover:text-slate-900"
              }`}
              aria-pressed={on}
              aria-expanded={on && (t.id === "arrows" || t.id === "rotate" || t.id === "grid")}
              title={t.title}
            >
              {Icon ? <Icon className="shrink-0 opacity-90" /> : null}
              {t.label}
            </button>
          );
        })}
      </div>
      {dropdown}
    </div>
  );
}
