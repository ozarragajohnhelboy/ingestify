import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BtFileExplorerTree } from "./BtFileExplorerTree.jsx";

const BtAppFileSidebarContext = createContext(null);

export const BT_FILE_SIDEBAR_DEFAULT_WIDTH_PX = 260;
export const BT_FILE_SIDEBAR_MIN_WIDTH_PX = 200;
export const BT_FILE_SIDEBAR_MAX_WIDTH_PX = 520;
/** @deprecated use BT_FILE_SIDEBAR_DEFAULT_WIDTH_PX */
export const BT_FILE_SIDEBAR_WIDTH_PX = BT_FILE_SIDEBAR_DEFAULT_WIDTH_PX;

/** Closed-rail inset on each side of the burger (matches `left-3` / 0.75rem). */
const BURGER_INSET_PX = 12;
const BURGER_SIZE_PX = 32;
/** Left inset + icon + matching right inset so the closed burger does not overlap the page. */
export const BT_FILE_SIDEBAR_CLOSED_GUTTER_PX = BURGER_INSET_PX + BURGER_SIZE_PX + BURGER_INSET_PX;

const WIDTH_STORAGE_KEY = "bt-file-sidebar-width";

function clampSidebarWidth(px) {
  const n = Number(px);
  if (!Number.isFinite(n)) return BT_FILE_SIDEBAR_DEFAULT_WIDTH_PX;
  return Math.min(BT_FILE_SIDEBAR_MAX_WIDTH_PX, Math.max(BT_FILE_SIDEBAR_MIN_WIDTH_PX, Math.round(n)));
}

function readStoredWidth() {
  try {
    const raw = localStorage.getItem(WIDTH_STORAGE_KEY);
    if (raw == null) return BT_FILE_SIDEBAR_DEFAULT_WIDTH_PX;
    return clampSidebarWidth(raw);
  } catch {
    return BT_FILE_SIDEBAR_DEFAULT_WIDTH_PX;
  }
}

function BurgerIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
      <line x1="4" y1="7" x2="20" y2="7" />
      <line x1="4" y1="12" x2="20" y2="12" />
      <line x1="4" y1="17" x2="20" y2="17" />
    </svg>
  );
}

/** Fixed burger — always vertically centered in the sticky app header (h-14). */
function FileExplorerBurger({ open, onToggle, d }) {
  return createPortal(
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-label={open ? "Hide file explorer" : "Show file explorer"}
      title={open ? "Hide file explorer" : "Show file explorer"}
      className={`fixed left-[calc(var(--bt-tools-nav-w,0px)+0.75rem)] top-3 z-[60] flex h-8 w-8 items-center justify-center rounded-lg border shadow-md transition-[left] duration-200 ${
        d
          ? "border-[#1e3052] bg-[#081020] text-slate-300 hover:bg-[#1e3052]/80 hover:text-white"
          : "border-[#c5d0de] bg-[#f4f7fb] text-slate-600 hover:bg-[#e8eef5] hover:text-slate-900"
      }`}
    >
      <BurgerIcon className="h-4 w-4" />
    </button>,
    document.body,
  );
}

/**
 * App-level host for the Data Visual folder tree.
 * Lives in the far-left viewport gutter (outside APP_SHELL). While open it
 * takes horizontal space so the centered app column shifts right; when closed
 * a slim gutter (icon + matching left/right inset) keeps the burger from
 * overlapping the page. Drag the right edge to resize.
 */
export function BtAppFileSidebarProvider({ children, d, bgClass = "" }) {
  const [session, setSession] = useState(null);
  const [widthPx, setWidthPx] = useState(readStoredWidth);
  const [resizing, setResizing] = useState(false);
  const dragRef = useRef(null);

  const publish = useCallback((next) => {
    setSession(next);
  }, []);

  const clear = useCallback(() => {
    setSession(null);
  }, []);

  const value = useMemo(
    () => ({ publish, clear, session, d }),
    [publish, clear, session, d],
  );

  const open = Boolean(session?.open);
  const active = Boolean(session && (session.loading || session.files?.length));
  const shown = active && open;
  const panelWidth = shown ? widthPx : active ? BT_FILE_SIDEBAR_CLOSED_GUTTER_PX : 0;

  useEffect(() => {
    if (!resizing) return undefined;

    const onMove = (event) => {
      const start = dragRef.current;
      if (!start) return;
      setWidthPx(clampSidebarWidth(start.width + (event.clientX - start.x)));
    };

    const onUp = () => {
      setResizing(false);
      dragRef.current = null;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [resizing]);

  useEffect(() => {
    if (resizing) return;
    try {
      localStorage.setItem(WIDTH_STORAGE_KEY, String(widthPx));
    } catch {
      /* ignore quota / private mode */
    }
  }, [widthPx, resizing]);

  const onResizePointerDown = useCallback(
    (event) => {
      event.preventDefault();
      event.stopPropagation();
      dragRef.current = { x: event.clientX, width: widthPx };
      setResizing(true);
    },
    [widthPx],
  );

  return (
    <BtAppFileSidebarContext.Provider value={value}>
      <div
        className={`flex min-h-screen transition-[margin-left,colors] duration-200 ease-out ${bgClass}`}
        style={{
          ["--bt-file-sidebar-w"]: `${panelWidth}px`,
          marginLeft: "var(--bt-tools-nav-w, 0px)",
        }}
      >
        <div
          className={`relative sticky top-0 z-40 h-screen shrink-0 overflow-hidden ${
            resizing ? "" : "transition-[width] duration-200 ease-out"
          }`}
          style={{ width: panelWidth }}
          aria-hidden={!shown}
        >
          {shown && session ? (
            <div className="flex h-full" style={{ width: widthPx }}>
              <div className="min-h-0 min-w-0 flex-1">
                <BtFileExplorerTree
                  files={session.files}
                  selectedIndex={session.selectedIndex}
                  onSelect={session.onSelect}
                  open
                  onToggle={session.onToggle}
                  projectId={session.projectId}
                  d={d}
                  variant="app"
                  hideBurger
                  loading={Boolean(session.loading)}
                  loadingPercent={session.loadingPercent}
                />
              </div>
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize file explorer"
                title="Drag to resize"
                onPointerDown={onResizePointerDown}
                className={`w-1.5 shrink-0 cursor-col-resize touch-none self-stretch ${
                  d ? "hover:bg-sky-500/40" : "hover:bg-sky-400/50"
                } ${resizing ? (d ? "bg-sky-500/50" : "bg-sky-400/60") : "bg-transparent"}`}
              />
            </div>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-1 flex-col">{children}</div>
      </div>

      {active && session ? (
        <FileExplorerBurger open={open} onToggle={session.onToggle} d={d} />
      ) : null}
    </BtAppFileSidebarContext.Provider>
  );
}

export function useBtAppFileSidebar() {
  const ctx = useContext(BtAppFileSidebarContext);
  if (!ctx) {
    return { publish: () => {}, clear: () => {}, session: null };
  }
  return ctx;
}
