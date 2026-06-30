import { describe, expect, it } from "vitest";
import {
  buildBtGeneratedUploadPlan,
  createBtDbPlotTypeFn,
  dbPlotType,
  filterBtPlottableCsvUploads,
  resolveBtManualCountCsvScope,
} from "@/lib/uploadClassification.js";

const ROOT = "Counted Data 26-120113-145 Manual";

function folderItems() {
  const classes = Array.from({ length: 13 }, (_, i) => i + 1);
  return [
    ...classes.map((n) => ({
      file: { name: `26-120113 Class ${n}-145.csv`, size: 2600 },
      relativePath: `${ROOT}/CSV/Class ${n}/26-120113 Class ${n}-145.csv`,
    })),
    {
      file: { name: "26-120113-145 Aerail.jpg", size: 1000 },
      relativePath: `${ROOT}/Screenshots/26-120113-145 Aerail.jpg`,
    },
  ];
}

describe("Counted Data folder (no Flowed/csv)", () => {
  it("uses all-csv scope and plots every class CSV", () => {
    const plan = buildBtGeneratedUploadPlan(folderItems());
    expect(plan.uploadItems).toHaveLength(14);
    expect(resolveBtManualCountCsvScope(plan.uploadItems.map((r) => r.generatedPath))).toBe(
      "all-csv"
    );

    const plotFn = createBtDbPlotTypeFn(plan.uploadItems);
    const csvPaths = plan.uploadItems
      .map((r) => r.generatedPath)
      .filter((p) => p.toLowerCase().endsWith(".csv"));
    expect(csvPaths).toHaveLength(13);
    expect(csvPaths.every((p) => plotFn(p) === "csv")).toBe(true);
  });

  it("dbPlotType plots CSV/Class paths via all-csv scope", () => {
    const plan = buildBtGeneratedUploadPlan(folderItems());
    const csvPath = plan.uploadItems.find((r) => r.generatedPath.includes("Class 8"))?.generatedPath;
    expect(csvPath).toMatch(/^CSV\/Class 8\//);
    expect(dbPlotType(csvPath)).toBe("csv");
  });

  it("filterBtPlottableCsvUploads keeps all uploaded CSVs after append rename", () => {
    const uploaded = [
      { filename: "CSV/Class 8/26-120113 Class 8-145(1).csv" },
      { filename: "CSV/Class 12/26-120113 Class 12-145(1).csv" },
    ];
    expect(filterBtPlottableCsvUploads(uploaded)).toHaveLength(2);
  });
});
