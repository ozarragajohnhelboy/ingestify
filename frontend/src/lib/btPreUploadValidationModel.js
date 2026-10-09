/** Day- and location-grouped BT pre-upload validation report for the upload banner UI. */

import { extractLocIndexForTree } from "./btFileTree.js";
import { getBaseName } from "./uploadClassification.js";
import { btClassificationScopeFromUploadPath } from "./btFolderValidation.js";
import {
  displayBtValidationFileLabel,
  formatMissingClassFileDisplayLabel,
} from "./btDbValidationModel.js";
import { inspectUploadDayScope } from "./uploadDayScope.js";

const INTRO = {
  lead: "Items to review before upload:",
};

function locFromFileName(fileName, objectName = fileName) {
  const loc = extractLocIndexForTree({ object_name: objectName, file_name: fileName });
  return loc && loc !== "unknown" ? loc : null;
}

function fileNameInDaySection(fileName, sourceFolder) {
  const label = String(fileName || "");
  const folder = String(sourceFolder || "");
  if (!folder || !label.startsWith(`${folder}/`)) return label;
  return label.slice(folder.length + 1);
}

function preUploadFileDisplayLabel(pathOrName, sourceFolder) {
  const raw = String(pathOrName || "").trim();
  if (!raw) return "—";
  const norm = raw.replace(/\\/g, "/");
  const label = displayBtValidationFileLabel(norm, getBaseName(norm));
  return fileNameInDaySection(label, sourceFolder);
}

function pushIssue(byDay, sourceFolder, loc, issue) {
  const dayKey = sourceFolder || "";
  if (!byDay.has(dayKey)) byDay.set(dayKey, new Map());
  const byLoc = byDay.get(dayKey);
  const locKey = loc || "unknown";
  if (!byLoc.has(locKey)) byLoc.set(locKey, []);
  byLoc.get(locKey).push({
    ...issue,
    sourceFolder: sourceFolder || null,
  });
}

function dataQualityIssueDedupeKey(issue) {
  return `${issue.kind}|${issue.fileName}|${issue.title}|${issue.tag}|${issue.detail || ""}`;
}

function issueDedupeKey(issue) {
  if (issue.kind === "data_quality") {
    return dataQualityIssueDedupeKey(issue);
  }
  return `${issue.kind}|${issue.fileName}|${issue.title}|${issue.tag}`;
}

function pushUniqueIssue(byDay, sourceFolder, loc, issue) {
  const dayKey = sourceFolder || "";
  if (!byDay.has(dayKey)) byDay.set(dayKey, new Map());
  const byLoc = byDay.get(dayKey);
  const locKey = loc || "unknown";
  if (!byLoc.has(locKey)) byLoc.set(locKey, []);
  const list = byLoc.get(locKey);
  const dedupeKey = issueDedupeKey(issue);
  if (list.some((row) => issueDedupeKey(row) === dedupeKey)) return;
  list.push({
    ...issue,
    sourceFolder: sourceFolder || null,
  });
}

function dayScopeFromPath(path) {
  const scope = btClassificationScopeFromUploadPath(path);
  return scope || null;
}

function parseLocFileAlertItem(item) {
  const match = String(item || "").match(/^Location\s+(\S+)\s+·\s+(.+?)(?:\s+\((.+)\))?$/);
  if (!match) return null;
  const fileName = match[2];
  return {
    loc: match[1],
    fileName,
    detail: match[3] || null,
    sourceFolder: dayScopeFromPath(fileName),
  };
}

function missingClassFileDescription(gap, loc, sourceFolder) {
  const locLabel = loc ? `Location ${loc}` : "this location";
  const label = preUploadFileDisplayLabel(formatMissingClassFileDisplayLabel(gap), sourceFolder);
  return `\`${label}\` is missing from ${locLabel}. Since this class file is included in your other locations, please upload it here to complete the set.`;
}

function misspellingFileLabel(row) {
  return row.displayLabel
    || displayBtValidationFileLabel(row.generatedPath, row.fileName)
    || row.fileName;
}

function misspellingDescription(row) {
  const label = preUploadFileDisplayLabel(misspellingFileLabel(row), row.sourceFolder);
  return `\`${label}\` contains an unknown vehicle class, which may trigger extra missing-file warnings.`;
}

function buildLocationRows(byLoc) {
  return [...byLoc.entries()]
    .map(([loc, issues]) => {
      const blockingCount = issues.filter((i) => i.severity === "blocking").length;
      const reviewCount = issues.filter((i) => i.severity === "review").length;
      return { loc, issues, blockingCount, reviewCount };
    })
    .sort((a, b) => a.loc.localeCompare(b.loc, undefined, { numeric: true }));
}

function buildDayRows(byDay) {
  return [...byDay.entries()]
    .map(([sourceFolder, byLoc]) => {
      const locations = buildLocationRows(byLoc);
      const blockingCount = locations.reduce((sum, row) => sum + row.blockingCount, 0);
      const reviewCount = locations.reduce((sum, row) => sum + row.reviewCount, 0);
      return {
        sourceFolder: sourceFolder || null,
        label: sourceFolder || "Upload",
        locations,
        blockingCount,
        reviewCount,
      };
    })
    .sort((a, b) => (a.sourceFolder || "").localeCompare(b.sourceFolder || "", undefined, { numeric: true }));
}

