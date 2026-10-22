import { useState } from "react";
import { Spinner } from "./icons.jsx";

/** @param {boolean} isDark */
function panelTone(isDark) {
  return {
    introBox: isDark
      ? "border border-amber-700/40 bg-amber-950/25 text-amber-100"
      : "border border-amber-300/70 bg-amber-50/80 text-amber-950",
    introLead: isDark ? "text-amber-100" : "text-amber-950",
    introSub: isDark ? "text-amber-200/85" : "text-amber-800",
    dayShell: isDark
      ? "border-[#24304a] bg-[#0a1020]/55"
      : "border-amber-300/80 bg-amber-50/50",
    dayHover: isDark ? "hover:bg-[#0c1424]/80" : "hover:bg-amber-100/70",
    locShell: isDark
      ? "border-[#1e3052] bg-[#0a1020]/40"
      : "border-amber-200/80 bg-white/70",
    locHover: isDark ? "hover:bg-[#0c1424]/80" : "hover:bg-amber-50/80",
    locTitle: isDark ? "text-slate-100" : "text-slate-900",
    dayTitle: isDark ? "text-amber-100" : "text-amber-950",
    locBorder: isDark ? "border-[#1e3052]" : "border-amber-100",
    dayBorder: isDark ? "border-[#24304a]" : "border-amber-200",
    issueCard: isDark
      ? "border-[#24304a] bg-[#070d1a]/70"
      : "border-slate-200 bg-white",
    body: isDark ? "text-slate-300" : "text-slate-600",
    code: isDark ? "bg-[#141c30] text-slate-200" : "bg-slate-100 text-slate-800",
    chevron: isDark ? "text-amber-300/70" : "text-amber-700/70",
    blockingBadge: isDark ? "bg-red-500/20 text-red-300" : "bg-red-100 text-red-800",
    reviewBadge: isDark ? "bg-amber-500/20 text-amber-200" : "bg-amber-100 text-amber-900",
    blockingTag: isDark ? "bg-red-500/15 text-red-300" : "bg-red-50 text-red-700",
    reviewTag: isDark ? "bg-amber-500/15 text-amber-200" : "bg-amber-50 text-amber-900",
    missOld: isDark ? "text-red-400" : "text-red-600",
    missNew: isDark ? "text-emerald-400" : "text-emerald-700",
    muted: isDark ? "text-slate-500" : "text-slate-400",
  };
}

function CountBadge({ blockingCount, reviewCount, tone }) {
  const total = blockingCount + reviewCount;
  if (!total) return null;
  return (
    <span
      className={`inline-flex min-w-[1.25rem] items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums sm:text-[11px] ${
        blockingCount > 0 ? tone.blockingBadge : tone.reviewBadge
      }`}
      aria-label={`${total} issue${total === 1 ? "" : "s"}`}
    >
      {total}
    </span>
  );
}

function IssueTag({ tag, severity, tone }) {
  const blocking = severity === "blocking";
  return (
    <span
      className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wide ${
        blocking ? tone.blockingTag : tone.reviewTag
      }`}
    >
      {tag}
    </span>
  );
}

function IssueCard({ issue, tone }) {
  return (
    <div className={`rounded-lg border px-3 py-2.5 ${tone.issueCard}`}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <p className={`font-semibold ${tone.locTitle}`}>{issue.title}</p>
        <IssueTag tag={issue.tag} severity={issue.severity} tone={tone} />
      </div>
      <p className={`mt-1.5 text-xs leading-relaxed ${tone.body}`}>
        {issue.description.split(/(`[^`]+`)/g).map((part, idx) =>
          part.startsWith("`") && part.endsWith("`") ? (
            <code key={idx} className={`rounded px-1 font-mono text-[11px] ${tone.code}`}>
              {part.slice(1, -1)}
            </code>
          ) : (
            <span key={idx}>{part}</span>
          ),
        )}
      </p>
      {issue.kind === "misspelled" && issue.token && issue.expected ? (
        <p className="mt-2 break-all text-xs font-mono">
          <span className={`${tone.missOld} line-through`}>{issue.token}</span>
          <span className={`mx-2 ${tone.muted}`}>→</span>
          <span className={tone.missNew}>{issue.expected}</span>
        </p>
      ) : null}
    </div>
  );
}

function IntroBanner({ intro, tone }) {
  if (!intro?.lead) return null;
  return (
    <div className={`rounded-lg px-3 py-2.5 text-xs leading-relaxed sm:text-sm ${tone.introBox}`}>
      <p className={tone.introLead}>{intro.lead}</p>
      {intro.sub ? <p className={`mt-1.5 ${tone.introSub}`}>{intro.sub}</p> : null}
    </div>
  );
}

function Chevron({ open, tone }) {
  return (
    <svg
      className={`h-4 w-4 shrink-0 transition-transform ${open ? "rotate-90" : ""} ${tone.chevron}`}
      viewBox="0 0 20 20"
      fill="currentColor"
      aria-hidden
    >
      <path
        fillRule="evenodd"
        d="M7.21 14.77a.75.75 0 01.02-1.06L10.94 10 7.23 6.29a.75.75 0 111.06-1.06l4.25 4.25a.75.75 0 010 1.06l-4.25 4.25a.75.75 0 01-1.06 0z"
        clipRule="evenodd"
      />
    </svg>
  );
}

