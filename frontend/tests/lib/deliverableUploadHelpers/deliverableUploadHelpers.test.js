import { describe, expect, it } from "vitest";
import {
  deliverableMovementForItem,
  deliverableMovementFromFilename,
  deliverableParserMatches,
  deliverableProjectCodeForItem,
  deliverableStudyTypeMatches,
  formatDeliverableDetectSummary,
  friendlyDeliverableFailure,
  groupDeliverableParseErrors,
  UNKNOWN_DELIVERABLE_TEMPLATE_MESSAGE,
  isDeliverableQueueItemReady,
  normalizeDeliverablePrnMovement,
  partitionDeliverableUploadOutcome,
  suggestDeliverableStudyTypeId,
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

  it("labels standalone supporting files without parser metadata", () => {
    expect(
      formatDeliverableDetectSummary({
        ok: true,
        file_role: "asset",
        deliv_type_name: "Supporting file",
        parsed_format: "pdf",
      })
    ).toBe("Supporting file");
  });
});

describe("groupDeliverableParseErrors", () => {
  it("shows one shared message for a folder of unknown templates", () => {
    const groups = groupDeliverableParseErrors([
      {
        uploaded_filename: "unknown_deliv/Safe Gap Time Computation - 011.xlsx",
        error: UNKNOWN_DELIVERABLE_TEMPLATE_MESSAGE,
      },
      {
        uploaded_filename: "unknown_deliv/Safe Gap Time Computation - 012.xlsx",
        error: UNKNOWN_DELIVERABLE_TEMPLATE_MESSAGE,
      },
      {
        uploaded_filename: "unknown_deliv/trj map.csv",
        error: UNKNOWN_DELIVERABLE_TEMPLATE_MESSAGE,
      },
    ]);
    expect(groups).toEqual([
      {
        message: UNKNOWN_DELIVERABLE_TEMPLATE_MESSAGE,
        files: [
          "unknown_deliv/Safe Gap Time Computation - 011.xlsx",
          "unknown_deliv/Safe Gap Time Computation - 012.xlsx",
          "unknown_deliv/trj map.csv",
        ],
      },
    ]);
  });

  it("keeps a single file on its own row and splits different messages", () => {
    const groups = groupDeliverableParseErrors([
      { uploaded_filename: "a.xlsx", error: UNKNOWN_DELIVERABLE_TEMPLATE_MESSAGE },
      { uploaded_filename: "b.csv", error: "Could not read this file." },
      { uploaded_filename: "c.csv", error: "Could not read this file." },
    ]);
    expect(groups).toEqual([
      { message: UNKNOWN_DELIVERABLE_TEMPLATE_MESSAGE, files: ["a.xlsx"] },
      { message: "Could not read this file.", files: ["b.csv", "c.csv"] },
    ]);
  });

  it("returns no groups for an empty or missing list", () => {
    expect(groupDeliverableParseErrors([])).toEqual([]);
    expect(groupDeliverableParseErrors(null)).toEqual([]);
    expect(groupDeliverableParseErrors(undefined)).toEqual([]);
  });

  it("groups blank errors under the unknown-template message", () => {
    expect(
      groupDeliverableParseErrors([
        { uploaded_filename: "a.xlsx", error: "   " },
        { uploaded_filename: "b.xlsx" },
      ])
    ).toEqual([
      {
        message: UNKNOWN_DELIVERABLE_TEMPLATE_MESSAGE,
        files: ["a.xlsx", "b.xlsx"],
      },
    ]);
  });

  it("ignores duplicate message rows that omit a filename", () => {
    expect(
      groupDeliverableParseErrors([
        { uploaded_filename: "a.xlsx", error: "Same issue" },
        { error: "Same issue" },
        { uploaded_filename: "  ", error: "Same issue" },
      ])
    ).toEqual([{ message: "Same issue", files: ["a.xlsx"] }]);
  });

  it("keeps a message-only row when no filename is present", () => {
    expect(groupDeliverableParseErrors([{ error: "Upload slot was not processed." }])).toEqual([
      { message: "Upload slot was not processed.", files: [] },
    ]);
  });
});

