import { describe, expect, it } from "vitest";
import {
  cacheFromSavedEdits,
  editCount,
  editsForSave,
  mergeEdits,
  omitEditKeys,
  withoutEditedPins,
} from "../../../src/lib/allFlowEditCache.js";

const change = (overrides = {}) => ({
  study: "tmc",
  loc: "001",
  interval: "5/5/2026 7:00",
  movement: "NT",
  classKey: "Car",
  from: 3,
  to: 9,
  ...overrides,
});

describe("mergeEdits", () => {
  it("keeps the first original when the same cell is edited twice", () => {
    const first = mergeEdits({}, [change()]);
    const second = mergeEdits(first, [change({ from: 9, to: 12 })]);
    const [entry] = Object.values(second);
    expect(entry).toMatchObject({ original: 3, value: 12 });
    expect(editCount(second)).toBe(1);
  });

  it("removes the entry when the value lands back on the original", () => {
    const edited = mergeEdits({}, [change()]);
    expect(editCount(mergeEdits(edited, [change({ from: 9, to: 3 })]))).toBe(0);
  });

  it("keeps ATR volume and class entries apart", () => {
    const cache = mergeEdits({}, [
      change({ study: "atr", loc: "a003", classKey: "" }),
      change({ study: "atr", loc: "a003", classKey: "FHWA2" }),
    ]);
    expect(editCount(cache)).toBe(2);
  });

  it("ignores a bad count", () => {
    expect(editCount(mergeEdits({}, [change({ to: -1 }), change({ to: Number.NaN })]))).toBe(0);
  });
});

describe("omitEditKeys", () => {
  it("drops only the imported cells from a saved overlay", () => {
    const saved = mergeEdits({}, [change(), change({ loc: "014", from: 20, to: 30 })]);
    const next = omitEditKeys(saved, [change({ to: 3 })]);
    expect(editCount(next)).toBe(1);
    expect(Object.values(next)[0].loc).toBe("014");
  });
});

describe("withoutEditedPins", () => {
  const labels = { p1: "001", p2: "002", p3: "a003" };
  const byPin = { p1: { NT: "1" }, p2: { NT: "2" }, p3: { NT: "3" } };

  it("returns the same map when nothing is edited", () => {
    expect(withoutEditedPins(byPin, labels, {})).toBe(byPin);
  });

  it.each([
    ["TMC loc 001", change({ loc: "001" }), ["p2", "p3"]],
    ["TMC loc 002", change({ loc: "002" }), ["p1", "p3"]],
    ["ATR loc a003", change({ study: "atr", loc: "a003", classKey: "" }), ["p1", "p2"]],
  ])("drops only the pin that has an edit: %s", (_name, edit, kept) => {
    const out = withoutEditedPins(byPin, labels, mergeEdits({}, [edit]));
    expect(Object.keys(out)).toEqual(kept);
  });
});

describe("editsForSave / cacheFromSavedEdits", () => {
  it("round-trips TMC and ATR cells for Save", () => {
    const cache = mergeEdits({}, [
      change({ loc: "001", classKey: "Cars" }),
      change({ loc: "014", classKey: "HT", movement: "ET" }),
      change({ study: "atr", loc: "a003", classKey: "" }),
      change({ study: "atr", loc: "a004", classKey: "FHWA1" }),
    ]);
    const payload = editsForSave(cache);
    expect(payload).toHaveLength(4);
    expect(payload.map((row) => row.class_key).sort()).toEqual(["", "Cars", "FHWA1", "HT"]);
    const restored = cacheFromSavedEdits(payload);
    expect(editCount(restored)).toBe(4);
    expect(restored[Object.keys(restored).find((key) => key.includes("a004"))].classKey).toBe("FHWA1");
  });
});
