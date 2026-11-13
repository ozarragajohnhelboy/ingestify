import { describe, expect, it } from "vitest";
import {
  canRedoDraft,
  canUndoDraft,
  createDraftHistory,
  pushDraft,
  redoDraft,
  undoDraft,
} from "../../../src/lib/allFlowDraftHistory.js";

const a = { a: 1 };
const b = { a: 1, b: 2 };
const c = { a: 1, b: 2, c: 3 };

describe("allFlowDraftHistory", () => {
  it("starts with nothing to undo or redo", () => {
    const history = createDraftHistory(a);
    expect(history.present).toBe(a);
    expect(canUndoDraft(history)).toBe(false);
    expect(canRedoDraft(history)).toBe(false);
    expect(createDraftHistory(undefined).present).toEqual({});
  });

  it("undo and redo walk the steps one at a time", () => {
    let history = createDraftHistory(a);
    history = pushDraft(history, b);
    history = pushDraft(history, c);
    history = undoDraft(history);
    expect(history.present).toBe(b);
    history = undoDraft(history);
    expect(history.present).toBe(a);
    expect(canUndoDraft(history)).toBe(false);
    history = redoDraft(history);
    history = redoDraft(history);
    expect(history.present).toBe(c);
    expect(canRedoDraft(history)).toBe(false);
  });

  it("a new step after undo drops the redo steps", () => {
    let history = pushDraft(pushDraft(createDraftHistory(a), b), c);
    history = undoDraft(history);
    history = pushDraft(history, { z: 9 });
    expect(canRedoDraft(history)).toBe(false);
    expect(history.present).toEqual({ z: 9 });
  });

  it("pushing the same object is not a step, and undo on an empty past is a no-op", () => {
    const history = createDraftHistory(a);
    expect(pushDraft(history, a)).toBe(history);
    expect(undoDraft(history)).toBe(history);
    expect(redoDraft(history)).toBe(history);
  });

  it("keeps at most 200 undo steps", () => {
    let history = createDraftHistory({ n: 0 });
    for (let index = 1; index <= 250; index += 1) history = pushDraft(history, { n: index });
    expect(history.past).toHaveLength(200);
    expect(history.present).toEqual({ n: 250 });
  });
});