describe("friendlyDeliverableFailure", () => {
  it("maps unknown / parser failures to a clear message", () => {
    expect(friendlyDeliverableFailure("This deliverable type is unknown or cannot be parsed.")).toBe(
      UNKNOWN_DELIVERABLE_TEMPLATE_MESSAGE
    );
    expect(friendlyDeliverableFailure("No parser matched this file.")).toBe(
      UNKNOWN_DELIVERABLE_TEMPLATE_MESSAGE
    );
    expect(friendlyDeliverableFailure("")).toBe(UNKNOWN_DELIVERABLE_TEMPLATE_MESSAGE);
    expect(UNKNOWN_DELIVERABLE_TEMPLATE_MESSAGE).toContain("unknown");
    expect(UNKNOWN_DELIVERABLE_TEMPLATE_MESSAGE).toContain("no parser");
    expect(UNKNOWN_DELIVERABLE_TEMPLATE_MESSAGE).toContain("recorded");
  });

  it("maps timeout and unsupported messages", () => {
    expect(friendlyDeliverableFailure("Study-type validation timed out after 120s.")).toBe(
      "Checking this file took too long. Try again."
    );
    expect(friendlyDeliverableFailure("file type .exe is not allowed")).toBe(
      "This file type is not supported."
    );
  });

  it("maps infrastructure wording", () => {
    expect(
      friendlyDeliverableFailure("Database or storage is unavailable. Check the connection and try again.")
    ).toBe("Database or storage is unavailable. Try again shortly.");
  });

  it("maps read failures and truncates very long messages", () => {
    expect(friendlyDeliverableFailure("Could not parse workbook headers")).toBe(
      "Could not read this file."
    );
    expect(friendlyDeliverableFailure("could not read file")).toBe("Could not read this file.");
    const long = "x".repeat(200);
    expect(friendlyDeliverableFailure(long)).toBe(`${"x".repeat(157)}…`);
  });

  it("preserves universal manual template empty-data guidance", () => {
    const msg = "Universal count template has no plottable count data. Add rows below the header.";
    expect(friendlyDeliverableFailure(msg)).toBe(msg);
    const long = `Universal count template has no plottable count data. ${"Keep the sample row. ".repeat(20)}`;
    expect(friendlyDeliverableFailure(long).endsWith("…")).toBe(true);
  });

  it("passes through raw-upload misroute messages", () => {
    expect(friendlyDeliverableFailure("Upload from Raw file upload (BT), not Final Deliverable.")).toContain(
      "Raw file upload (BT)",
    );
  });
});