function flattenLocationRows(dayRows) {
  /** @type {Map<string, { loc: string; issues: object[]; blockingCount: number; reviewCount: number }>} */
  const byLoc = new Map();
  for (const day of dayRows) {
    for (const row of day.locations) {
      if (!byLoc.has(row.loc)) {
        byLoc.set(row.loc, {
          loc: row.loc,
          issues: [...row.issues],
          blockingCount: row.blockingCount,
          reviewCount: row.reviewCount,
        });
        continue;
      }
      const existing = byLoc.get(row.loc);
      existing.issues.push(...row.issues);
      existing.blockingCount += row.blockingCount;
      existing.reviewCount += row.reviewCount;
    }
  }
  return [...byLoc.values()].sort((a, b) => a.loc.localeCompare(b.loc, undefined, { numeric: true }));
}

/** Day folders present in the upload selection (empty when a single day folder was picked as root). */
export function uploadDayFoldersFromFileItems(fileItems) {
  const files = (fileItems || []).map((item) => {
    const path = String(item.relativePath || item.generatedPath || item.file?.name || "").replace(/\\/g, "/");
    return { object_name: path, file_name: getBaseName(path) };
  });
  return inspectUploadDayScope(files).days;
}

/**
 * @param {{
 *   misspellings?: { loc: string; fileName: string; token: string; expected: string; generatedPath?: string; sourceFolder?: string; displayLabel?: string }[];
 *   gaps?: { loc: string; type: string; exampleFileName: string; exampleGeneratedPath?: string; sourceFolder?: string }[];
 *   duplicateGroups?: { files: string[] }[];
 *   dataQualityCategories?: { name: string; items: string[] }[];
 *   blockingCategories?: { name: string; items: string[] }[];
 *   dayFoldersInUpload?: string[];
 * }} input
 */
export function buildBtPreUploadLocationReport(input = {}) {
  /** @type {Map<string, Map<string, object[]>>} */
  const byDay = new Map();

  for (const row of input.misspellings || []) {
    const sourceFolder = row.sourceFolder || dayScopeFromPath(row.generatedPath || row.displayLabel) || "";
    pushIssue(byDay, sourceFolder, row.loc, {
      kind: "misspelled",
      severity: "blocking",
      tag: "FIX FILENAME",
      title: "Misspelled classification",
      loc: row.loc,
      fileName: preUploadFileDisplayLabel(misspellingFileLabel(row), sourceFolder),
      token: row.token,
      expected: row.expected,
      description: misspellingDescription(row),
    });
  }

  for (const gap of input.gaps || []) {
    const sourceFolder = gap.sourceFolder || "";
    pushIssue(byDay, sourceFolder, gap.loc, {
      kind: "missing",
      severity: "blocking",
      tag: "NOT FOUND",
      title: "Missing Class File",
      loc: gap.loc,
      fileName: preUploadFileDisplayLabel(formatMissingClassFileDisplayLabel(gap), sourceFolder),
      description: missingClassFileDescription(gap, gap.loc, sourceFolder),
    });
  }

  for (const cat of input.blockingCategories || []) {
    for (const item of cat.items || []) {
      const parsed = parseLocFileAlertItem(item);
      if (!parsed) continue;
      const sourceFolder = parsed.sourceFolder || "";
      pushIssue(byDay, sourceFolder, parsed.loc, {
        kind: "blocking",
        severity: "blocking",
        tag: cat.name === "Invalid CSV" ? "INVALID CSV" : "FIX FILE",
        title: cat.name,
        loc: parsed.loc,
        fileName: preUploadFileDisplayLabel(parsed.fileName, sourceFolder),
        detail: parsed.detail,
        description: parsed.detail
          ? `\`${preUploadFileDisplayLabel(parsed.fileName, sourceFolder)}\` — ${parsed.detail}`
          : `\`${preUploadFileDisplayLabel(parsed.fileName, sourceFolder)}\` — ${cat.name}.`,
      });
    }
  }

  for (const cat of input.dataQualityCategories || []) {
    for (const item of cat.items || []) {
      const parsed = parseLocFileAlertItem(item);
      if (!parsed) continue;
      const sourceFolder = parsed.sourceFolder || "";
      pushUniqueIssue(byDay, sourceFolder, parsed.loc, {
        kind: "data_quality",
        severity: "review",
        tag: "REVIEW",
        title: cat.name,
        loc: parsed.loc,
        fileName: preUploadFileDisplayLabel(parsed.fileName, sourceFolder),
        detail: parsed.detail,
        description: parsed.detail
          ? `\`${preUploadFileDisplayLabel(parsed.fileName, sourceFolder)}\` — ${parsed.detail}`
          : `\`${preUploadFileDisplayLabel(parsed.fileName, sourceFolder)}\` — review before upload if needed.`,
      });
    }
  }

  for (const group of input.duplicateGroups || []) {
    const [first, ...rest] = group.files || [];
    for (const name of rest) {
      const sourceFolder = dayScopeFromPath(name) || "";
      const loc = locFromFileName(name, name);
      pushIssue(byDay, sourceFolder, loc, {
        kind: "duplicate",
        severity: "review",
        tag: "DUPLICATE",
        title: "Duplicate content",
        loc,
        fileName: preUploadFileDisplayLabel(name, sourceFolder),
        description: `\`${preUploadFileDisplayLabel(name, sourceFolder)}\` has the same data as \`${preUploadFileDisplayLabel(first, dayScopeFromPath(first))}\`.`,
      });
    }
  }

  if (!byDay.size) return null;

  const days = buildDayRows(byDay);
  const useDayHierarchy = (input.dayFoldersInUpload || []).length >= 2;

  if (useDayHierarchy) {
    return {
      intro: INTRO,
      days,
      locations: null,
    };
  }

  return {
    intro: INTRO,
    days: null,
    locations: flattenLocationRows(days),
  };
}
