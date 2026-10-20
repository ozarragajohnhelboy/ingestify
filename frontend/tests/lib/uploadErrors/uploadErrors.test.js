import { describe, expect, it } from "vitest";
import { friendlyTopLevelApiError, friendlyUploadFailure } from "@/lib/uploadErrors.js";

describe("friendlyUploadFailure", () => {
  it("maps 502 to service unavailable", () => {
    const out = friendlyUploadFailure("bad gateway", { response: { status: 502 } });
    expect(out.summary).toMatch(/temporarily unavailable/i);
  });

  it("maps 429 to a retryable rate-limit message", () => {
    const out = friendlyUploadFailure("Request failed with status code 429", {
      response: { status: 429 },
    });
    expect(out.summary).toMatch(/too many requests/i);
    expect(out.technical).toMatch(/429/);
  });

  it("maps network errors", () => {
    const out = friendlyUploadFailure("Network Error", { code: "ERR_NETWORK" });
    expect(out.summary).toMatch(/network/i);
  });

  it("maps network reconnect timeout to retry guidance", () => {
    const out = friendlyUploadFailure("Network connection unavailable for 60 seconds.", {
      code: "NETWORK_RETRY_TIMEOUT",
    });
    expect(out.summary).toMatch(/reconnect wait|retry/i);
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

  it("uses a string API detail instead of the axios status text", () => {
    const out = friendlyTopLevelApiError(
      {
        message: "Request failed with status code 404",
        response: { status: 404, data: { detail: "Upload job not found or expired." } },
      },
      "req-404"
    );
    expect(out.summary).toBe("Upload job not found or expired.");
    expect(out.technical).toContain("req-404");
  });
});
