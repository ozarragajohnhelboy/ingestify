import { describe, expect, it } from "vitest";
import {
  deliverableMovementForItem,
  deliverableMovementFromFilename,
  deliverableParserMatches,
  deliverableProjectCodeForItem,
  deliverableStudyTypeMatches,
  formatDeliverableDetectSummary,
  isDeliverableQueueItemReady,
  normalizeDeliverablePrnMovement,
} from "@/lib/deliverableUploadHelpers.js";
import { getDeliverableStudyType } from "@/lib/deliverableStudyTypes.js";
import { NO_PROJECT_ID } from "@/lib/uploadConstants.js";

describe("normalizeDeliverablePrnMovement", () => {
  it("accepts compact TMC, Synchro, and phrase forms", () => {
    expect(normalizeDeliverablePrnMovement("et")).toBe("ET");
    expect(normalizeDeliverablePrnMovement("E")).toBe("ET");
    expect(normalizeDeliverablePrnMovement("NB")).toBe("NT");
    expect(normalizeDeliverablePrnMovement("NL")).toBe("NL");
    expect(normalizeDeliverablePrnMovement("NBL")).toBe("NL");
    expect(normalizeDeliverablePrnMovement("north left")).toBe("NL");
    expect(normalizeDeliverablePrnMovement("SOUTH RIGHT")).toBe("SR");
    expect(normalizeDeliverablePrnMovement("west through")).toBe("WT");
    expect(normalizeDeliverablePrnMovement("eastbound u-turn")).toBe("EU");
    expect(normalizeDeliverablePrnMovement("NORTHLEFT")).toBe("NL");
    expect(normalizeDeliverablePrnMovement("SOUTHBOUNDRIGHT")).toBe("SR");
    expect(normalizeDeliverablePrnMovement("LANE_1")).toBe("");
    expect(normalizeDeliverablePrnMovement("DIR_01")).toBe("");
    expect(normalizeDeliverablePrnMovement("")).toBe("");
  });

  it("maps bare cardinal words to through movements", () => {
    expect(normalizeDeliverablePrnMovement("NORTH")).toBe("NT");
    expect(normalizeDeliverablePrnMovement("southbound")).toBe("ST");
    expect(normalizeDeliverablePrnMovement("EAST")).toBe("ET");
    expect(normalizeDeliverablePrnMovement("Westbound")).toBe("WT");
  });
});

describe("deliverableMovementFromFilename", () => {
  it("reads compact NSEW from PRN stems", () => {
    expect(deliverableMovementFromFilename("11394E1.prn")).toBe("ET");
    expect(deliverableMovementFromFilename("19284N.PRN")).toBe("NT");
    expect(deliverableMovementFromFilename("26563W.prn")).toBe("WT");
    expect(deliverableMovementFromFilename("19284S.prn")).toBe("ST");
  });

  it("reads token NSEW after underscore", () => {
    expect(deliverableMovementFromFilename("230503006405_N11.PRN")).toBe("NT");
  });

  it("reads TMC / Synchro tokens from filename", () => {
    expect(deliverableMovementFromFilename("120066_NL.prn")).toBe("NL");
    expect(deliverableMovementFromFilename("120066_NBL.prn")).toBe("NL");
    expect(deliverableMovementFromFilename("11394SR1.prn")).toBe("SR");
  });

  it("returns empty when no direction letter", () => {
    expect(deliverableMovementFromFilename("392884.PRN")).toBe("");
    expect(deliverableMovementFromFilename("18040.prn")).toBe("");
  });
});

describe("isDeliverableQueueItemReady", () => {
  it("requires location id", () => {
    expect(isDeliverableQueueItemReady({ projectId: "26-360050", locationId: "" })).toBe(false);
    expect(
      isDeliverableQueueItemReady({
        projectId: "",
        locationId: "",
        projectIdNotApplicable: true,
      })
    ).toBe(false);
  });

  it("accepts valid project + location for non-PRN", () => {
    expect(
      isDeliverableQueueItemReady({ projectId: "26-360050", locationId: "001" })
    ).toBe(true);
  });

  it("requires direction for PRN without filename movement", () => {
    expect(
      isDeliverableQueueItemReady({
        projectId: "26-360050",
        locationId: "001",
        relativePath: "392884.PRN",
        requiresMovementChoice: true,
        movementOverride: "",
      })
    ).toBe(false);
    expect(
      isDeliverableQueueItemReady({
        projectId: "26-360050",
        locationId: "001",
        relativePath: "392884.PRN",
        requiresMovementChoice: true,
        movementOverride: "NT",
      })
    ).toBe(true);
  });

  it("accepts PRN when filename already has direction", () => {
    expect(
      isDeliverableQueueItemReady({
        projectId: "26-360050",
        locationId: "001",
        relativePath: "11394E1.prn",
        movementFromFilename: "ET",
        movementOverride: "ET",
      })
    ).toBe(true);
  });

  it("accepts not-applicable project with location", () => {
    expect(
      isDeliverableQueueItemReady({
        projectId: "",
        locationId: "001",
        projectIdNotApplicable: true,
      })
    ).toBe(true);
  });

  it("rejects invalid project when applicable", () => {
    expect(
      isDeliverableQueueItemReady({ projectId: "bad", locationId: "001" })
    ).toBe(false);
  });
});