describe("deliverableStudyTypeMatches", () => {
  it("matches via study name or legacy catalog id", () => {
    expect(deliverableStudyTypeMatches("Volume", "ATR Volume", {
      ok: true,
      file_role: "primary",
      extractor_id: "nycdot_volume",
    })).toBe(true);
    expect(deliverableStudyTypeMatches("nyc-nycdot-volume", "ATR Volume", {
      ok: true,
      file_role: "primary",
      extractor_id: "nycdot_volume",
    })).toBe(true);
    expect(deliverableStudyTypeMatches("Volume", "ATR Volume", {
      ok: true,
      file_role: "primary",
      extractor_id: "class_channel_wide",
    })).toBe(false);
    expect(deliverableStudyTypeMatches("", "ATR Volume")).toBe(false);
  });

  it("matches traffix parser aliases and label-only rows", () => {
    expect(deliverableStudyTypeMatches("TMC", "Traffix export", {
      ok: true,
      file_role: "primary",
      extractor_id: "traffix_tmc",
    })).toBe(true);
    expect(deliverableStudyTypeMatches("Volume", "ATR Volume", {
      ok: true,
      file_role: "primary",
    })).toBe(true);
  });

  it("auto-picks any parser within the selected study group", () => {
    expect(deliverableStudyTypeMatches("TMC", "Turning Movement Count", {
      ok: true,
      file_role: "primary",
      extractor_id: "nds_tmc",
    })).toBe(true);
    expect(deliverableStudyTypeMatches("TMC", "Synchro", {
      ok: true,
      file_role: "primary",
      extractor_id: "synchro_tmc",
    })).toBe(true);
    expect(deliverableStudyTypeMatches("TMC", "Traffix", {
      ok: true,
      file_role: "primary",
      extractor_id: "legacy_parse_adapter",
    })).toBe(true);
    expect(deliverableStudyTypeMatches("Class", "ATR Volume", {
      ok: true,
      file_role: "primary",
      extractor_id: "class_channel_wide",
    })).toBe(true);
    expect(deliverableStudyTypeMatches("Class", "ATR Volume", {
      ok: true,
      file_role: "primary",
      extractor_id: "nyc_vehicle_class",
    })).toBe(true);
  });

  it("does not cross-match Class / Volume / Speed / County", () => {
    expect(deliverableStudyTypeMatches("Class", "ATR Volume", {
      ok: true,
      file_role: "primary",
      extractor_id: "nds_adt_speed",
    })).toBe(false);
    expect(deliverableStudyTypeMatches("Speed", "ATR Volume", {
      ok: true,
      file_role: "primary",
      extractor_id: "nds_adt_speed",
    })).toBe(false);
    expect(deliverableStudyTypeMatches("Volume", "ATR Speed", {
      ok: true,
      file_role: "primary",
      extractor_id: "nds_adt_speed",
    })).toBe(false);
    expect(deliverableStudyTypeMatches("TMC", "ATR Volume", {
      ok: true,
      file_role: "primary",
      extractor_id: "legacy_parse_adapter",
    })).toBe(false);
    expect(deliverableStudyTypeMatches("County volume", "ATR Volume", {
      ok: true,
      file_role: "primary",
      extractor_id: "legacy_parse_adapter",
    })).toBe(true);
  });

  it("rejects supporting files and failed detect rows", () => {
    expect(
      deliverableStudyTypeMatches("Volume", "Supporting file", { ok: true, file_role: "asset" })
    ).toBe(false);
    expect(deliverableStudyTypeMatches("TMC", "Turning Movement Count", { ok: false })).toBe(false);
  });

  it("matches shared-parser aliases across study groups", () => {
    expect(deliverableStudyTypeMatches("Bikes", "Bikes and Peds", {
      ok: true,
      file_role: "primary",
      extractor_id: "bikes_peds_modes",
    })).toBe(true);
    expect(deliverableStudyTypeMatches("Volume PRN", "PRN", {
      ok: true,
      file_role: "primary",
      extractor_id: "prn_atr_15min",
    })).toBe(true);
    expect(deliverableStudyTypeMatches("Class", "ATR Volume", {
      ok: true,
      file_role: "primary",
      extractor_id: "nds_class_bins",
    })).toBe(true);
    expect(deliverableStudyTypeMatches("TMC", "Traffix", {
      ok: true,
      file_role: "primary",
      extractor_id: "legacy_parse_adapter",
    })).toBe(true);
    expect(deliverableStudyTypeMatches("Peds and Bikes", "Bikes and Peds", {
      ok: true,
      file_role: "primary",
      extractor_id: "nys_dtbpi_intervals",
    })).toBe(false);
    expect(deliverableStudyTypeMatches("Supporting file", "Supporting file", {
      ok: true,
      file_role: "asset",
      extractor_id: "project_asset",
    })).toBe(true);
    expect(deliverableStudyTypeMatches("Speed", "ATR Speed", {
      ok: true,
      file_role: "primary",
      extractor_id: "nds_adt_speed",
    })).toBe(true);
    expect(deliverableStudyTypeMatches("TMC", "ATR Volume", {
      ok: true,
      file_role: "primary",
      extractor_id: "legacy_parse_adapter",
    })).toBe(false);
  });
});

