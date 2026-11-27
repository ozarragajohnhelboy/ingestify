// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { announceAlgReportSaved, onAlgReportSaved } from "../../../src/lib/algReportChanged.js";

it("refreshes only the matching project's views in the current and other tabs", () => {
  const refresh = vi.fn();
  const stop = onAlgReportSaved("26-100", refresh);
  announceAlgReportSaved("26-200");
  expect(refresh).not.toHaveBeenCalled();
  announceAlgReportSaved("26-100");
  expect(refresh).toHaveBeenCalledTimes(1);
  window.dispatchEvent(new StorageEvent("storage", { key: "alg-report-saved", newValue: JSON.stringify({ projectId: "26-100" }) }));
  expect(refresh).toHaveBeenCalledTimes(2);
  stop();
  announceAlgReportSaved("26-100");
  expect(refresh).toHaveBeenCalledTimes(2);
});
