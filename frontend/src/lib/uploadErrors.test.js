import { describe, expect, it } from "vitest";
import { friendlyTopLevelApiError, friendlyUploadFailure } from "./uploadErrors.js";

describe("friendlyUploadFailure", () => {
  it("maps 502 to service unavailable", () => {
    const out = friendlyUploadFailure("bad gateway", { response: { status: 502 } });
    expect(out.summary).toMatch(/temporarily unavailable/i);
  });

  it("maps network errors", () => {
    const out = friendlyUploadFailure("Network Error", { code: "ERR_NETWORK" });
    expect(out.summary).toMatch(/network/i);
  });

  it("uses API validation detail on 400", () => {
    const out = friendlyUploadFailure("Request failed", {
      response: { status: 400, data: { detail: { message: "File is empty." } } },
    });
    expect(out.summary).toBe("File is empty.");
  });
});

describe("friendlyTopLevelApiError", () => {
  it("maps FILE_TOO_LARGE", () => {
    const out = friendlyTopLevelApiError(
      { response: { status: 400, data: { detail: { error: "FILE_TOO_LARGE", message: "Too big." } } } },
      "req-1"
    );
    expect(out.summary).toBe("Too big.");
    expect(out.technical).toContain("req-1");
  });
});
