const CHECK_LABELS = {
  column_mapping: "Mapping",
  timestamps: "Timestamps",
  values: "Values",
  source: "Source",
};

function severityRank(severity) {
  const value = String(severity || "").toLowerCase();
  if (value === "error") return 2;
  if (value === "warning") return 1;
  return 0;
}

export function metrocountCheckIssueCounts(issueGroups = []) {
  const counts = {};
  for (const group of issueGroups) {
    const category = String(group?.category || "general").toLowerCase();
    counts[category] = (counts[category] || 0) + Number(group?.count || 0);
  }
  return counts;
}

export function formatMetrocountIssueDetailLine(message) {
  const text = String(message || "").trim();
  if (!text) return "";
  const valueMatch = text.match(/^(Negative|Null|Non-numeric|High) count at (.+?) -> (.+)$/i);
  if (valueMatch) {
    return `${valueMatch[2].trim()} = ${valueMatch[3].trim()}`;
  }
  const nullMatch = text.match(/^Null count at (.+)$/i);
  if (nullMatch) return nullMatch[1].trim();
  const duplicateMatch = text.match(/^Duplicate timestamp:\s*(.+)$/i);
  if (duplicateMatch) return duplicateMatch[1].trim();
  const missingMatch = text.match(/^Missing valid timestamp in row\s+(\d+)$/i);
  if (missingMatch) return `Row ${missingMatch[1]}`;
  return text;
}

export function buildMetrocountDisplaySections(report) {
  const groups = Array.isArray(report?.issue_groups) ? report.issue_groups : [];
  if (groups.length > 0) {
    return groups.map((group) => {
      const rawDetails = Array.isArray(group.details) && group.details.length > 0
        ? group.details
        : Array.isArray(group.samples) && group.samples.length > 0
          ? group.samples
          : [group.summary || group.message || ""].filter(Boolean);
      const items = rawDetails.map((entry) => formatMetrocountIssueDetailLine(entry)).filter(Boolean);
      return {
        key: `${group.key || "issue"}-${group.category || "general"}-${group.severity || "warning"}`,
        title: group.label || "Issue",
        severity: group.severity || "warning",
        category: group.category || "general",
        count: Number(group.count || items.length || 0),
        summary: group.summary || group.message || "",
        items,
      };
    });
  }

  const messages = Array.isArray(report?.messages) ? report.messages : [];
  return messages.map((item, index) => ({
    key: `message-${index}`,
    title: CHECK_LABELS[item.category] || "Issue",
    severity: item.severity || "warning",
    category: item.category || "general",
    count: 1,
    summary: item.message || "",
    items: [item.message || ""].filter(Boolean),
  }));
}

export function metrocountCheckCardLabel(check, issueCounts = {}) {
  const status = String(check?.status || "pass").toLowerCase();
  if (status === "pass") return "Passed";
  const count = issueCounts[check.key] || 0;
  if (count > 0) {
    return `${count} issue${count === 1 ? "" : "s"}`;
  }
  return status === "error" ? "Error" : "Warning";
}
