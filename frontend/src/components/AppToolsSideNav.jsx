import { useEffect, useState } from "react";
import { MoonIcon, SunIcon } from "./icons.jsx";
import { getEnabledSidebarNavTabs, SIDEBAR_NAV_ENABLED } from "../lib/featureFlags.js";

const STORAGE_KEY = "bt-tools-nav-open";
const WIDTH_OPEN = 220;
const WIDTH_CLOSED = 56;

function IconRaw({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4.379a1.5 1.5 0 0 1 1.06.44l1.122 1.12A1.5 1.5 0 0 0 12.121 8H19.5A1.5 1.5 0 0 1 21 9.5v8A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5v-10Z" />
    </svg>
  );
}

function IconDeliverable({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="M8 7h8M8 11h8M8 15h5" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M6 4.75h9.5L18.5 8v11.25A1.75 1.75 0 0 1 16.75 21H6A1.75 1.75 0 0 1 4.25 19.25V6.5A1.75 1.75 0 0 1 6 4.75Z" />
    </svg>
  );
}

function IconAnalytics({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 19.5v-6M10 19.5V9M15.5 19.5V5.5M21 19.5H3" />
    </svg>
  );
}

function IconPanel({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 7h16M4 12h10M4 17h16" />
    </svg>
  );
}

function IconCollapse({ className, open }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden>
      {open ? (
        <path strokeLinecap="round" strokeLinejoin="round" d="M15 6 9 12l6 6" />
      ) : (
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 6l6 6-6 6" />
      )}
    </svg>
  );
}

