import { defineConfig } from "vitest/config";

const COVERAGE_INCLUDE = ["auth-utils.js"];

export default defineConfig({
  test: {
    environment: "node",
    setupFiles: ["./vitest.setup.js"],
    include: ["**/*.test.js"],
    coverage: {
      provider: "v8",
      include: COVERAGE_INCLUDE,
      exclude: ["**/*.test.js", "vitest.setup.js"],
      reportsDirectory: "./coverage",
      reporter: ["text", "json-summary", "cobertura"],
      thresholds: {
        lines: 70,
        functions: 70,
        branches: 70,
        statements: 70,
      },
    },
  },
});
