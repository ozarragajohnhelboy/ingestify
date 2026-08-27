import { useState } from "react";

/** @param {boolean} isDark */
function panelTone(isDark) {
  return {
    introBox: isDark
      ? "border border-amber-700/40 bg-amber-950/25 text-amber-100"
      : "border border-amber-300/70 bg-amber-50/80 text-amber-950",
    introLead: isDark ? "text-amber-100" : "text-amber-950",
    introSub: isDark ? "text-amber-200/85" : "text-amber-800",
    locShell: isDark
      ? "border-[#1e3052] bg-[#0a1020]/40"
      : "border-amber-200/80 bg-white/70",
    locHover: isDark ? "hover:bg-[#0c1424]/80" : "hover:bg-amber-50/80",
    locTitle: isDark ? "text-slate-100" : "text-slate-900",
    locBorder: isDark ? "border-[#1e3052]" : "border-amber-100",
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

function LocBadge({ blockingCount, reviewCount, tone }) {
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

export function BtPreUploadValidationPanel({ report, isDark = true }) {
  const tone = panelTone(isDark);
  const [expanded, setExpanded] = useState(() => new Set([report?.defaultExpandedLoc].filter(Boolean)));

  if (!report?.locations?.length) return null;

  const toggle = (loc) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(loc)) next.delete(loc);
      else next.add(loc);
      return next;
    });
  };

  return (
    <div className="space-y-2.5 sm:space-y-3">
      {report.intro?.lead ? <IntroBanner intro={report.intro} tone={tone} /> : null}

      <div className="space-y-2">
        {report.locations.map((row) => {
          const isOpen = expanded.has(row.loc);
          return (
            <div key={row.loc} className={`overflow-hidden rounded-lg border ${tone.locShell}`}>
              <button
                type="button"
                onClick={() => toggle(row.loc)}
                className={`flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left sm:gap-3 ${tone.locHover}`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <svg
                    className={`h-4 w-4 shrink-0 transition-transform ${isOpen ? "rotate-90" : ""} ${tone.chevron}`}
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
                  <span className={`truncate font-semibold ${tone.locTitle}`}>Location {row.loc}</span>
                </span>
                <LocBadge blockingCount={row.blockingCount} reviewCount={row.reviewCount} tone={tone} />
              </button>
              {isOpen ? (
                <div className={`space-y-2 border-t px-3 py-2.5 ${tone.locBorder}`}>
                  {row.issues.map((issue, idx) => (
                    <IssueCard key={`${row.loc}-${issue.kind}-${idx}`} issue={issue} tone={tone} />
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