export function ThemeModeToggle({ d, onToggle, compact = false }) {
  const label = d ? "Switch to light mode" : "Switch to dark mode";

  if (compact) {
    return (
      <button
        type="button"
        role="switch"
        aria-checked={d}
        title={label}
        aria-label={label}
        onClick={onToggle}
        className={`relative flex h-7 w-10 shrink-0 items-center rounded-full border p-0.5 transition-colors duration-200 ${
          d
            ? "border-[#1e3052] bg-[#0a1525]"
            : "border-[#c5d0de] bg-[#e4ebf4]"
        }`}
      >
        <span
          className={`pointer-events-none absolute top-0.5 flex h-5 w-5 items-center justify-center rounded-full shadow-sm transition-[left,right,background-color,color] duration-200 ${
            d
              ? "left-auto right-0.5 bg-slate-700 text-amber-300"
              : "left-0.5 right-auto bg-white text-amber-500"
          }`}
        >
          {d ? <MoonIcon /> : <SunIcon />}
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={d}
      title={label}
      aria-label={label}
      onClick={onToggle}
      className={`flex w-full shrink-0 items-center gap-1 rounded-full border p-1.5 transition-colors duration-200 ${
        d ? "border-[#1e3052] bg-[#0a1525]" : "border-[#c5d0de] bg-white"
      }`}
    >
      <span
        className={`flex min-w-0 flex-1 items-center justify-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-semibold transition-colors duration-200 ${
          !d
            ? "bg-amber-100 text-amber-800 shadow-sm"
            : "text-slate-500"
        }`}
      >
        <SunIcon />
        Light
      </span>
      <span
        className={`flex min-w-0 flex-1 items-center justify-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] font-semibold transition-colors duration-200 ${
          d
            ? "bg-slate-700 text-slate-100 shadow-sm"
            : "text-slate-500"
        }`}
      >
        <MoonIcon />
        Dark
      </span>
    </button>
  );
}

const ICONS = {
  raw: IconRaw,
  deliverable: IconDeliverable,
  analytics: IconAnalytics,
};

/**
 * Full-height collapsible tools sidebar (Claude-style icons when closed).
 * Defaults to expanded on each app open. Content width is locked to the
 * closed-rail size and re-centered in the space beside the current nav.
 */
export default function AppToolsSideNav({
  d,
  theme,
  activeId,
  onSelect,
  userName,
  userTitle,
  onToggleTheme,
}) {
  const [open, setOpen] = useState(true);
  const items = getEnabledSidebarNavTabs();
  const width = open ? WIDTH_OPEN : WIDTH_CLOSED;

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, open ? "1" : "0");
    } catch {
      // ignore
    }
  }, [open]);

  useEffect(() => {
    if (!SIDEBAR_NAV_ENABLED || !items.length) {
      document.documentElement.style.setProperty("--bt-tools-nav-w", "0px");
      document.documentElement.style.setProperty("--bt-tools-nav-rail", "0px");
      return undefined;
    }
    document.documentElement.style.setProperty("--bt-tools-nav-w", `${width}px`);
    // Stable width basis for APP_SHELL (closed rail), independent of open/closed.
    document.documentElement.style.setProperty("--bt-tools-nav-rail", `${WIDTH_CLOSED}px`);
    return () => {
      document.documentElement.style.setProperty("--bt-tools-nav-w", "0px");
      document.documentElement.style.setProperty("--bt-tools-nav-rail", "0px");
    };
  }, [width, items.length]);

  if (!SIDEBAR_NAV_ENABLED || !items.length) return null;

  return (
    <aside
      className={`fixed inset-y-0 left-0 z-[55] flex flex-col overflow-x-hidden overflow-y-hidden border-r transition-[width] duration-200 ease-out ${
        d ? "border-[#1e3052] bg-[#081020]" : "border-[#c5d0de] bg-[#f0f4f9]"
      }`}
      style={{ width }}
      aria-label="Main navigation"
    >
      <div
        className={`flex shrink-0 items-center pb-4 ${
          open ? "px-3.5 pt-5" : "justify-center px-2 pt-3"
        }`}
      >
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors ${
            d
              ? "text-slate-300 hover:bg-[#0f1c30] hover:text-white"
              : "text-slate-600 hover:bg-[#e4ebf4] hover:text-slate-900"
          }`}
          aria-expanded={open}
          title={open ? "Collapse sidebar" : "Expand sidebar"}
        >
          <IconCollapse className="h-5 w-5" open={open} />
        </button>
        {open ? (
          <div className="min-w-0 flex-1 pl-2 mx-3">
            <img
              src="/static/nds-logo.png"
              alt="NDS"
              className={`h-8 w-auto max-w-full object-contain object-left ${
                d ? "" : "brightness-0"
              }`}
            />
          </div>
        ) : null}
      </div>

      <nav
        className={`flex min-h-0 flex-col gap-2.5 ${
          open ? "overflow-y-auto px-3.5" : "overflow-hidden px-2"
        }`}
        aria-label="Workspaces"
      >
        {items.map((item) => {
          const active = item.id === activeId;
          const Icon = ICONS[item.id] || IconPanel;
          return (
            <button
              key={item.id}
              type="button"
              title={item.title}
              aria-current={active ? "page" : undefined}
              onClick={() => onSelect(item.id)}
              className={`group flex max-w-full items-center py-3 text-left transition-colors ${
                open
                  ? `gap-3 rounded-xl px-2.5 ${
                      active
                        ? d
                          ? "bg-blue-600/20 text-blue-200"
                          : "bg-blue-100/80 text-blue-800"
                        : d
                          ? "text-slate-400 hover:bg-[#0f1c30] hover:text-slate-100"
                          : "text-slate-600 hover:bg-[#e4ebf4] hover:text-slate-900"
                    }`
                  : "justify-center self-center px-0"
              }`}
            >
              <span
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors ${
                  active
                    ? d
                      ? "bg-blue-600/30 text-blue-200"
                      : "bg-blue-100 text-blue-800"
                    : d
                      ? "bg-[#0a1525] text-slate-300 group-hover:bg-[#0f1c30] group-hover:text-slate-100"
                      : "bg-[#e4ebf4] text-slate-600 group-hover:bg-[#d8e1ed] group-hover:text-slate-900"
                }`}
              >
                <Icon className="h-5 w-5" />
              </span>
              {open ? (
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{item.label}</span>
                  <span className={`mt-0.5 block truncate text-[10px] font-normal ${theme.textMuted}`}>
                    {item.id === "raw"
                      ? "CSV · TRJ · PRN · TXT"
                      : item.id === "deliverable"
                        ? "Final deliverable files"
                        : "Explore uploaded data"}
                  </span>
                </span>
              ) : null}
            </button>
          );
        })}
      </nav>

      <div
        className={`mt-auto flex h-14 shrink-0 items-center ${
          open ? "gap-2 px-3.5" : "justify-center overflow-hidden px-2"
        }`}
      >
        {open && userName ? (
          <div className="min-w-0 flex-1" title={userTitle || userName}>
            <div
              className={`truncate text-sm font-semibold leading-snug ${
                d ? "text-slate-100" : "text-slate-800"
              }`}
            >
              {userName}
            </div>
            {userTitle ? (
              <div
                className={`mt-0.5 truncate text-xs leading-snug ${
                  d ? "text-slate-400" : "text-slate-500"
                }`}
              >
                {userTitle}
              </div>
            ) : null}
          </div>
        ) : null}
        <ThemeModeToggle d={d} onToggle={onToggleTheme} compact />
      </div>
    </aside>
  );
}
