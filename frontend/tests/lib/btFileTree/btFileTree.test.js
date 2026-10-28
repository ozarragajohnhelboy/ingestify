import { describe, expect, it } from "vitest";
import {
  buildBtFileTree,
  extractCollisionBranchFolder,
  extractLocIndexForClassification,
  extractLocIndexForTree,
  extractUploadBranchFolder,
  extractVehicleTypeForTree,
  firstBtFileTreeIndex,
  isBtFileTreeFlat,
  isLikelyVehicleTypeFolder,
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

  it("reads a multi-digit location id and type from a BT CSV basename", () => {
    const file = {
      file_name: "26-360037 Auto-163075.csv",
      object_name: "Data Archive BT/Flowed/CSV/26-360037 Auto-163075.csv",
    };
    expect(extractLocIndexForTree(file)).toBe("163075");
    expect(extractVehicleTypeForTree(file)).toBe("Auto");
  });

  it("returns unknown when the basename has no loc index token", () => {
    expect(extractLocIndexForTree({ file_name: "summary.csv" })).toBe("unknown");
    expect(extractVehicleTypeForTree({ file_name: "summary.csv" })).toBe("Other");
  });

  it("extractLocIndexForClassification falls back to a numeric parent folder", () => {
    const file = {
      file_name: "26-120066 Bikes.csv",
      object_name: "Data Archive BT/Flowed/CSV/002/26-120066 Bikes.csv",
    };
    expect(extractLocIndexForClassification(file)).toBe("002");
    expect(extractLocIndexForTree(file)).toBe("unknown");
  });

  it("supports a multi-digit location id in a numeric parent folder", () => {
    const file = {
      file_name: "26-360037 Auto.csv",
      object_name: "Data Archive BT/Flowed/CSV/163075/26-360037 Auto.csv",
    };
    expect(extractLocIndexForClassification(file)).toBe("163075");
  });
});

describe("extractCollisionBranchFolder", () => {
  it("returns wednesday under CSV when it is a placement folder", () => {
    expect(
      extractCollisionBranchFolder({
        object_name: "Data Archive BT/Flowed/CSV/wednesday/26-023421 Bikes-001.csv",
      }),
    ).toBe("wednesday");
  });

  it("skips vehicle-type folders under CSV and uses the Day folder above", () => {
    expect(
      extractCollisionBranchFolder({
        object_name: "Counted Data 26-510022 Day 3/CSV/Bikes/26-510022 Bikes-001.csv",
      }),
    ).toBe("Counted Data 26-510022 Day 3");
  });

  it("treats Other and Peds Screenline as type folders (not inventing Others/Peds)", () => {
    expect(isLikelyVehicleTypeFolder("Other", "26-510022 Other-001.csv")).toBe(true);
    expect(isLikelyVehicleTypeFolder("Peds Screenline", "26-510022 Peds Screenline-001.csv")).toBe(true);
    expect(
      extractCollisionBranchFolder({
        object_name: "Counted Data 26-510022 Day 3/CSV/Other/26-510022 Other-001.csv",
      }),
    ).toBe("Counted Data 26-510022 Day 3");
    expect(
      extractCollisionBranchFolder({
        object_name: "Counted Data 26-510022 Day 3/CSV/Peds Screenline/26-510022 Peds Screenline-001.csv",
      }),
    ).toBe("Counted Data 26-510022 Day 3");
  });

  it("keeps extractUploadBranchFolder as an alias", () => {
    expect(
      extractUploadBranchFolder(
        { object_name: "Archive/CSV/wednesday/Bikes/26-023421 Bikes-001.csv" },
        "Bikes",
      ),
    ).toBe("wednesday");
  });

  it("returns empty for shallow paths and skips flowed/export folders", () => {
    expect(extractCollisionBranchFolder({ object_name: "file.csv" })).toBe("");
    expect(
      extractCollisionBranchFolder({
        object_name: "export/Flowed/CSV/Cars-001.csv",
      }),
    ).toBe("");
  });

  it("uses a single non-type folder directly under CSV as the branch", () => {
    expect(
      extractCollisionBranchFolder({
        object_name: "Archive/CSV/wednesday/Cars-001.csv",
      }),
    ).toBe("wednesday");
  });

  it("skips flexible type folders (Bobtail/SUV) under Day folders without CSV/", () => {
    expect(isLikelyVehicleTypeFolder("Bobtail", "25-480042 Bobtail-001.csv")).toBe(true);
    expect(isLikelyVehicleTypeFolder("Fork lift Tow", "25-480042 Fork lift Tow-001.csv")).toBe(true);
    expect(
      extractCollisionBranchFolder({
        object_name: "Day 1/Bobtail/25-480042 Bobtail-001.csv",
      }),
    ).toBe("Day 1");
    expect(
      extractCollisionBranchFolder({
        object_name: "Day 2/SUV/25-480042 SUV-001.csv",
      }),
    ).toBe("Day 2");
  });
});

