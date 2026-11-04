// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { useTrjLocationIdDetection } from "../../../src/hooks/useTrjLocationIdDetection.js";

function useHarness(initial) {
  const [locationId, setLocationId] = useState("");
  const [additional, setAdditional] = useState([]);
  const [props, setProps] = useState(initial);
  const detection = useTrjLocationIdDetection({
    locationIds: [locationId, ...additional],
    setLocationId,
    setAdditionalLocationIds: setAdditional,
    ...props,
  });
  return { ...detection, locationIds: [locationId, ...additional], setLocationId, setProps };
}

const IDLE = { trjLocalMode: false, trjSourcePrefixes: [], trjDetection: { status: "idle", folderCounts: [] } };

describe("useTrjLocationIdDetection", () => {
  it("fills the location fields from the picked local folder", () => {
    const { result } = renderHook(() => useHarness({ ...IDLE, trjLocalMode: true }));
    act(() => {
      result.current.detectLocalLocationIds([
        { relativePath: "26-770145/001/a.trj" },
        { relativePath: "26-770145/002/b.trj" },
      ], "26-770145");
    });
    expect(result.current.locationIds).toEqual(["001", "002"]);
    expect(result.current.detectedLocationIds).toEqual(["001", "002"]);
    expect(result.current.locationIdsNotFound).toBe(false);
    expect(result.current.locationIdsEdited).toBe(false);
  });

  it("marks the IDs edited when the user changes one, and keeps what was detected", () => {
    const { result } = renderHook(() => useHarness({ ...IDLE, trjLocalMode: true }));
    act(() => {
      result.current.detectLocalLocationIds([{ relativePath: "26-770145/001/a.trj" }], "26-770145");
    });
    act(() => result.current.setLocationId("777"));
    expect(result.current.locationIds).toEqual(["777"]);
    expect(result.current.detectedLocationIds).toEqual(["001"]);
    expect(result.current.locationIdsEdited).toBe(true);
  });

  it("says no ID was found when the folder names have none", () => {
    const { result } = renderHook(() => useHarness({ ...IDLE, trjLocalMode: true }));
    act(() => {
      result.current.detectLocalLocationIds([{ relativePath: "videos/a.trj" }], "videos");
    });
    expect(result.current.locationIdsNotFound).toBe(true);
    expect(result.current.locationIds).toEqual([""]);
  });

  it("fills the location fields from nested folders under a selected project folder", () => {
    const { result } = renderHook(() => useHarness(IDLE));
    act(() => {
      result.current.setProps({
        trjLocalMode: false,
        trjSourcePrefixes: ["moved-from-storage/26-770145"],
        trjDetection: {
          status: "ready",
          folderCounts: [
            { folder: "videos/004_trajectories" },
            { folder: "batch/day1/005 trajectories" },
          ],
        },
      });
    });
    expect(result.current.locationIds).toEqual(["004", "005"]);
    expect(result.current.locationIdsNotFound).toBe(false);
  });

  it("fills the location fields from child folders of a selected project folder", () => {
    const { result } = renderHook(() => useHarness(IDLE));
    act(() => {
      result.current.setProps({
        trjLocalMode: false,
        trjSourcePrefixes: ["moved-from-storage/26-770145"],
        trjDetection: {
          status: "ready",
          folderCounts: [
            { folder: "004_trajectories" },
            { folder: "005 trajectories" },
            { folder: "009 trajectories" },
          ],
        },
      });
    });
    expect(result.current.locationIds).toEqual(["004", "005", "009"]);
    expect(result.current.locationIdsNotFound).toBe(false);
  });

  it("does not treat a project folder name as a location ID", () => {
    const { result } = renderHook(() => useHarness(IDLE));
    act(() => {
      result.current.setProps({
        trjLocalMode: false,
        trjSourcePrefixes: ["moved-from-storage/26-770145"],
        trjDetection: { status: "ready", folderCounts: [{ folder: "26-770145" }] },
      });
    });
    expect(result.current.locationIdsNotFound).toBe(true);
    expect(result.current.locationIds).toEqual([""]);
  });

  it("fills the location fields once the cloud folders are checked", () => {
    const { result } = renderHook(() => useHarness(IDLE));
    act(() => {
      result.current.setProps({
        trjLocalMode: false,
        trjSourcePrefixes: ["TRJ/26-770145"],
        trjDetection: { status: "ready", folderCounts: [{ folder: "001" }, { folder: "002" }] },
      });
    });
    expect(result.current.locationIds).toEqual(["001", "002"]);
    act(() => result.current.setLocationId("555"));
    expect(result.current.locationIds).toEqual(["555", "002"]);
    expect(result.current.locationIdsEdited).toBe(true);
  });

  it("forgets the detection when the cloud selection is cleared", () => {
    const { result } = renderHook(() => useHarness({
      trjLocalMode: false,
      trjSourcePrefixes: ["TRJ/26-770145"],
      trjDetection: { status: "ready", folderCounts: [{ folder: "001" }] },
    }));
    expect(result.current.detectedLocationIds).toEqual(["001"]);
    act(() => result.current.setProps(IDLE));
    expect(result.current.detectedLocationIds).toEqual([]);
    expect(result.current.locationIdsNotFound).toBe(false);
  });
});