describe("deliverableMovementForItem", () => {
  it("prefers filename movement over UI override", () => {
    expect(
      deliverableMovementForItem({
        relativePath: "11394E1.prn",
        movementFromFilename: "ET",
        movementOverride: "NT",
      })
    ).toBe("ET");
  });

  it("uses UI override when filename has no direction", () => {
    expect(
      deliverableMovementForItem({
        relativePath: "392884.PRN",
        movementOverride: "WT",
      })
    ).toBe("WT");
  });

  it("returns empty for non-PRN files", () => {
    expect(
      deliverableMovementForItem({
        relativePath: "report.xlsx",
        movementOverride: "NT",
      })
    ).toBe("");
  });

  it("returns empty when PRN has no filename movement or override", () => {
    expect(
      deliverableMovementForItem({
        relativePath: "392884.PRN",
        movementFromFilename: "",
        movementOverride: "",
      })
    ).toBe("");
  });
});

describe("deliverableProjectCodeForItem", () => {
  it("returns NO_PROJ_ID when not applicable", () => {
    expect(
      deliverableProjectCodeForItem({
        projectId: "26-360050",
        projectIdNotApplicable: true,
      })
    ).toBe(NO_PROJECT_ID);
  });

  it("returns trimmed project id when applicable", () => {
    expect(
      deliverableProjectCodeForItem({
        projectId: " 26-360050 ",
        projectIdNotApplicable: false,
      })
    ).toBe("26-360050");
  });

  it("falls back to NO_PROJ_ID when blank", () => {
    expect(deliverableProjectCodeForItem({ projectId: "  " })).toBe(NO_PROJECT_ID);
  });
});

describe("formatDeliverableDetectSummary", () => {
  it("omits internal extractor ids from queue summaries", () => {
    expect(
      formatDeliverableDetectSummary({
        ok: true,
        file_role: "primary",
        deliv_type_name: "Drone",
        parsed_format: "excel",
        extractor_id: "cod_drone_trip_gen",
      })
    ).toBe("Drone · excel");
  });

  it("labels standalone assets without parser metadata", () => {
    expect(
      formatDeliverableDetectSummary({
        ok: true,
        file_role: "asset",
        deliv_type_name: "Project Asset",
        parsed_format: "pdf",
      })
    ).toBe("Project asset");
  });
});

describe("deliverableStudyTypeMatches", () => {
  it("matches via study type catalog id", () => {
    expect(deliverableStudyTypeMatches("nyc-nycdot-volume", "Other Final Deliverable")).toBe(true);
    expect(deliverableStudyTypeMatches("nyc-nycdot-volume", "ATR Volume")).toBe(false);
    expect(deliverableStudyTypeMatches("", "ATR Volume")).toBe(false);
  });

  it("rejects assets and failed detect rows", () => {
    expect(
      deliverableStudyTypeMatches("nyc-nycdot-volume", "Project Asset", { ok: true, file_role: "asset" })
    ).toBe(false);
    expect(deliverableStudyTypeMatches("nyc-nycdot-tmc", "Turning Movement Count", { ok: false })).toBe(false);
  });
});

describe("deliverableParserMatches", () => {
  it("still accepts raw deliv type names for legacy callers", () => {
    expect(deliverableParserMatches("ATR Volume", "ATR Volume")).toBe(true);
    expect(deliverableParserMatches("ATR Volume", "ATR Speed")).toBe(false);
  });
});

describe("deliverable study type catalog", () => {
  it("maps NYCDOT peds to nycdot_peds_grid parser", () => {
    const row = getDeliverableStudyType("nyc-nycdot-peds");
    expect(row?.parserId).toBe("nycdot_peds_grid");
    expect(row?.delivTypeName).toBe("Bikes and Peds");
  });

  it("maps NYCDOT Bikes Peds Custom templates to contract_upload_bikes", () => {
    expect(getDeliverableStudyType("nyc-nycdot-bikes-peds")?.parserId).toBe("contract_upload_bikes");
    expect(getDeliverableStudyType("nyc-nycdot-bikes-ebikes")?.parserId).toBe("contract_upload_bikes");
    expect(
      deliverableStudyTypeMatches("nyc-nycdot-bikes-ebikes", "Bikes and Peds", {
        ok: true,
        file_role: "primary",
        extractor_id: "bikes_peds_modes",
      }),
    ).toBe(true);
  });

  it("matches via extractor_id when deliv type labels differ", () => {
    expect(
      deliverableStudyTypeMatches("private-nrt-pape-dawson", "Synchro", {
        ok: true,
        file_role: "primary",
        extractor_id: "synchro_tmc",
      })
    ).toBe(true);
  });

  it("includes private folder study types", () => {
    const pape = getDeliverableStudyType("private-nrt-pape-dawson");
    expect(pape?.region).toBe("Private");
    expect(pape?.delivTypeName).toBe("Synchro");
    expect(pape?.parserId).toBe("synchro_tmc");
    expect(getDeliverableStudyType("private-tmc")?.region).toBe("Private");
    expect(getDeliverableStudyType("private-nrt-ntwd-synchro")?.delivTypeName).toBe("Synchro");
    expect(getDeliverableStudyType("private-nrt-ewns-labella-synchro")?.subStudy).toBe("Synchro");
    expect(getDeliverableStudyType("private-nrt-kloa-peak-traffix")?.delivTypeName).toBe("Traffix");
    expect(getDeliverableStudyType("special-parking-study")?.region).toBe("Special Projects");
  });
});
