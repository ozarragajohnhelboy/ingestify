import { describe, expect, it } from "vitest";
import {
  activeUploadPhase,
  buildPhasedUploadProgress,
  createPhasedProgressReporter,
  mergePhaseStates,
  overallUploadPct,
  phasesFromBytes,
  phasesFromJobProgress,
  phasesFromNetworkUploadBytes,
} from "@/lib/uploadProgress.js";

describe("uploadProgress", () => {
  it("maps byte progress to the reading phase", () => {
    expect(phasesFromBytes(50, 100)).toEqual({ reading: 50, parsing: 0, writing: 0 });
  });

  it("maps network upload bytes into the parsing phase", () => {
    expect(phasesFromNetworkUploadBytes(0, 100)).toEqual({ reading: 100, parsing: 45, writing: 0 });
    expect(phasesFromNetworkUploadBytes(100, 100)).toEqual({ reading: 100, parsing: 92, writing: 0 });
  });

  it("merges phase states monotonically", () => {
    expect(
      mergePhaseStates(
        { reading: 100, parsing: 45, writing: 0 },
        { reading: 20, parsing: 10, writing: 0 },
      ),
    ).toEqual({ reading: 100, parsing: 45, writing: 0 });
  });

  it("keeps phased reporters monotonic", () => {
    const updates = [];
    const report = createPhasedProgressReporter((value) => updates.push(value), 1000);
    report({ reading: 100, parsing: 45, writing: 0 });
    report({ reading: 10, parsing: 0, writing: 0 });
    expect(updates.at(-1).phases).toEqual({ reading: 100, parsing: 45, writing: 0 });
  });

  it("maps job progress phases", () => {
    expect(phasesFromJobProgress({ phase: "parsing", percent: 40 })).toEqual({
      reading: 100,
      parsing: 40,
      writing: 0,
    });
  });

  it("builds phased upload progress payload", () => {
    const payload = buildPhasedUploadProgress(1000, { reading: 100, parsing: 50, writing: 0 });
    expect(payload.total).toBe(1000);
    expect(payload.activePhase).toBe("parsing");
    expect(overallUploadPct(payload.phases)).toBeCloseTo(50);
    expect(activeUploadPhase({ reading: 100, parsing: 100, writing: 20 })).toBe("writing");
  });
});
