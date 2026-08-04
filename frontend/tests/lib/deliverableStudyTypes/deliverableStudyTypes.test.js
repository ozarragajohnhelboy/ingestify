import { describe, expect, it } from "vitest";
import {
  DELIVERABLE_STUDY_TYPES,
  allStudyTypeGroups,
  catalogRowsForStudy,
  deliverableStudyTypeCascaderLabel,
  getDeliverableStudyType,
  parserIdsForStudy,
  resolveStudyGroupName,
  studyGroupStoresAsAsset,
} from "@/lib/deliverableStudyTypes.js";

describe("deliverable study type groups (study-only selection)", () => {
  it("exposes unique study names for the picker", () => {
    const groups = allStudyTypeGroups();
    expect(groups.length).toBeGreaterThan(10);
    const names = groups.map((g) => g.study);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toEqual(expect.arrayContaining(["TMC", "Class", "Volume", "Class PRN", "Volume PRN", "Speed"]));
  });

  it("groups multi-parser studies for auto-pick", () => {
    expect(parserIdsForStudy("TMC")).toEqual(
      expect.arrayContaining(["nds_tmc", "synchro_tmc", "legacy_parse_adapter"])
    );
    expect(parserIdsForStudy("Class")).toEqual(
      expect.arrayContaining(["class_channel_wide", "nyc_vehicle_class"])
    );
    expect(parserIdsForStudy("Volume")).toEqual(
      expect.arrayContaining(["atr_volume_channel", "manual_template", "nds_adt_speed"])
    );
    expect(parserIdsForStudy("Parking")).toEqual(
      expect.arrayContaining(["parking_occupancy_zone", "parking_osp"])
    );
    expect(parserIdsForStudy("Peds")).toEqual(
      expect.arrayContaining(["ms3_ped_crosswalk", "nycdot_peds_grid"])
    );
  });

  it("keeps Class PRN / Volume PRN / Speed as separate study groups", () => {
    expect(parserIdsForStudy("Class PRN")).toEqual(["prn_fixed_width"]);
    expect(parserIdsForStudy("Volume PRN")).toEqual(["prn_fixed_width"]);
    expect(parserIdsForStudy("Speed")).toEqual(["nds_adt_speed"]);
    expect(resolveStudyGroupName("class-prn")).toBe("Class PRN");
    expect(resolveStudyGroupName("volume-prn")).toBe("Volume PRN");
    expect(resolveStudyGroupName("adt-speed")).toBe("Speed");
  });

  it("resolves legacy catalog ids to study names", () => {
    expect(resolveStudyGroupName("private-tmc")).toBe("TMC");
    expect(resolveStudyGroupName("nyc-cod-tmc")).toBe("TMC");
    expect(resolveStudyGroupName("private-class")).toBe("Class");
    expect(resolveStudyGroupName("TMC")).toBe("TMC");
  });

  it("labels the picker with study name only", () => {
    expect(deliverableStudyTypeCascaderLabel("nyc-nycdot-class")).toBe("Class");
    expect(deliverableStudyTypeCascaderLabel("class-prn")).toBe("Class PRN");
    expect(deliverableStudyTypeCascaderLabel("tmc")).toBe("TMC");
    expect(deliverableStudyTypeCascaderLabel("tmc-synchro")).toBe("TMC");
    expect(deliverableStudyTypeCascaderLabel("volume-prn")).toBe("Volume PRN");
  });

  it("flags supporting file study group", () => {
    expect(studyGroupStoresAsAsset("Supporting file")).toBe(true);
    expect(studyGroupStoresAsAsset("Project Asset")).toBe(true);
    expect(studyGroupStoresAsAsset("TMC")).toBe(false);
  });

  it("merges same-parser families to one catalog row each", () => {
    expect(getDeliverableStudyType("nys-penndot-class-bidir")?.id).toBe("class-prn");
    expect(getDeliverableStudyType("private-class")?.id).toBe("class-channel");
    expect(getDeliverableStudyType("nyc-cod-tmc")?.id).toBe("tmc");
    expect(getDeliverableStudyType("private-nrt-pape-dawson")?.id).toBe("tmc-synchro");
    expect(getDeliverableStudyType("nys-specials-tmc-traffix")?.id).toBe("tmc-traffix");
    expect(getDeliverableStudyType("private-specials-screenline")?.id).toBe("peds-bikes-screenline");
    expect(getDeliverableStudyType("nyc-cod-speed")?.id).toBe("adt-speed");
    expect(getDeliverableStudyType("nyc-cod-volume")?.id).toBe("adt-volume");
    expect(getDeliverableStudyType("nys-specials-aerials")?.id).toBe("project-asset");
    expect(catalogRowsForStudy("TMC").map((r) => r.id).sort()).toEqual(
      ["nyc-nycdot-tmc", "tmc", "tmc-synchro", "tmc-traffix"].sort()
    );
    expect(parserIdsForStudy("TMC")).toEqual(
      expect.arrayContaining(["nycdot_tmc_grid", "nds_tmc", "synchro_tmc", "legacy_parse_adapter"])
    );
  });

  it("keeps one active row per mergeable parser (except intentional UX splits)", () => {
    const byParser = new Map();
    for (const row of DELIVERABLE_STUDY_TYPES) {
      const list = byParser.get(row.parserId) || [];
      list.push(row.id);
      byParser.set(row.parserId, list);
    }
    expect(byParser.get("prn_fixed_width")).toEqual(["class-prn", "volume-prn"]);
    expect(byParser.get("nds_adt_speed")).toEqual(["adt-speed", "adt-volume"]);
    expect(byParser.get("legacy_parse_adapter")).toEqual(
      expect.arrayContaining(["ohio-may-county", "tmc-traffix"])
    );
    expect(byParser.get("legacy_parse_adapter")).toHaveLength(2);
    for (const [parser, ids] of byParser) {
      if (["prn_fixed_width", "nds_adt_speed", "legacy_parse_adapter"].includes(parser)) continue;
      expect(ids, parser).toHaveLength(1);
    }
  });
});