describe("isLikelyVehicleTypeFolder", () => {
  it("rejects empty folder or file names", () => {
    expect(isLikelyVehicleTypeFolder("", "Cars-001.csv")).toBe(false);
    expect(isLikelyVehicleTypeFolder("Cars", "")).toBe(false);
  });

  it("matches detected flow type names and peds/others aliases", () => {
    expect(isLikelyVehicleTypeFolder("Cars", "25-150018 Cars-001.csv")).toBe(true);
    expect(isLikelyVehicleTypeFolder("Peds", "25-150018 Peds-001.csv")).toBe(true);
    expect(isLikelyVehicleTypeFolder("Others", "25-150018 Others-001.csv")).toBe(true);
    expect(isLikelyVehicleTypeFolder("Totals", "25-150018 Total-001.csv")).toBe(true);
    expect(isLikelyVehicleTypeFolder("Total", "25-150018 Totals-001.csv")).toBe(true);
    expect(isLikelyVehicleTypeFolder("Counted Data", "25-150018 Cars-001.csv")).toBe(false);
  });
});

describe("buildBtFileTree", () => {
  it("nests projectId → locIndex → files (no CSV / type folders)", () => {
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
    expect(tree.children[0].name).toBe("25-150018");
    const loc001 = tree.children[0].children[0];
    expect(loc001.name).toBe("001");
    expect(loc001.children.every((n) => n.type === "file")).toBe(true);
    expect(loc001.children.map((n) => n.name).sort()).toEqual([
      "25-150018 Bikes-001.csv",
      "25-150018 Cars-001.csv",
    ]);
    expect(JSON.stringify(tree)).not.toMatch(/CSV|"Bikes"|"Cars"/);
  });

  it("does not nest a lonely wednesday folder when there is no filename collision", () => {
    const files = [
      {
        file_name: "26-023421 Bikes-001.csv",
        object_name: "Data Archive BT/Flowed/CSV/wednesday/26-023421 Bikes-001.csv",
      },
    ];

    const tree = buildBtFileTree(files, { projectId: "26-023421" });
    const loc001 = tree.children[0].children[0];
    expect(loc001.name).toBe("001");
    expect(loc001.children).toEqual([
      expect.objectContaining({ type: "file", name: "26-023421 Bikes-001.csv" }),
    ]);
  });

  it("on collision, nests each file under its Day/branch folder (Other/Peds stay in that day)", () => {
    const files = [
      {
        file_name: "26-510022 Bikes-001.csv",
        object_name: "Counted Data 26-510022 Day 3/CSV/Bikes/26-510022 Bikes-001.csv",
      },
      {
        file_name: "26-510022 Other-001.csv",
        object_name: "Counted Data 26-510022 Day 3/CSV/Other/26-510022 Other-001.csv",
      },
      {
        file_name: "26-510022 Peds Screenline-001.csv",
        object_name: "Counted Data 26-510022 Day 3/CSV/Peds Screenline/26-510022 Peds Screenline-001.csv",
      },
      {
        file_name: "26-510022 Bikes-001.csv",
        object_name: "Counted Data 26-510022 Day 4/CSV/Bikes/26-510022 Bikes-001.csv",
      },
      {
        file_name: "26-510022 Other-001.csv",
        object_name: "Counted Data 26-510022 Day 4/CSV/Other/26-510022 Other-001.csv",
      },
      {
        file_name: "26-510022 Peds Screenline-001.csv",
        object_name: "Counted Data 26-510022 Day 4/CSV/Peds Screenline/26-510022 Peds Screenline-001.csv",
      },
    ];

    const tree = buildBtFileTree(files, { projectId: "26-510022" });
    const project = tree.children[0];
    expect(project.name).toBe("26-510022");
    expect(project.children.map((n) => n.name).sort()).toEqual(["Day 3", "Day 4"]);

    const day3 = project.children.find((n) => n.name === "Day 3");
    expect(day3.children[0].name).toBe("001");
    expect(day3.children[0].children.map((n) => n.name).sort()).toEqual([
      "26-510022 Bikes-001.csv",
      "26-510022 Other-001.csv",
      "26-510022 Peds Screenline-001.csv",
    ]);
    const folderNames = [];
    const walk = (nodes) => {
      for (const n of nodes || []) {
        if (n.type === "folder") {
          folderNames.push(n.name);
          walk(n.children);
        }
      }
    };
    walk(tree.children);
    expect(folderNames).not.toContain("Others");
    expect(folderNames).not.toContain("Peds");
    expect(folderNames).not.toContain("CSV");
  });

  it("does not render Data Archive BT when the same count file also sits under Flowed/CSV", () => {
    const files = [
      {
        file_name: "25-150018 Cars-001.csv",
        object_name: "Data Archive BT/Flowed/CSV/25-150018 Cars-001.csv",
      },
      {
        file_name: "25-150018 Cars-001.csv",
        object_name: "Flowed/CSV/25-150018 Cars-001.csv",
      },
    ];
    const tree = buildBtFileTree(files, { projectId: "25-150018" });
    const folderNames = [];
    const walk = (nodes) => {
      for (const node of nodes || []) {
        if (node.type !== "folder") continue;
        folderNames.push(node.name);
        walk(node.children);
      }
    };
    walk(tree.children);
    expect(folderNames).toEqual(["25-150018", "001"]);
    expect(folderNames).not.toContain("Data Archive BT");
    expect(folderNames).not.toContain("Flowed");
    expect(folderNames).not.toContain("CSV");
  });

  it("does not nest Processed when Flowed/CSV is the count copy", () => {
    const files = [
      {
        file_name: "26-120066 Bikes-001.csv",
        object_name: "Data Archive BT/Flowed/CSV/26-120066 Bikes-001.csv",
      },
      {
        file_name: "26-120066 Bikes-001.csv",
        object_name: "Data Archive BT/Processed/CSV/26-120066 Bikes-001.csv",
      },
      {
        file_name: "26-120066 HTttt-002.csv",
        object_name: "Flowed/CSV/26-120066 HTttt-002.csv",
      },
    ];
    const tree = buildBtFileTree(files, { projectId: "26-120066" });
    const folderNames = [];
    const walk = (nodes) => {
      for (const node of nodes || []) {
        if (node.type !== "folder") continue;
        folderNames.push(node.name);
        walk(node.children);
      }
    };
    walk(tree.children);
    expect(folderNames).not.toContain("Processed");
    expect(folderNames).not.toContain("Data Archive BT");
    expect(folderNames).toEqual(["26-120066", "001", "002"]);
  });

  it("on gate collision, uses each file's own placement folder", () => {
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
    const loc001 = tree.children[0].children[0];
    expect(loc001.children.map((n) => n.name).sort()).toEqual(["NorthGate", "SouthGate"]);
  });

  it("places flexible types under Day folders on collision (not flat under loc)", () => {
    const files = [
      {
        file_name: "25-480042 Bobtail-001.csv",
        object_name: "Day 1/Bobtail/25-480042 Bobtail-001.csv",
      },
      {
        file_name: "25-480042 Bobtail-001.csv",
        object_name: "Day 2/Bobtail/25-480042 Bobtail-001.csv",
      },
      {
        file_name: "25-480042 Cars-001.csv",
        object_name: "Day 1/Cars/25-480042 Cars-001.csv",
      },
      {
        file_name: "25-480042 Cars-001.csv",
        object_name: "Day 2/Cars/25-480042 Cars-001.csv",
      },
    ];
    const tree = buildBtFileTree(files, { projectId: "25-480042" });
    const project = tree.children[0];
    expect(project.children.map((n) => n.name).sort()).toEqual(["Day 1", "Day 2"]);
    const day1 = project.children.find((n) => n.name === "Day 1");
    expect(day1.children[0].name).toBe("001");
    expect(day1.children[0].children.map((n) => n.name).sort()).toEqual([
      "25-480042 Bobtail-001.csv",
      "25-480042 Cars-001.csv",
    ]);
    expect(JSON.stringify(tree)).not.toMatch(/"Bobtail"|"Cars"/);
  });

  it("strips GCS append suffixes from displayed leaf names", () => {
    const tree = buildBtFileTree(
      [
        {
          file_name: "26-510022 Bikes-001(16).csv",
          object_name: "Counted Data Day 3/CSV/Bikes/26-510022 Bikes-001(16).csv",
        },
      ],
      { projectId: "26-510022" },
    );
    const loc001 = tree.children[0].children[0].children[0];
    expect(loc001.name).toBe("001");
    expect(loc001.children.map((n) => n.name)).toEqual(["26-510022 Bikes-001.csv"]);
  });

  it("does not nest a collision branch that duplicates the day folder segment", () => {
    const tree = buildBtFileTree(
      [
        {
          file_name: "26-020098 Bikes-001.csv",
          object_name: "Day-2/wednesday/Flowed/CSV/26-020098 Bikes-001.csv",
        },
        {
          file_name: "26-020098 Bikes-001.csv",
          object_name: "Day-2/thursday/Flowed/CSV/26-020098 Bikes-001.csv",
        },
      ],
      { projectId: "26-020098" },
    );
    const day2 = tree.children[0].children.find((n) => n.name === "Day 2");
    const loc001 = day2.children[0];
    expect(loc001.name).toBe("001");
    const branchNames = loc001.children.filter((n) => n.type === "folder").map((n) => n.name);
    expect(branchNames.sort()).toEqual(["thursday", "wednesday"]);
    expect(branchNames).not.toContain("Day 2");
  });

  it("nests Day folders between project and locIndex from the upload path", () => {
    const tree = buildBtFileTree(
      [
        {
          file_name: "26-020098 Bikes-001.csv",
          object_name: "26-020098/Day 1/001/Flowed/CSV/26-020098 Bikes-001.csv",
        },
        {
          file_name: "26-020098 Bikes-001.csv",
          object_name: "26-020098/Day-2/001/Flowed/CSV/26-020098 Bikes-001.csv",
        },
      ],
      { projectId: "26-020098" },
    );
    const project = tree.children[0];
    expect(project.name).toBe("26-020098");
    expect(project.children.map((n) => n.name).sort()).toEqual(["Day 1", "Day 2"]);
    const day1 = project.children.find((n) => n.name === "Day 1");
    expect(day1.children[0].name).toBe("001");
    expect(day1.children[0].children[0].name).toBe("26-020098 Bikes-001.csv");
  });

  it("falls back to index 0 when there are no files", () => {
    expect(firstBtFileTreeIndex([], { projectId: "25-150018" })).toBe(0);
  });

  it("firstBtFileTreeIndex follows tree order, not raw files array order", () => {
    const files = [
      {
        file_name: "25-150018 Cars-002.csv",
        object_name: "Data Archive BT/Flowed/CSV/25-150018 Cars-002.csv",
      },
      {
        file_name: "25-150018 Bikes-001.csv",
        object_name: "Data Archive BT/Flowed/CSV/25-150018 Bikes-001.csv",
      },
    ];
    expect(firstBtFileTreeIndex(files, { projectId: "25-150018" })).toBe(1);
  });
});