describe("suggestDeliverableStudyTypeId", () => {
  it("suggests a study name from detect metadata", () => {
    const id = suggestDeliverableStudyTypeId({
      ok: true,
      file_role: "primary",
      deliv_type_name: "ATR Volume",
      extractor_id: "legacy_parse_adapter",
    });
    expect(id).toBe("County volume");
    expect(deliverableStudyTypeMatches(id, "ATR Volume", {
      ok: true,
      file_role: "primary",
      extractor_id: "legacy_parse_adapter",
    })).toBe(true);
  });

  it("suggests TMC for synchro / traffix detections", () => {
    expect(suggestDeliverableStudyTypeId({
      ok: true,
      file_role: "primary",
      deliv_type_name: "Synchro",
      extractor_id: "synchro_tmc",
    })).toBe("TMC");
    expect(suggestDeliverableStudyTypeId({
      ok: true,
      file_role: "primary",
      deliv_type_name: "Traffix",
      extractor_id: "legacy_parse_adapter",
    })).toBe("TMC");
  });

  it("distinguishes Speed vs Volume for shared ADT parser", () => {
    expect(suggestDeliverableStudyTypeId({
      ok: true,
      file_role: "primary",
      deliv_type_name: "ATR Speed",
      extractor_id: "nds_adt_speed",
    })).toBe("Speed");
    expect(suggestDeliverableStudyTypeId({
      ok: true,
      file_role: "primary",
      deliv_type_name: "ATR Volume",
      extractor_id: "nds_adt_speed",
    })).toBe("Volume");
  });

  it("suggests County volume for legacy adapter when Traffix is not detected", () => {
    expect(
      suggestDeliverableStudyTypeId({
        ok: true,
        file_role: "primary",
        deliv_type_name: "ATR Volume",
        extractor_id: "legacy_parse_adapter",
        confidence: 0.7,
        candidates: [],
      }),
    ).toBe("County volume");
  });

  it("suggests TMC Traffix study when legacy detect label mentions Traffix", () => {
    expect(
      suggestDeliverableStudyTypeId({
        ok: true,
        file_role: "primary",
        deliv_type_name: "Traffix",
        extractor_id: "legacy_parse_adapter",
        confidence: 0.7,
        candidates: [],
      }),
    ).toBe("TMC");
  });

  it("disambiguates shared legacy adapter labels that are not exact deliverable names", () => {
    expect(
      suggestDeliverableStudyTypeId({
        ok: true,
        file_role: "primary",
        deliv_type_name: "Traffix workbook export",
        extractor_id: "legacy_parse_adapter",
        confidence: 0.9,
      }),
    ).toBe("TMC");
    expect(
      suggestDeliverableStudyTypeId({
        ok: true,
        file_role: "primary",
        deliv_type_name: "County volume export",
        extractor_id: "legacy_parse_adapter",
        confidence: 0.9,
      }),
    ).toBe("County volume");
    expect(
      suggestDeliverableStudyTypeId({
        ok: true,
        file_role: "primary",
        deliv_type_name: "Speed corridor export",
        extractor_id: "nds_adt_speed",
        confidence: 0.9,
      }),
    ).toBe("Speed");
    expect(
      suggestDeliverableStudyTypeId({
        ok: true,
        file_role: "primary",
        deliv_type_name: "Daily corridor counts",
        extractor_id: "nds_adt_speed",
        confidence: 0.9,
      }),
    ).toBe("Volume");
  });

  it("suggests Speed vs Volume for shared nds_adt_speed parser", () => {
    expect(
      suggestDeliverableStudyTypeId({
        ok: true,
        file_role: "primary",
        deliv_type_name: "ATR Speed",
        extractor_id: "nds_adt_speed",
        confidence: 0.8,
        candidates: [
          { extractor_id: "nds_adt_speed", confidence: 0.8, deliverable_type: "ATR Speed" },
          { extractor_id: "nds_adt_speed", confidence: 0.6, deliverable_type: "ATR Volume" },
        ],
      }),
    ).toBe("Speed");
    expect(
      suggestDeliverableStudyTypeId({
        ok: true,
        file_role: "primary",
        deliv_type_name: "ATR Volume",
        extractor_id: "nds_adt_speed",
        confidence: 0.8,
        candidates: [
          { extractor_id: "nds_adt_speed", confidence: 0.8, deliverable_type: "ATR Volume" },
        ],
      }),
    ).toBe("Volume");
  });

  it("matches NYCDOT volume grid parser in Volume study group", () => {
    expect(
      deliverableStudyTypeMatches("nyc-nycdot-volume", "ATR Volume", {
        ok: true,
        file_role: "primary",
        extractor_id: "nycdot_volume",
      }),
    ).toBe(true);
  });

  it("suggests nearest study from confidence-ranked candidates before Supporting file", () => {
    expect(suggestDeliverableStudyTypeId({
      ok: true,
      file_role: "primary",
      deliv_type_name: "ATR Volume",
      extractor_id: "class_channel_wide",
      confidence: 0.82,
      candidates: [
        { extractor_id: "class_channel_wide", confidence: 0.82, deliverable_type: "ATR Volume" },
        { extractor_id: "atr_volume_channel", confidence: 0.61, deliverable_type: "ATR Volume" },
      ],
    })).toBe("Class");
  });

  it("suggests Supporting file only when no usable count parser remains", () => {
    expect(suggestDeliverableStudyTypeId({
      ok: true,
      file_role: "asset",
      deliv_type_name: "Supporting file",
      extractor_id: "project_asset",
      confidence: 0.0,
    })).toBe("Supporting file");
    expect(suggestDeliverableStudyTypeId({
      ok: true,
      file_role: "asset",
      deliv_type_name: "Project Asset",
      confidence: 0.2,
      candidates: [
        { extractor_id: "class_channel_wide", confidence: 0.2, deliverable_type: "ATR Volume" },
      ],
    })).toBe("Supporting file");
  });

  it("falls back to study-group match for low-confidence peds masterlist detect", () => {
    expect(suggestDeliverableStudyTypeId({
      ok: true,
      file_role: "primary",
      deliv_type_name: "Bikes and Peds",
      extractor_id: "nycdot_peds_masterlist",
      confidence: 0.2,
      candidates: [],
    })).toBe("Peds Masterlist");
  });

  it("tolerates invalid confidence values and unmatched detect labels", () => {
    const throwing = {
      valueOf() {
        throw new Error("bad confidence");
      },
    };
    expect(suggestDeliverableStudyTypeId({
      ok: true,
      file_role: "primary",
      deliv_type_name: "ATR Volume",
      extractor_id: "class_channel_wide",
      confidence: throwing,
      candidates: [
        {
          extractor_id: "atr_volume_channel",
          confidence: throwing,
          deliverable_type: "ATR Volume",
        },
      ],
    })).toBe("Class");
    expect(suggestDeliverableStudyTypeId({
      ok: true,
      file_role: "primary",
      deliv_type_name: "Unknown deliverable",
      extractor_id: "unknown_parser",
      confidence: 0.1,
      candidates: [],
    })).toBe("Supporting file");
    expect(suggestDeliverableStudyTypeId(null)).toBe("");
  });

  it("maps shared parser aliases to the right study group", () => {
    expect(suggestDeliverableStudyTypeId({
      ok: true,
      file_role: "primary",
      deliv_type_name: "Bikes and Peds",
      extractor_id: "bikes_peds_modes",
      confidence: 0.9,
    })).toBe("Bikes");
    expect(suggestDeliverableStudyTypeId({
      ok: true,
      file_role: "primary",
      deliv_type_name: "ATR Volume",
      extractor_id: "nds_class_bins",
      confidence: 0.9,
    })).toBe("Class");
    expect(suggestDeliverableStudyTypeId({
      ok: true,
      file_role: "primary",
      deliv_type_name: "PRN",
      extractor_id: "prn_volume",
      confidence: 0.9,
    })).toBe("Class PRN");
    expect(suggestDeliverableStudyTypeId({
      ok: true,
      file_role: "primary",
      deliv_type_name: "Traffix",
      extractor_id: "traffix_tmc",
      confidence: 0.9,
    })).toBe("TMC");
    expect(suggestDeliverableStudyTypeId({
      ok: true,
      file_role: "primary",
      deliv_type_name: "ATR Volume",
      extractor_id: "legacy_parse_adapter",
      confidence: 0.9,
    })).toBe("County volume");
    expect(suggestDeliverableStudyTypeId({
      ok: true,
      file_role: "primary",
      deliv_type_name: "ATR Speed",
      extractor_id: "nds_adt_speed",
      confidence: 0.9,
    })).toBe("Speed");
  });
});