function LocationSection({ row, tone, expanded, onToggle, keyPrefix = "" }) {
  const locKey = `${keyPrefix}loc::${row.loc}`;
  const isOpen = expanded.has(locKey);
  return (
    <div className={`overflow-hidden rounded-lg border ${tone.locShell}`}>
      <button
        type="button"
        onClick={() => onToggle(locKey)}
        className={`flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left sm:gap-3 ${tone.locHover}`}
      >
        <span className="flex min-w-0 items-center gap-2">
          <Chevron open={isOpen} tone={tone} />
          <span className={`truncate font-semibold ${tone.locTitle}`}>Location {row.loc}</span>
        </span>
        <CountBadge blockingCount={row.blockingCount} reviewCount={row.reviewCount} tone={tone} />
      </button>
      {isOpen ? (
        <div className={`space-y-2 border-t px-3 py-2.5 ${tone.locBorder}`}>
          {row.issues.map((issue, idx) => (
            <IssueCard key={`${locKey}-${issue.kind}-${idx}`} issue={issue} tone={tone} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function DaySection({ day, tone, expanded, onToggle }) {
  const dayKey = `day::${day.sourceFolder || day.label}`;
  const isOpen = expanded.has(dayKey);
  return (
    <div className={`overflow-hidden rounded-lg border ${tone.dayShell}`}>
      <button
        type="button"
        onClick={() => onToggle(dayKey)}
        className={`flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left sm:gap-3 ${tone.dayHover}`}
      >
        <span className="flex min-w-0 items-center gap-2">
          <Chevron open={isOpen} tone={tone} />
          <span className={`truncate font-semibold ${tone.dayTitle}`}>{day.label}</span>
        </span>
        <CountBadge blockingCount={day.blockingCount} reviewCount={day.reviewCount} tone={tone} />
      </button>
      {isOpen ? (
        <div className={`space-y-2 border-t px-3 py-2.5 ${tone.dayBorder}`}>
          {day.locations.map((row) => (
            <LocationSection
              key={`${dayKey}-${row.loc}`}
              row={row}
              tone={tone}
              expanded={expanded}
              onToggle={onToggle}
              keyPrefix={`${dayKey}::`}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function formatPrecheckAmount(value, unit) {
  const amount = Number(value) || 0;
  if (unit === "bytes") {
    if (amount >= 1024 ** 3) return `${(amount / 1024 ** 3).toFixed(2)} GB`;
    if (amount >= 1024 ** 2) return `${(amount / 1024 ** 2).toFixed(1)} MB`;
    if (amount >= 1024) return `${Math.round(amount / 1024)} KB`;
    return `${Math.round(amount)} B`;
  }
  return amount.toLocaleString();
}

export function BtPreUploadValidationLoading({ isDark = true, progress = null }) {
  const tone = panelTone(isDark);
  const total = Number(progress?.total) || 0;
  const done = Math.min(total || Number(progress?.done) || 0, Number(progress?.done) || 0);
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  const label = progress?.label || "Checking files before upload…";
  const unit = progress?.unit === "bytes" ? "bytes" : "files";
  const countLabel = total > 0
    ? `${formatPrecheckAmount(done, unit)} of ${formatPrecheckAmount(total, unit)}`
    : done > 0
      ? `${formatPrecheckAmount(done, unit)} ${unit === "bytes" ? "" : "files"}`.trim()
      : null;

  return (
    <div
      className={`rounded-lg border px-3 py-4 sm:px-4 ${tone.introBox}`}
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <div className="flex items-center gap-3">
        <Spinner size={20} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-3">
            <p className={`text-sm font-semibold ${tone.introLead}`}>{label}</p>
            {total > 0 ? (
              <p className={`shrink-0 text-xs font-semibold tabular-nums ${tone.introLead}`}>{pct}%</p>
            ) : null}
          </div>
          <p className={`mt-1 text-xs leading-relaxed ${tone.introSub}`}>
            {countLabel
              ? `${countLabel}. Large folders are checked in batches so this page stays responsive.`
              : "Large folders are checked in batches so this page stays responsive."}
          </p>
        </div>
      </div>
      <div
        className={`mt-3 h-1.5 overflow-hidden rounded-full ${isDark ? "bg-black/30" : "bg-amber-200/80"}`}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={total > 0 ? pct : undefined}
        aria-label={label}
      >
        <div
          className="h-full rounded-full bg-amber-500 transition-[width] duration-200 ease-out"
          style={{ width: total > 0 ? `${pct}%` : "35%" }}
        />
      </div>
    </div>
  );
}

function blockingSectionKeys(report) {
  const keys = new Set();
  if (report?.days?.length) {
    for (const day of report.days) {
      if (!day.blockingCount) continue;
      const dayKey = `day::${day.sourceFolder || day.label}`;
      keys.add(dayKey);
      for (const row of day.locations) {
        if (row.blockingCount) keys.add(`${dayKey}::loc::${row.loc}`);
      }
    }
    return keys;
  }
  for (const row of report?.locations || []) {
    if (row.blockingCount) keys.add(`loc::${row.loc}`);
  }
  return keys;
}

export function BtPreUploadValidationPanel({ report, isDark = true }) {
  const tone = panelTone(isDark);
  const [expanded, setExpanded] = useState(() => blockingSectionKeys(report));

  const hasDayHierarchy = Boolean(report?.days?.length);
  const hasFlatLocations = Boolean(report?.locations?.length);
  if (!hasDayHierarchy && !hasFlatLocations) return null;

  const toggle = (key) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <div className="space-y-2.5 sm:space-y-3">
      {report.intro?.lead ? <IntroBanner intro={report.intro} tone={tone} /> : null}

      <div className="space-y-2">
        {hasDayHierarchy
          ? report.days.map((day) => (
            <DaySection
              key={day.sourceFolder || day.label}
              day={day}
              tone={tone}
              expanded={expanded}
              onToggle={toggle}
            />
          ))
          : report.locations.map((row) => (
            <LocationSection
              key={row.loc}
              row={row}
              tone={tone}
              expanded={expanded}
              onToggle={toggle}
            />
          ))}
      </div>
    </div>
  );
}