describe("isBtFileTreeFlat", () => {
  it("is true when loc folders only contain files", () => {
    const tree = buildBtFileTree(
      [{ file_name: "Cars-001.csv", object_name: "Flowed/CSV/Cars-001.csv" }],
      { projectId: "25-150018" },
    );
    expect(isBtFileTreeFlat(tree)).toBe(true);
  });

  it("is false when day/branch folders nest files", () => {
    const tree = buildBtFileTree(
      [
        {
          file_name: "25-150018 Cars-001.csv",
          object_name: "NorthGate/Flowed/CSV/25-150018 Cars-001.csv",
        },
        {
          file_name: "25-150018 Cars-001.csv",
          object_name: "SouthGate/Flowed/CSV/25-150018 Cars-001.csv",
        },
      ],
      { projectId: "25-150018" },
    );
    expect(isBtFileTreeFlat(tree)).toBe(false);
  });

  it("treats missing or empty trees as flat", () => {
    expect(isBtFileTreeFlat(null)).toBe(true);
    expect(isBtFileTreeFlat({ children: [] })).toBe(true);
  });

  it("is false when a day folder has loc folders with branch nesting", () => {
    const tree = buildBtFileTree(
      [
        {
          file_name: "25-150018 Cars-001.csv",
          object_name: "Day 1/NorthGate/Flowed/CSV/25-150018 Cars-001.csv",
        },
        {
          file_name: "25-150018 Cars-001.csv",
          object_name: "Day 1/SouthGate/Flowed/CSV/25-150018 Cars-001.csv",
        },
      ],
      { projectId: "25-150018" },
    );
    expect(isBtFileTreeFlat(tree)).toBe(false);
  });

  it("is false when a non-loc folder sits under the project without day/loc layout", () => {
    const tree = {
      children: [
        {
          type: "folder",
          name: "25-150018",
          children: [
            {
              type: "folder",
              name: "Reports",
              children: [{ type: "folder", name: "2024", children: [] }],
            },
          ],
        },
      ],
    };
    expect(isBtFileTreeFlat(tree)).toBe(false);
  });

  it("builds an empty tree for non-array inputs and defaults first index to 0", () => {
    expect(buildBtFileTree(undefined, { projectId: "26-120066" }).children).toEqual([]);
    expect(firstBtFileTreeIndex([])).toBe(0);
  });
});
