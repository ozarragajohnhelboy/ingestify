import { describe, expect, it } from "vitest";
import { atrFileForClasses } from "../../../src/lib/atrClassGroups.js";
import {
  PERIOD_DEFAULTS,
  snapPeriodToAvailableTimes,
  startSlotValues,
} from "../../../src/lib/flowCompareCore.js";

const AM = PERIOD_DEFAULTS.AM;
const NOON = PERIOD_DEFAULTS.NOON;
const PM = PERIOD_DEFAULTS.PM;

function quarterHours(fromMin, toMin) {
  const out = [];
  for (let mins = fromMin; mins <= toMin; mins += 15) out.push(mins);
  return out;
}

function labelAt(mins) {
  const hour = Math.floor(mins / 60);
  const minute = String(mins % 60).padStart(2, "0");
  return `5/5/2026 ${hour}:${minute}`;
}

function tmcFile(loc, byMinute) {
  const minutes = Object.keys(byMinute).map(Number).sort((a, b) => a - b);
  return {
    file_name: `26-120066 Cars-${loc}`,
    intervals: minutes.map(labelAt),
    movements: ["NT"],
    series: { NT: { values: minutes.map((mins) => byMinute[mins]) } },
  };
}

function atrFile(loc, byMinute, classes = null) {
  const minutes = Object.keys(byMinute).map(Number).sort((a, b) => a - b);
  const values = minutes.map((mins) => byMinute[mins]);
  const file = {
    file_name: `26-770146 Volume-${loc}`,
    loc_index: loc,
    intervals: minutes.map(labelAt),
    movements: ["NT"],
    series: { NT: { values } },
  };
  if (!classes) return file;
  file.class_series = {
    NT: Object.fromEntries(
      Object.entries(classes).map(([key, share]) => [
        key,
        { values: values.map((value) => Math.round(value * share)) },
      ]),
    ),
  };
  return file;
}

function slotFor(file, period) {
  return Number(startSlotValues(file, period.from, period.to).ST);
}

describe("PERIOD_DEFAULTS", () => {
  it("uses the last 15-minute start of each band so AM, Noon, and PM neither overlap nor skip a slot", () => {
    expect(AM).toEqual({ from: 0, to: 9 * 60 + 45 });
    expect(NOON).toEqual({ from: 10 * 60, to: 13 * 60 + 45 });
    expect(PM).toEqual({ from: 14 * 60, to: 23 * 60 + 45 });
    expect(NOON.from - AM.to).toBe(15);
    expect(PM.from - NOON.to).toBe(15);
  });

  it("snaps a typical TMC day (6:00 am–6:45 pm) onto 6:00–9:45, 10:00–1:45, and 2:00–6:45", () => {
    const times = quarterHours(6 * 60, 18 * 60 + 45);
    expect(snapPeriodToAvailableTimes(AM.from, AM.to, times)).toEqual({ from: 6 * 60, to: 9 * 60 + 45 });
    expect(snapPeriodToAvailableTimes(NOON.from, NOON.to, times)).toEqual({ from: 10 * 60, to: 13 * 60 + 45 });
    expect(snapPeriodToAvailableTimes(PM.from, PM.to, times)).toEqual({ from: 14 * 60, to: 18 * 60 + 45 });
  });

  it("snaps a full-day ATR clock onto 12:00 am–9:45 am, 10:00 am–1:45 pm, and 2:00 pm–11:45 pm", () => {
    const times = quarterHours(0, 23 * 60 + 45);
    expect(snapPeriodToAvailableTimes(AM.from, AM.to, times)).toEqual(AM);
    expect(snapPeriodToAvailableTimes(NOON.from, NOON.to, times)).toEqual(NOON);
    expect(snapPeriodToAvailableTimes(PM.from, PM.to, times)).toEqual(PM);
  });

  it.each(["001", "014"])("puts the 9:45 / 10:00 / 1:45 / 2:00 TMC intervals of loc %s in the right period", (loc) => {
    const file = tmcFile(loc, {
      [9 * 60 + 45]: 1,
      [10 * 60]: 10,
      [13 * 60 + 45]: 100,
      [14 * 60]: 1000,
    });
    expect(slotFor(file, AM)).toBe(1);
    expect(slotFor(file, NOON)).toBe(110);
    expect(slotFor(file, PM)).toBe(1000);
  });

  it.each(["a003", "a004"])("puts the same ATR volume boundaries of %s in the right period", (loc) => {
    const file = atrFile(loc, {
      [9 * 60 + 45]: 1,
      [10 * 60]: 10,
      [13 * 60 + 45]: 100,
      [14 * 60]: 1000,
    });
    expect(slotFor(file, AM)).toBe(1);
    expect(slotFor(file, NOON)).toBe(110);
    expect(slotFor(file, PM)).toBe(1000);
  });

  it.each(["a003", "a004"])("uses the same windows when %s is showing one FHWA class", (loc) => {
    const file = atrFile(
      loc,
      {
        [9 * 60 + 45]: 4,
        [10 * 60]: 8,
        [13 * 60 + 45]: 12,
        [14 * 60]: 16,
      },
      { FHWA1: 0.25, FHWA2: 0.75 },
    );
    const classOne = atrFileForClasses(file, ["FHWA1"]);
    expect(slotFor(classOne, AM)).toBe(1);
    expect(slotFor(classOne, NOON)).toBe(5);
    expect(slotFor(classOne, PM)).toBe(4);
  });
});
