/** BT Analytics (formerly Data Visual) sub-tab ids. */
export const BT_ANALYTICS_VISUAL = {
  HEATMAP: "heatmap",
  PEAK: "peak",
  LINE: "line",
  QUALITY: "quality",
};

/**
 * Sub-tabs inside BT Analytics: charts first, Data Quality last (after Line Graph).
 * @param {{ dataVisualEnabled?: boolean, dbCheckEnabled?: boolean, issueCount?: number }} opts
 */
export function buildBtAnalyticsVisualTabs({
  dataVisualEnabled = true,
  dbCheckEnabled = true,
  issueCount = 0,
} = {}) {
  const tabs = [];
  if (dataVisualEnabled) {
    tabs.push(
      { id: BT_ANALYTICS_VISUAL.HEATMAP, label: "Heat Map" },
      { id: BT_ANALYTICS_VISUAL.PEAK, label: "Peak Times by Stat" },
      { id: BT_ANALYTICS_VISUAL.LINE, label: "Line Graph" },
    );
  }
  if (dbCheckEnabled) {
    tabs.push({
      id: BT_ANALYTICS_VISUAL.QUALITY,
      label: "Data Quality",
      badge: issueCount > 0 ? issueCount : null,
    });
  }
  return tabs;
}

/** Default sub-tab when Analytics opens. */
export function defaultBtAnalyticsVisualTab({ dataVisualEnabled = true } = {}) {
  return dataVisualEnabled ? BT_ANALYTICS_VISUAL.HEATMAP : BT_ANALYTICS_VISUAL.QUALITY;
}

/** Top-level BT post-upload tabs (File Results + Analytics). */
export function buildBtResultTabs({ showAnalytics = false } = {}) {
  const tabs = [{ id: "results", label: "File Results" }];
  if (showAnalytics) tabs.push({ id: "analytics", label: "Analytics" });
  return tabs;
}