describe("deliverable queue helpers", () => {
  it("resolves queue file names and PRN movement precedence", () => {
    expect(
      deliverableMovementForItem({
        relativePath: "folder/11394E1.prn",
        movementOverride: "NL",
        movementFromFilename: "ET",
      }),
    ).toBe("ET");
    expect(
      deliverableMovementForItem({
        file: { name: "site.prn" },
        movementOverride: "NL",
      }),
    ).toBe("NL");
  });
});

describe("deliverableParserMatches", () => {
  it("still accepts raw deliv type names for legacy callers", () => {
    expect(deliverableParserMatches("ATR Volume", "ATR Volume")).toBe(true);
    expect(deliverableParserMatches("ATR Volume", "ATR Speed")).toBe(false);
  });

  it("rejects assets, empty detect labels, and supporting-file labels", () => {
    expect(
      deliverableParserMatches("TMC", "Turning Movement Count", {
        ok: true,
        file_role: "asset",
      }),
    ).toBe(false);
    expect(
      deliverableParserMatches("TMC", "", { ok: true, file_role: "primary" }),
    ).toBe(false);
    expect(
      deliverableParserMatches("TMC", "Supporting file", { ok: true, file_role: "primary" }),
    ).toBe(false);
    expect(
      deliverableParserMatches("TMC", "Turning Movement Count", { ok: false }),
    ).toBe(false);
  });
});

