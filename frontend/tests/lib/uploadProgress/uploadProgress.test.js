import { afterEach, describe, expect, it, vi } from "vitest";
import {
  activeUploadPhase,
  animateProgressToFull,
  buildPhasedUploadProgress,
  createPhasedProgressReporter,
  createUploadPhaseState,
  mergePhaseStates,
  overallUploadPct,
  phasesFromBytes,
  phasesFromJobProgress,
  phasesFromNetworkUploadBytes,
  startServerWaitProgress,
  uploadPhaseLabel,
} from "@/lib/uploadProgress.js";

describe("uploadProgress", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("creates an empty phase state", () => {
    expect(createUploadPhaseState()).toEqual({ reading: 0, parsing: 0, writing: 0 });
  });

  it("maps byte progress to the reading phase", () => {
    expect(phasesFromBytes(50, 100)).toEqual({ reading: 50, parsing: 0, writing: 0 });
    expect(phasesFromBytes(10, 0)).toEqual({ reading: 0, parsing: 0, writing: 0 });
  });

  it("maps network upload bytes into the parsing phase", () => {
    expect(phasesFromNetworkUploadBytes(0, 100)).toEqual({ reading: 100, parsing: 45, writing: 0 });
    expect(phasesFromNetworkUploadBytes(100, 100)).toEqual({ reading: 100, parsing: 92, writing: 0 });
    expect(phasesFromNetworkUploadBytes(50, 0, { parsingStart: 10, parsingEnd: 50 })).toEqual({
      reading: 100,
      parsing: 10,
      writing: 0,
    });
  });

  it("merges phase states monotonically", () => {
    expect(
      mergePhaseStates(
        { reading: 100, parsing: 45, writing: 0 },
        { reading: 20, parsing: 10, writing: 0 },
      ),
    ).toEqual({ reading: 100, parsing: 45, writing: 0 });
    expect(mergePhaseStates(null, null)).toEqual({ reading: 0, parsing: 0, writing: 0 });
  });

  it("keeps phased reporters monotonic by default and allows non-monotonic mode", () => {
    const updates = [];
    const report = createPhasedProgressReporter((value) => updates.push(value), 1000);
    report({ reading: 100, parsing: 45, writing: 0 });
    report({ reading: 10, parsing: 0, writing: 0 });
    expect(updates.at(-1).phases).toEqual({ reading: 100, parsing: 45, writing: 0 });

    const nonMono = [];
    const reportFree = createPhasedProgressReporter((value) => nonMono.push(value), 100, {
      monotonic: false,
    });
    reportFree({ reading: 100, parsing: 80, writing: 0 });
    reportFree({ reading: 10, parsing: 0, writing: 0 });
    expect(nonMono.at(-1).phases).toEqual({ reading: 10, parsing: 0, writing: 0 });
    reportFree(null);
    expect(nonMono.at(-1).phases).toEqual({ reading: 0, parsing: 0, writing: 0 });
  });

  it("maps job progress phases", () => {
    expect(phasesFromJobProgress({ phase: "parsing", percent: 40 })).toEqual({
      reading: 100,
      parsing: 40,
      writing: 0,
    });
    expect(phasesFromJobProgress({ phase: "db", percent: 70 })).toEqual({
      reading: 100,
      parsing: 100,
      writing: 70,
    });
    expect(phasesFromJobProgress({ phase: "db_processing", percent: 55 })).toEqual({
      reading: 100,
      parsing: 100,
      writing: 55,
    });
    expect(phasesFromJobProgress({ phase: "parse", percent: 33 })).toEqual({
      reading: 100,
      parsing: 33,
      writing: 0,
    });
    expect(phasesFromJobProgress({ phase: "reading", percent: 25 })).toEqual({
      reading: 25,
      parsing: 0,
      writing: 0,
    });
    expect(phasesFromJobProgress({ phase: "other" })).toEqual({
      reading: 100,
      parsing: 0,
      writing: 0,
    });
    expect(phasesFromJobProgress({ phase: "read", percent: 120 })).toEqual({
      reading: 100,
      parsing: 0,
      writing: 0,
    });
    expect(phasesFromJobProgress(null)).toEqual({
      reading: 100,
      parsing: 0,
      writing: 0,
    });
  });

  it("builds phased upload progress payload and labels", () => {
    expect(buildPhasedUploadProgress(100, null).phases).toEqual({
      reading: 0,
      parsing: 0,
      writing: 0,
    });
    const payload = buildPhasedUploadProgress(1000, { reading: 100, parsing: 50, writing: 0 });
    expect(payload.total).toBe(1000);
    expect(payload.activePhase).toBe("parsing");
    expect(payload.activeLabel).toBe("Parse");
    expect(overallUploadPct(payload.phases)).toBeCloseTo(50);
    expect(activeUploadPhase({ reading: 100, parsing: 100, writing: 20 })).toBe("writing");
    expect(
      activeUploadPhase({ reading: 40, parsing: 10, writing: 0 }, ["parsing", "reading", "writing"]),
    ).toBe("parsing");
    const btOrder = buildPhasedUploadProgress(
      1000,
      { reading: 80, parsing: 100, writing: 0 },
      { phaseOrder: ["parsing", "writing", "reading"] },
    );
    expect(btOrder.activePhase).toBe("writing");
    expect(uploadPhaseLabel("reading")).toBe("Upload");
    expect(uploadPhaseLabel("writing")).toBe("DB");
    expect(uploadPhaseLabel("other")).toBe("Processing");

    const finalized = buildPhasedUploadProgress(
      100,
      { reading: 100, parsing: 100, writing: 100 },
      { finalize: true },
    );
    expect(finalized.done).toBe(100);

    const held = buildPhasedUploadProgress(
      100,
      { reading: 100, parsing: 100, writing: 100 },
      { holdPct: null },
    );
    expect(held.done).toBe(100);
  });

  it("creeps writing progress while waiting on the server", () => {
    vi.useFakeTimers();
    const updates = [];
    const stop = startServerWaitProgress((phases) => updates.push(phases), {
      tickMs: 100,
      maxWriting: 5,
    });
    vi.advanceTimersByTime(300);
    stop();
    expect(updates.length).toBeGreaterThan(0);
    expect(updates.at(-1).writing).toBeLessThanOrEqual(5);
    expect(updates.at(-1).reading).toBe(100);
    expect(updates.at(-1).parsing).toBe(100);
  });

  it("animates progress to full on completion", async () => {
    vi.useFakeTimers();
    const updates = [];
    const done = animateProgressToFull((phases, options) => updates.push({ phases, options }));
    await vi.runAllTimersAsync();
    await done;
    expect(updates.length).toBe(8);
    expect(updates.at(-1).phases.writing).toBe(100);
    expect(updates.at(-1).options.finalize).toBe(true);
  });
});
