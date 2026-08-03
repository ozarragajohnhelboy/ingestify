import { describe, expect, it } from "vitest";
import {
  deliverableStudyTypeCascaderLabel,
  deliverableStudyTypeGroups,
  deliverableStudyTypeGroupsForTopFolder,
  deliverableStudyTypeLeafLabel,
  deliverableStudyTypeOptionLabel,
  getDeliverableStudyType,
  getStudyTypeSubfolder,
  getStudyTypeTopFolder,
  regionsForProjectStudy,
  STUDY_TYPE_TOP_FOLDERS,
  studyTypesForProjectType,
  studyTypeTopFolderForId,
} from "@/lib/deliverableStudyTypes.js";

describe("deliverableStudyType nested folders", () => {
  it("exposes Contracts, Private, and Special Projects as top folders", () => {
    expect(STUDY_TYPE_TOP_FOLDERS).toEqual(["Contracts", "Private", "Special Projects"]);
  });

  it("maps NYC contract rows under Contracts › NYC", () => {
    const groups = deliverableStudyTypeGroupsForTopFolder("Contracts");
    const nyc = groups.find((g) => g.label === "NYC");
    expect(nyc).toBeTruthy();
    expect(nyc.options.some((row) => row.id === "nyc-cod-drone")).toBe(true);
    expect(getStudyTypeTopFolder(nyc.options[0])).toBe("Contracts");
    expect(getStudyTypeSubfolder(nyc.options[0])).toBe("NYC");
  });

  it("maps Private client folders as subfolders", () => {
    const groups = deliverableStudyTypeGroupsForTopFolder("Private");
    expect(groups.some((g) => g.label === "Class")).toBe(true);
    expect(groups.some((g) => g.label === "Non-regular templates")).toBe(true);
  });

  it("includes client in Contracts option labels", () => {
    const groups = deliverableStudyTypeGroupsForTopFolder("Contracts");
    const cod = groups
      .flatMap((g) => g.options)
      .find((row) => row.id === "nyc-cod-drone");
    expect(deliverableStudyTypeOptionLabel(cod)).toBe("CoD · Drone");
  });

  it("resolves top folder from study type id", () => {
    expect(studyTypeTopFolderForId("private-class")).toBe("Private");
    expect(studyTypeTopFolderForId("nyc-cod-drone")).toBe("Contracts");
    expect(studyTypeTopFolderForId("special-parking-study")).toBe("Special Projects");
  });

  it("flat groups use top › subfolder labels", () => {
    const flat = deliverableStudyTypeGroups();
    expect(flat.some((g) => g.label === "Contracts › NYC")).toBe(true);
    expect(flat.some((g) => g.label === "Private › TMC")).toBe(true);
  });

  it("builds project type › study › region hierarchy", () => {
    const studies = studyTypesForProjectType("Contracts");
    expect(studies.some((row) => row.study === "Class")).toBe(true);

    const regions = regionsForProjectStudy("Contracts", "Class");
    expect(regions).toEqual(expect.arrayContaining(["NYC", "NYS"]));

    const nycClass = getDeliverableStudyType("nyc-nycdot-class");
    expect(deliverableStudyTypeLeafLabel(nycClass, [nycClass])).toBe("NYC");

    const penndot = getDeliverableStudyType("nys-penndot-class-bidir");
    const peers = studyTypesForProjectType("Contracts").find((row) => row.study === "Class")?.options || [];
    expect(deliverableStudyTypeLeafLabel(penndot, peers)).toContain("NYS");
    expect(deliverableStudyTypeLeafLabel(penndot, peers)).toContain("PennDOT");

    expect(deliverableStudyTypeCascaderLabel("nyc-nycdot-class")).toBe(
      "Contracts › Class › NYC"
    );
  });
});
