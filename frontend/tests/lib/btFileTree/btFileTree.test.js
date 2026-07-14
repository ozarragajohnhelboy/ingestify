import { describe, expect, it } from "vitest";
import {
  buildBtFileTree,
  extractLocIndexForTree,
  extractUploadBranchFolder,
  extractVehicleTypeForTree,
  isBtFileTreeFlat,
} from "@/lib/btFileTree.js";

describe("extractLocIndexForTree / extractVehicleTypeForTree", () => {
  it("reads loc index and type from the CSV basename", () => {
    const file = {
      file_name: "25-150018 Cars-001.csv",
      object_name: "Data Archive BT/Flowed/CSV/25-150018 Cars-001.csv",
    };
    expect(extractLocIndexForTree(file)).toBe("001");
    expect(extractVehicleTypeForTree(file)).toBe("Cars");
  });
});

describe("extractUploadBranchFolder", () => {
  it("returns only the last user folder under CSV (e.g. wednesday)", () => {
    expect(
      extractUploadBranchFolder(
        { object_name: "Data Archive BT/Flowed/CSV/wednesday/26-023421 Bikes-001.csv" },
        "Bikes",
      ),
    ).toBe("wednesday");
  });

  it("skips the vehicle-type folder and still returns the last user folder", () => {
    expect(
      extractUploadBranchFolder(
        { object_name: "Archive/CSV/wednesday/Bikes/26-023421 Bikes-001.csv" },
        "Bikes",
      ),
    ).toBe("wednesday");
  });
});

describe("buildBtFileTree", () => {
  it("nests projectId → CSV → locIndex → vehicleType → file when files sit directly in CSV/", () => {
    const files = [
      {
        file_name: "25-150018 Bikes-001.csv",
        object_name: "Data Archive BT/Flowed/CSV/25-150018 Bikes-001.csv",
      },
      {
        file_name: "25-150018 Cars-001.csv",
        object_name: "Data Archive BT/Flowed/CSV/25-150018 Cars-001.csv",
      },
    ];

    const tree = buildBtFileTree(files, { projectId: "25-150018" });
    const loc001 = tree.children[0].children[0].children[0];
    expect(loc001.name).toBe("001");
    expect(loc001.children.map((n) => n.name)).toEqual(["Bikes", "Cars"]);
    expect(JSON.stringify(tree)).not.toMatch(/Data Archive|Flowed|wednesday/);
  });

  it("always nests the last CSV child folder (wednesday) under locIndex", () => {
    const files = [
      {
        file_name: "26-023421 Bikes-001.csv",
        object_name: "Data Archive BT/Flowed/CSV/wednesday/26-023421 Bikes-001.csv",
      },
    ];

    const tree = buildBtFileTree(files, { projectId: "26-023421" });
    const loc001 = tree.children[0].children[0].children[0];
    expect(loc001.name).toBe("001");
    expect(loc001.children.map((n) => n.name)).toEqual(["wednesday"]);
    expect(loc001.children[0].children.map((n) => n.name)).toEqual(["Bikes"]);
    expect(loc001.children[0].children[0].children[0]).toMatchObject({
      type: "file",
      name: "26-023421 Bikes-001.csv",
    });
  });

  it("on collision, uses each file's own last folder name (not a fixed label)", () => {
    const files = [
      {
        file_name: "25-150018 Cars-001.csv",
        object_name: "NorthGate/Flowed/CSV/25-150018 Cars-001.csv",
      },
      {
        file_name: "25-150018 Cars-001.csv",
        object_name: "SouthGate/Flowed/CSV/25-150018 Cars-001.csv",
      },
    ];

    const tree = buildBtFileTree(files, { projectId: "25-150018" });
    const loc001 = tree.children[0].children[0].children[0];
    expect(loc001.children.map((n) => n.name).sort()).toEqual(["NorthGate", "SouthGate"]);
  });
});

describe("isBtFileTreeFlat", () => {
  it("is false for the locIndex / type nesting", () => {
    const tree = buildBtFileTree(
      [{ file_name: "Cars-001.csv", object_name: "Flowed/CSV/Cars-001.csv" }],
      { projectId: "25-150018" },
    );
    expect(isBtFileTreeFlat(tree)).toBe(false);
  });
});
