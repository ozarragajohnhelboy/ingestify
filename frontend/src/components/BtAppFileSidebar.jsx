import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { BtFileExplorerTree } from "./BtFileExplorerTree.jsx";

const BtAppFileSidebarContext = createContext(null);

export const BT_FILE_SIDEBAR_WIDTH_PX = 260;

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
      className={`fixed left-3 top-3 z-[60] flex h-8 w-8 items-center justify-center rounded-lg border shadow-md transition-colors ${
        d
          ? "border-[#1e3052] bg-[#081020] text-slate-300 hover:bg-[#1e3052]/80 hover:text-white"
          : "border-slate-300 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900"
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
 * width is 0 and the column recenters.
 */
export function BtAppFileSidebarProvider({ children, d, bgClass = "" }) {
  const [session, setSession] = useState(null);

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
  const active = Boolean(session?.files?.length);

  return (
    <BtAppFileSidebarContext.Provider value={value}>
      <div
        className={`flex min-h-screen transition-colors duration-300 ${bgClass}`}
        style={{ ["--bt-file-sidebar-w"]: active && open ? `${BT_FILE_SIDEBAR_WIDTH_PX}px` : "0px" }}
      >
        <div
          className="sticky top-0 z-40 h-screen shrink-0 overflow-hidden transition-[width] duration-200 ease-out"
          style={{ width: active && open ? BT_FILE_SIDEBAR_WIDTH_PX : 0 }}
          aria-hidden={!active || !open}
        >
          {active && open && session ? (
            <div className="h-full" style={{ width: BT_FILE_SIDEBAR_WIDTH_PX }}>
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