describe("formatDeliverableDetectSummary", () => {
  it("returns null for failed detect rows", () => {
    expect(formatDeliverableDetectSummary({ ok: false })).toBeNull();
  });

  it("labels assets and primary parses for the queue UI", () => {
    expect(formatDeliverableDetectSummary({ ok: true })).toBe("Parsed");
    expect(
      formatDeliverableDetectSummary({
        ok: true,
        file_role: "asset",
        deliv_type_name: "PDF",
      }),
    ).toBe("Supporting file");
    expect(
      formatDeliverableDetectSummary({
        ok: true,
        file_role: "primary",
        deliv_type_name: "Bikes and Peds",
        parsed_format: "xlsx_nyc_peds_masterlist",
        detect_note: "15-minute intervals",
      }),
    ).toBe("Bikes and Peds · xlsx_nyc_peds_masterlist · 15-minute intervals");
  });
});

describe("deliverable study type catalog", () => {
  it("maps NYCDOT peds to nycdot_peds_grid parser", () => {
    const row = getDeliverableStudyType("nyc-nycdot-peds");
    expect(row?.parserId).toBe("nycdot_peds_grid");
    expect(row?.delivTypeName).toBe("Bikes and Peds");
  });

  it("maps NYCDOT peds masterlist to nycdot_peds_masterlist parser", () => {
    const row = getDeliverableStudyType("nyc-nycdot-peds-masterlist");
    expect(row?.parserId).toBe("nycdot_peds_masterlist");
    expect(
      deliverableStudyTypeMatches("Peds Masterlist", "Bikes and Peds", {
        ok: true,
        file_role: "primary",
        extractor_id: "nycdot_peds_masterlist",
      }),
    ).toBe(true);
  });

  it("maps NYCDOT Bikes Peds Custom templates correctly", () => {
    // Bikes Peds custom aliases to nyc-nycdot-bikes (same contract_upload_bikes parser).
    expect(getDeliverableStudyType("nyc-nycdot-bikes-peds")?.id).toBe("nyc-nycdot-bikes");
    expect(getDeliverableStudyType("nyc-nycdot-bikes-peds")?.parserId).toBe("contract_upload_bikes");
    expect(getDeliverableStudyType("nyc-nycdot-bikes-ebikes")?.parserId).toBe("nycdot_bikes_ebikes_grid");
    expect(
      deliverableStudyTypeMatches("nyc-nycdot-bikes-ebikes", "Bikes and Peds", {
        ok: true,
        file_role: "primary",
        extractor_id: "nycdot_bikes_ebikes_grid",
      }),
    ).toBe(true);
    expect(
      deliverableStudyTypeMatches("nyc-nycdot-bikes-peds", "Bikes and Peds", {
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

  it("resolves merged TMC / Synchro / Traffix and Private aliases", () => {
    expect(getDeliverableStudyType("private-nrt-pape-dawson")?.id).toBe("tmc-synchro");
    expect(getDeliverableStudyType("private-nrt-pape-dawson")?.parserId).toBe("synchro_tmc");
    expect(getDeliverableStudyType("private-tmc")?.id).toBe("tmc");
    expect(getDeliverableStudyType("private-nrt-ntwd-synchro")?.id).toBe("tmc-synchro");
    expect(getDeliverableStudyType("private-nrt-kloa-peak-traffix")?.id).toBe("tmc-traffix");
    expect(getDeliverableStudyType("special-parking-study")?.region).toBe("Special Projects");
    expect(getDeliverableStudyType("private-specials-parking")?.region).toBe("Private");
  });
});

describe("partitionDeliverableUploadOutcome", () => {
  it("splits newly uploaded rows from duplicate-skipped rows", () => {
    const outcome = partitionDeliverableUploadOutcome({
      registered: [
        { uploaded_filename: "new.csv", ingest_id: "1" },
        { uploaded_filename: "old.csv", duplicate_skipped: true, etl_status: "duplicate" },
        { uploaded_filename: "legacy.dup", etl_status: "duplicate" },
      ],
      parseErrors: [],
    });
    expect(outcome.registered).toHaveLength(1);
    expect(outcome.registered[0].uploaded_filename).toBe("new.csv");
    expect(outcome.duplicateSkipped).toHaveLength(2);
    expect(outcome.parseErrors).toEqual([]);
  });
});
