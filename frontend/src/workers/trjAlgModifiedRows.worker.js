import { trjRowsForSavedAlgReports } from "../lib/trjAlgModifiedRows.js";

self.onmessage = (event) => {
  const { requestId, rows, reports, selectedLocationId } = event.data || {};
  try {
    const modifiedRows = trjRowsForSavedAlgReports(rows, reports, selectedLocationId);
    self.postMessage({ requestId, rows: modifiedRows });
  } catch (error) {
    self.postMessage({ requestId, error: error?.message || "Could not prepare Modified Raw Data." });
  }
};
