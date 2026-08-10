import { describe, expect, it } from "vitest";
import { formatUploadCountdown } from "./uploadTimeouts.js";
import { isRetryableUploadTimeoutError } from "./uploadErrors.js";

describe("uploadTimeouts", () => {
  it("formats countdown as mm:ss", () => {
    expect(formatUploadCountdown(125_000)).toBe("2:05");
    expect(formatUploadCountdown(60_000)).toBe("1:00");
    expect(formatUploadCountdown(59_999)).toBe("0:59");
    expect(formatUploadCountdown(0)).toBe("0:00");
  });
});

describe("isRetryableUploadTimeoutError", () => {
  it("detects job wait timeout messages", () => {
    expect(
      isRetryableUploadTimeoutError({
        summary: "The request took too long and timed out.",
        technical: "Timed out waiting for job abc request id: xyz",
      }),
    ).toBe(true);
  });

  it("ignores validation failures", () => {
    expect(
      isRetryableUploadTimeoutError({
        summary: "MetroCount job failed.",
        technical: "Invalid header row",
      }),
    ).toBe(false);
  });
});
