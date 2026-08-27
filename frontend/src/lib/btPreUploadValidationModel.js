/** Location-grouped BT pre-upload validation report for the upload banner UI. */

import { extractLocIndexForTree } from "./btFileTree.js";

const INTRO = {
  lead: "Items to review before upload:"
};

function locFromFileName(fileName, objectName = fileName) {
  const loc = extractLocIndexForTree({ object_name: objectName, file_name: fileName });
  return loc && loc !== "unknown" ? loc : null;
}

function pushIssue(byLoc, loc, issue) {
  const key = loc || "unknown";
  if (!byLoc.has(key)) byLoc.set(key, []);
  byLoc.get(key).push(issue);
}

function pushUniqueIssue(byLoc, loc, issue) {
  const key = loc || "unknown";
  if (!byLoc.has(key)) byLoc.set(key, []);
  const list = byLoc.get(key);
  const dedupeKey = `${issue.kind}|${issue.fileName}|${issue.title}|${issue.tag}`;
  if (list.some((row) => `${row.kind}|${row.fileName}|${row.title}|${row.tag}` === dedupeKey)) return;
  list.push(issue);
}

function missingDescription(type, fileName) {
  if (/\bpeds?\b/i.test(type) || /pedestrian/i.test(type)) {
    return `Expected \`${fileName}\` — every location in this upload includes a pedestrian count file except this one.`;
  }
  return `Expected \`${fileName}\` — this classification appears at other locations in this upload but is missing here.`;
}

/**
 * @param {{
 *   misspellings?: { loc: string; fileName: string; token: string; expected: string }[];
 *   gaps?: { loc: string; type: string; exampleFileName: string }[];
 *   duplicateGroups?: { files: string[] }[];
 *   dataQualityCategories?: { name: string; items: string[] }[];
 *   blockingCategories?: { name: string; items: string[] }[];
 * }} input
 */
export function buildBtPreUploadLocationReport(input = {}) {
  /** @type {Map<string, object[]>} */
  const byLoc = new Map();

  for (const row of input.misspellings || []) {
    pushIssue(byLoc, row.loc, {
      kind: "misspelled",
      severity: "blocking",
      tag: "FIX FILENAME",
      title: "Misspelled classification",
      loc: row.loc,
      fileName: row.fileName,
      token: row.token,
      expected: row.expected,
      description: `Keyword in \`${row.fileName}\` doesn't match a known vehicle class. This can also cause the missing-file check below to false-positive.`,
    });
  }

  for (const gap of input.gaps || []) {
    pushIssue(byLoc, gap.loc, {
      kind: "missing",
      severity: "blocking",
      tag: "NOT FOUND",
      title: "Missing file",
      loc: gap.loc,
      fileName: gap.exampleFileName,
      description: missingDescription(gap.type, gap.exampleFileName),
    });
  }

  for (const cat of input.blockingCategories || []) {
    for (const item of cat.items || []) {
      const match = item.match(/^Location\s+(\S+)\s+·\s+(.+?)(?:\s+\((.+)\))?$/);
      pushIssue(byLoc, match?.[1] || null, {
        kind: "blocking",
        severity: "blocking",
        tag: cat.name === "Invalid CSV" ? "INVALID CSV" : "FIX FILE",
        title: cat.name,
        loc: match?.[1] || null,
        fileName: match?.[2] || item,
        detail: match?.[3] || null,
        description: match?.[3]
          ? `\`${match[2]}\` — ${match[3]}`
          : `\`${match?.[2] || item}\` — ${cat.name}.`,
      });
    }
  }

  for (const cat of input.dataQualityCategories || []) {
    for (const item of cat.items || []) {
      const match = item.match(/^Location\s+(\S+)\s+·\s+(.+?)(?:\s+\((.+)\))?$/);
      pushUniqueIssue(byLoc, match?.[1] || null, {
        kind: "data_quality",
        severity: "review",
        tag: "REVIEW",
        title: cat.name,
        loc: match?.[1] || null,
        fileName: match?.[2] || item,
        detail: match?.[3] || null,
        description: match?.[3]
          ? `\`${match[2]}\` — ${match[3]}`
          : `\`${match?.[2] || item}\` — review before upload if needed.`,
      });
    }
  }

  for (const group of input.duplicateGroups || []) {
    const [first, ...rest] = group.files || [];
    for (const name of rest) {
      const loc = locFromFileName(name);
      pushIssue(byLoc, loc, {
        kind: "duplicate",
        severity: "review",
        tag: "DUPLICATE",
        title: "Duplicate content",
        loc,
        fileName: name,
        description: `\`${name}\` has the same data as \`${first}\`.`,
      });
    }
  }

  if (!byLoc.size) return null;

  const locations = [...byLoc.entries()]
    .map(([loc, issues]) => {
      const blockingCount = issues.filter((i) => i.severity === "blocking").length;
      const reviewCount = issues.filter((i) => i.severity === "review").length;
      return { loc, issues, blockingCount, reviewCount };
    })
    .sort((a, b) => a.loc.localeCompare(b.loc, undefined, { numeric: true }));

  return {
    intro: INTRO,
    locations,
    defaultExpandedLoc:
      locations.find((row) => row.blockingCount > 0)?.loc || locations[0]?.loc || null,
  };
}
