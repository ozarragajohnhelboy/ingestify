import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const rootDir = path.dirname(fileURLToPath(import.meta.url));

/** Frontend libs gated for coverage (same idea as backend pytest --cov list). */
const COVERAGE_INCLUDE = [
  "src/lib/gcsAppendPaths.js",
  "src/lib/uploadReview.js",
  "src/lib/fileHash.js",
  "src/lib/connectivityProbe.js",
  "src/lib/networkRetry.js",
  "src/lib/gcsResumable.js",
  "src/lib/uploadConstants.js",
  "src/lib/btFolderValidation.js",
  "src/lib/btFileTree.js",
  "src/lib/homeUploadRouter.js",
  "src/lib/formatSignedPct.js",
  "src/lib/btVolumeAnomalies.js",
  "src/lib/analyticsGapSpans.js",
  "src/lib/btTimeRange.js",
  "src/lib/plotBulkChunks.js",
  "src/lib/btAnalyticsTabs.js",
  "src/lib/analyticsIntervalFilter.js",
  "src/lib/analyticsDateFilter.js",
  "src/lib/trjInvalidFiles.js",
  "src/lib/analyticsDailyStatsPagination.js",
  "src/lib/analyticsHeatmapLabels.js",
  "src/lib/peakStatsTable.js",
  "src/lib/trjAnalyticsRows.js",
  "src/lib/featureFlags.js",
  "src/lib/uploadClassification.js",
  "src/lib/pickProgress.js",
  "src/lib/uploadProgress.js",
  "src/lib/deliverableUploadHelpers.js",
  "src/lib/deliverableExtensions.js",
  "src/lib/metrocountKind.js",
  "src/lib/analyticsPerformance.js",
  "src/lib/trjVolumeTimeRange.js",
  "src/lib/peakStatsTable.js",
  "src/lib/dailyPeakBlocks.js",
  "src/components/mcAnalytics/constants.js",
];

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(rootDir, "src"),
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: process.env.VITE_API_URL || "http://localhost:8000",
        changeOrigin: true,
      },
    },
  },
  test: {
    environment: "node",
    setupFiles: ["./vitest.setup.js"],
    include: ["tests/**/*.test.js", "tests/**/*.test.jsx", "src/**/*.test.js"],
    coverage: {
      provider: "v8",
      include: COVERAGE_INCLUDE,
      exclude: ["tests/**/*.test.js"],
      reportsDirectory: "./coverage",
      reporter: ["text", "json-summary", "json", "cobertura"],
      thresholds: {
        lines: 97,
        functions: 100,
        branches: 86,
        statements: 97,
      },
    },
  },
});
