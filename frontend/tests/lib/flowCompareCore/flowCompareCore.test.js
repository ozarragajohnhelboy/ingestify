import { describe, expect, it } from "vitest";
import {
  collectFlowCompareTypes,
  detectFlowType,
  findDuplicateCoordGroups,
  fileMatchesPinName,
  flowCompare,
  activePeriodsForRange,
  formatLocationAddress,
  buildGeocodeQuery,
  firstStreetSegment,
  geocodeStreetFitsApproach,
  geocodeStreetFitsCorridor,
  buildLocationStreetLookup,
  streetNameForApproach,
  streetNameForCorridorPair,
  streetNameForPinApproach,
  streetsMatch,
  extractLocIndexesFromFiles,
  hasLocationsListStreetData,
  projectPlottedFromLocationsList,
  hasAtrPinCoords,
  withAtrLocIdentity,
  hasKmzPinCoords,
  hasTmcPinCoords,
  isAtrLocIndex,
  atrKmzOverlayFromLocations,
  tmcKmzOverlayFromLocations,
  tmcPinsFromKmzLocations,
  kmzStudyPinIds,
  atrPhysicalSides,
  atrThroughAxisFromFile,
  atrThroughSlots,
  toAtrLocIndex,
  throughAxisFromHeadingDeg,
  throughAxisFromSide,
  mergeProjectLocations,
  locationLabel,
  locationRowKey,
  parseVehicleTypeTokenFromFileName,
  flowFileLocIndexes,
  normalizeClassificationTypeKey,
  normalizeLocIndex,
  boundsFromCoords,
  isPointInBounds,
  inferPeriodFromRange,
  coerceFlowTimeWindow,
  intervalMinutes,
  iterateAdjDif,
  iterateLocHeader,
  noDirectConnectionNotice,
  iterateSlotDif,
  nextPinCode,
  recyclePinCode,
  remapSelectedFlowTypes,
  resolveFileForPin,
  resolveFilesForPin,
  resolveAllFilesForPin,
  isFlowCompareSkipType,
  resolvePinLocDisplay,
  slotValuesByMinute,
  startSlotValues,
  takeNextPinCode,
  comparisonBadgeBoundLabel,
  comparisonBadgesForPin,
  badgesForPinPair,
  badgesForPinLegSide,
  buildCorridorNeighborsByPinSide,
  sortComparisonBadgesByBound,
  groupPinComparisonsByPartner,
  findCorridorNeighborPairs,
  addTmcPairsAcrossAtr,
  corridorPairsForGridView,
  pinIsAtrStation,
  CORRIDOR_FULL_VIA_MAX_PINS,
  findCardinalNeighborPairs,
  computeMapComparisonBadges,
  corridorAxisAligned,
  haversineMeters,
  MAX_NEIGHBOR_DISTANCE_M,
  MAX_CONSECUTIVE_LOC_NEIGHBOR_DISTANCE_M,
  ALIGN_CROSS_TRACK_M,
} from "@/lib/flowCompareCore.js";

describe("flowCompareCore", () => {
  it("parses a BT class and an unbounded numeric location id from the filename", () => {
    const fileName = "26-360037 Auto-123456789012345678901234.csv";
    expect(parseVehicleTypeTokenFromFileName(fileName)).toBe("Auto");
    expect(flowFileLocIndexes(fileName)).toEqual(["123456789012345678901234"]);
  });

  it("resolves Loc display from edited pin name", () => {
    expect(resolvePinLocDisplay("004", "003")).toBe("004");
    expect(resolvePinLocDisplay("4", "003")).toBe("004");
    expect(resolvePinLocDisplay("26-450017 Cars-004.csv", "003")).toBe("004");
    expect(resolvePinLocDisplay("Cars-004(11).csv", "001")).toBe("004");
    expect(resolvePinLocDisplay("", "003")).toBe("003");
    expect(resolvePinLocDisplay("somewhere", "003")).toBe("003");
  });

  it("strips GCS append from locationLabel used in All Flow UI", () => {
    expect(locationLabel("26-450017 Cars-001(16).csv")).toBe("26-450017 Cars-001");
    expect(locationLabel("26-450017 Cars-001.csv")).toBe("26-450017 Cars-001");
  });

  it("detects Locations List street data among project locations", () => {
    expect(hasLocationsListStreetData([])).toBe(false);
    expect(hasLocationsListStreetData(null)).toBe(false);
    expect(
      hasLocationsListStreetData([
        { loc_index: "001", loc_street_ns: null, loc_street_ew: null },
        { loc_index: "002", loc_street_ns: null, loc_street_ew: null },
      ]),
    ).toBe(false);
    expect(
      hasLocationsListStreetData([
        { loc_index: "001", loc_street_ns: null, loc_street_ew: null },
        { loc_index: "002", loc_street_ns: "Main St", loc_street_ew: "Oak Ave" },
      ]),
    ).toBe(true);
    expect(
      hasLocationsListStreetData([{ loc_index: "001", loc_street_ns: "", loc_street_ew: "Oak Ave" }]),
    ).toBe(true);
  });

  it("shows the location list map control only for a Locations List plot", () => {
    const list = [{ loc_index: "001", pin_source: "locations_list", lat: 29.9, lng: -95.2 }];
    const kmz = [{ loc_index: "001", pin_source: "kmz", lat: 29.9, lng: -95.2 }];
    expect(projectPlottedFromLocationsList(list)).toBe(true);
    expect(projectPlottedFromLocationsList(kmz)).toBe(false);
    expect(projectPlottedFromLocationsList([...list, ...kmz])).toBe(false);
    expect(projectPlottedFromLocationsList([])).toBe(false);
  });

  it("detects saved KMZ pin coordinates among project locations", () => {
    expect(hasKmzPinCoords([])).toBe(false);
    expect(hasKmzPinCoords(null)).toBe(false);
    expect(
      hasKmzPinCoords([
        { loc_index: "001", lat: null, lng: null },
        { loc_index: "002", lat: "x", lng: 1 },
      ]),
    ).toBe(false);
    expect(
      hasKmzPinCoords([
        { loc_index: "001", lat: null, lng: null },
        { loc_index: "002", lat: 29.9655, lng: -95.284 },
      ]),
    ).toBe(true);
  });

  it("keeps ATR loc indexes separate from TMC 001", () => {
    expect(normalizeLocIndex("a001")).toBe("a001");
    expect(isAtrLocIndex("a001")).toBe(true);
    expect(isAtrLocIndex("001")).toBe(false);
    expect(toAtrLocIndex("001")).toBe("a001");
    expect(toAtrLocIndex("A1")).toBe("a001");
    expect(hasAtrPinCoords([{ loc_index: "001", lat: 1, lng: 2 }])).toBe(false);
    expect(hasAtrPinCoords([{ loc_index: "a001", lat: 29.97, lng: -95.28 }])).toBe(true);
    expect(hasTmcPinCoords([{ loc_index: "a001", lat: 29.97, lng: -95.28 }])).toBe(false);
    expect(hasTmcPinCoords([{ loc_index: "001", lat: 29.97, lng: -95.28 }])).toBe(true);
    const overlay = atrKmzOverlayFromLocations([
      { loc_id: "tmc", loc_index: "001", lat: 29.9655, lng: -95.284 },
      { loc_id: "atr", loc_index: "a001", lat: 29.9697, lng: -95.2832 },
    ]);
    expect(overlay.matchedKeys).toEqual(["atr"]);
    expect(overlay.byCode.a001).toEqual({ lat: 29.9697, lng: -95.2832 });
    expect(overlay.byCode["001"]).toBeUndefined();
    const tmcOverlay = tmcKmzOverlayFromLocations([
      { loc_id: "tmc", loc_index: "001", lat: 29.9655, lng: -95.284 },
      { loc_id: "atr", loc_index: "a001", lat: 29.9697, lng: -95.2832 },
    ]);
    expect(tmcOverlay.matchedKeys).toEqual(["tmc"]);
    expect(tmcOverlay.byCode["001"]).toEqual({ lat: 29.9655, lng: -95.284 });
    expect(tmcOverlay.byCode.a001).toBeUndefined();
  });

  it("names an ATR pin on the project's own 001 row a001, and drops an older a001 duplicate", () => {
    const own = { loc_id: "r1", loc_index: "001", lat: 29.97, lng: -95.28, pin_study: "ATR" };
    const plain = { loc_id: "r2", loc_index: "002", lat: 29.9, lng: -95.2, pin_study: "TMC" };
    const legacy = { loc_id: "r3", loc_index: "a001", lat: 29.97, lng: -95.28, pin_study: "ATR" };
    expect(withAtrLocIdentity([own, plain]).map((loc) => loc.loc_index)).toEqual(["a001", "002"]);
    expect(withAtrLocIdentity([own, plain, legacy])).toEqual([{ ...own, loc_index: "a001" }, plain]);
    expect(withAtrLocIdentity([legacy])).toEqual([legacy]);
    expect(withAtrLocIdentity(null)).toEqual([]);
    expect(hasAtrPinCoords(withAtrLocIdentity([own]))).toBe(true);
  });

  it("plots TMC KMZ pins that are not already on the map and skips ATR overlay pins", () => {
    const locations = [
      { loc_id: "tmc-1", loc_index: "001", lat: 29.96, lng: -95.28 },
      { loc_id: "tmc-2", loc_index: "002", lat: 29.97, lng: -95.29 },
      { loc_id: "atr-1", loc_index: "a001", lat: 29.98, lng: -95.30 },
    ];
    const already = [{ id: "p1", locationKey: "tmc-1" }];
    expect(tmcPinsFromKmzLocations(locations, already, { p1: "001" })).toEqual([
      { code: "002", locationKey: "tmc-2", lat: 29.97, lng: -95.29 },
    ]);
  });

  it("finds the pins a new KMZ replaces, also after a reopened layout", () => {
    const pins = [
      { id: "t1", locationKey: "tmc-1" },
      { id: "t2", locationKey: "002" },
      { id: "manual" },
      { id: "a1", locationKey: "atr:a001" },
      { id: "a2", locationKey: "a002" },
    ];
    const labels = { t1: "001", t2: "002", manual: "003", a1: "a001", a2: "a002" };
    expect(kmzStudyPinIds(pins, labels, "tmc")).toEqual(["t1", "t2"]);
    expect(kmzStudyPinIds(pins, labels, "atr")).toEqual(["a1", "a2"]);
    expect(kmzStudyPinIds(null, labels, "atr")).toEqual([]);
  });

  it("maps ATR midblock to in and out on each end of one axis", () => {
    expect(throughAxisFromSide("south")).toBe("ns");
    expect(throughAxisFromSide("east")).toBe("ew");
    expect(throughAxisFromSide("")).toBe("");
    expect(throughAxisFromHeadingDeg(0)).toBe("ns");
    expect(throughAxisFromHeadingDeg(90)).toBe("ew");
    expect(throughAxisFromHeadingDeg(40)).toBe("ns");
    expect(throughAxisFromHeadingDeg(50)).toBe("ew");
    expect(atrThroughSlots("ns")).toEqual(["NL", "NT", "SL", "ST"]);
    expect(atrThroughSlots("ew")).toEqual(["WL", "WT", "EL", "ET"]);
    expect(atrPhysicalSides("ns")).toEqual(["north", "south"]);
    expect(atrPhysicalSides("ew")).toEqual(["east", "west"]);
  });

  it("reads the ATR through axis from the movements its report carries", () => {
    expect(atrThroughAxisFromFile({ movements: ["NT", "ST"] })).toBe("ns");
    expect(atrThroughAxisFromFile({ movements: ["st"] })).toBe("ns");
    expect(atrThroughAxisFromFile({ movements: ["ET", "WT"] })).toBe("ew");
    expect(atrThroughAxisFromFile({ movements: ["WT"] })).toBe("ew");
    expect(atrThroughAxisFromFile({ movements: ["NT", "ET"] })).toBe("");
    expect(atrThroughAxisFromFile({ series: { NT: { values: [4] }, ST: { values: [7] } } })).toBe("ns");
    expect(atrThroughAxisFromFile({ movements: [] })).toBe("");
    expect(atrThroughAxisFromFile(null)).toBe("");
  });

  it("goes to the axis that carries the volume when the ATR report lists all four through movements", () => {
    const listsAll = (volumes) => ({
      movements: ["NT", "ST", "ET", "WT"],
      series: Object.fromEntries(
        Object.entries(volumes).map(([mv, values]) => [mv, { values }]),
      ),
    });
    // North–south road, east–west rows are all zeros.
    expect(atrThroughAxisFromFile(listsAll({ NT: [5, 9], ST: [20, 17], ET: [0, 0], WT: [0, 0] }))).toBe("ns");
    // East–west road on another project, north–south rows are all zeros.
    expect(atrThroughAxisFromFile(listsAll({ NT: [0, 0], ST: [0, 0], ET: [40, 31], WT: [12, 8] }))).toBe("ew");
    // Nothing counted on either axis, or an exact tie: no answer.
    expect(atrThroughAxisFromFile(listsAll({ NT: [0], ST: [0], ET: [0], WT: [0] }))).toBe("");
    expect(atrThroughAxisFromFile(listsAll({ NT: [3], ST: [3], ET: [3], WT: [3] }))).toBe("");
  });

  it("detects flow types from filenames", () => {
    expect(detectFlowType("26-450017 Cars-001(3).csv")).toBe("Cars");
    expect(detectFlowType("26-450017 Bikes-002(3).csv")).toBe("Bikes");
    expect(detectFlowType("26-450017 Class 3-001.csv")).toBe("Class 3");
    expect(detectFlowType("26-450017 Bobtail-001.csv")).toBe("Bobtail");
    expect(detectFlowType("25-480042 Fork lift Tow-003.csv")).toBe("Fork lift Tow");
    expect(detectFlowType("26-450017 unknown.csv")).toBeNull();
    expect(detectFlowType("26-450017 Total-001.csv")).toBe("Total");
    expect(detectFlowType("26-450017 Totals-002.csv")).toBe("Totals");
  });

  it("treats Totals as a selectable All Flow type, unlike Peds/Others", () => {
    expect(isFlowCompareSkipType("Peds")).toBe(true);
    expect(isFlowCompareSkipType("Peds_Peds")).toBe(true);
    expect(isFlowCompareSkipType("Others")).toBe(true);
    expect(isFlowCompareSkipType("Totals")).toBe(false);
    expect(isFlowCompareSkipType("Total")).toBe(false);
  });

  it("matches pin names to BT file labels", () => {
    expect(fileMatchesPinName("26-450017 Cars-001(3).csv", "001")).toBe(true);
    expect(fileMatchesPinName("26-450017 Cars-002(3).csv", "001")).toBe(false);
    expect(fileMatchesPinName("26-450017 Cars-001(3).csv", "a001")).toBe(false);
  });

  it("resolves files for a pin name and type", () => {
    const files = [
      { file_name: "26-450017 Cars-001(3).csv", movements: ["NL", "NT"] },
      { file_name: "26-450017 Bikes-001(3).csv", movements: ["NL"] },
    ];
    expect(resolveFileForPin("001", "Cars", files)).toBe("26-450017 Cars-001(3).csv");
  });

  it("normalizes classification keys across case and plural", () => {
    expect(normalizeClassificationTypeKey("Car")).toBe(normalizeClassificationTypeKey("Cars"));
    expect(normalizeClassificationTypeKey("car")).toBe(normalizeClassificationTypeKey("Cars"));
    expect(normalizeClassificationTypeKey("Bike")).toBe(normalizeClassificationTypeKey("Bikes"));
  });

  it("collects one Flow Type entry for mixed Car/Cars/car spellings", () => {
    const files = [
      { file_name: "26-450017 Car-001.csv", movements: ["NL"] },
      { file_name: "26-450017 Cars-002.csv", movements: ["NL"] },
      { file_name: "26-450017 Cars-003.csv", movements: ["NL"] },
      { file_name: "26-450017 car-004.csv", movements: ["NL"] },
      { file_name: "26-450017 Bikes-001.csv", movements: ["NL"] },
      { file_name: "26-450017 Peds-001.csv", movements: ["NL"] },
      { file_name: "26-450017 Total-001.csv", movements: ["NL"] },
      { file_name: "26-450017 Totals-002.csv", movements: ["NL"] },
    ];
    expect(collectFlowCompareTypes(files)).toEqual(["Bikes", "Cars", "Total"]);
  });

  it("keeps a misspelled Flow Type beside the corrected spelling", () => {
    const files = [
      { file_name: "26-450017 Crs-002.csv", movements: ["NL"] },
      { file_name: "26-450017 Cars-002.csv", movements: ["NL"] },
      { file_name: "26-450017 Biks-003.csv", movements: ["NL"] },
    ];
    expect(collectFlowCompareTypes(files)).toEqual(["Biks", "Cars", "Crs"]);
  });

  it("remaps selected Flow Types onto preferred display names by key", () => {
    expect(remapSelectedFlowTypes(["Car", "Bikes"], ["Cars", "Bikes"])).toEqual(["Cars", "Bikes"]);
    expect(remapSelectedFlowTypes(["car"], ["Cars"])).toEqual(["Cars"]);
    expect(remapSelectedFlowTypes(["Trucks"], ["Cars"])).toEqual([]);
  });

  it("resolves all spelling variants for a pin when type is selected by key", () => {
    const files = [
      { file_name: "26-450017 Car-001.csv", movements: ["NL"] },
      { file_name: "26-450017 Cars-001.csv", movements: ["NT"] },
      { file_name: "26-450017 car-001.csv", movements: ["NR"] },
      { file_name: "26-450017 Bikes-001.csv", movements: ["NL"] },
    ];
    const matches = resolveFilesForPin("001", ["Cars"], files);
    expect(matches.map((f) => f.file_name).sort()).toEqual([
      "26-450017 Car-001.csv",
      "26-450017 Cars-001.csv",
      "26-450017 car-001.csv",
    ]);
    expect(resolveFileForPin("001", "Car", files)).toBeTruthy();
  });

  it("resolves Total and Totals CSVs for a pin when either spelling is selected", () => {
    const files = [
      { file_name: "26-450017 Total-001.csv", movements: ["NL"] },
      { file_name: "26-450017 Totals-001.csv", movements: ["NT"] },
      { file_name: "26-450017 Cars-001.csv", movements: ["NR"] },
    ];
    expect(resolveFilesForPin("001", ["Totals"], files).map((f) => f.file_name).sort()).toEqual([
      "26-450017 Total-001.csv",
      "26-450017 Totals-001.csv",
    ]);
    expect(resolveFilesForPin("001", ["Total"], files).map((f) => f.file_name).sort()).toEqual([
      "26-450017 Total-001.csv",
      "26-450017 Totals-001.csv",
    ]);
  });

  it("keeps same-basename CSVs from different day folders for a pin", () => {
    const files = [
      { file_name: "26-020098 Cars-001.csv", object_name: "Day 1 CSV/26-020098 Cars-001.csv" },
      { file_name: "26-020098 Cars-001.csv", object_name: "Day 2 CSV/26-020098 Cars-001.csv" },
    ];
    const matches = resolveFilesForPin("001", ["Cars"], files);
    expect(matches.map((f) => f.object_name).sort()).toEqual([
      "Day 1 CSV/26-020098 Cars-001.csv",
      "Day 2 CSV/26-020098 Cars-001.csv",
    ]);
    expect(resolveAllFilesForPin("001", files)).toHaveLength(2);
  });


  it("computes flow comparison text with a signed, directional diff (b minus a)", () => {
    const cmp = flowCompare("100", "120");
    expect(cmp.text).toBe("20% | +20 | -17%");
    expect(cmp.diff).toBe(20);

    const reversed = flowCompare("120", "100");
    expect(reversed.text).toBe("-17% | -20 | 20%");
    expect(reversed.diff).toBe(-20);
  });

  it("parses minutes from date+time interval labels", () => {
    expect(intervalMinutes("1/21/2026 7:00")).toBe(7 * 60);
    expect(intervalMinutes("1/21/2026 16:45")).toBe(16 * 60 + 45);
    expect(intervalMinutes("16:45")).toBe(16 * 60 + 45);
  });

  it("auto-increments pin codes", () => {
    expect(nextPinCode({})).toBe("001");
    expect(nextPinCode({ a: "001", b: "002" })).toBe("003");
  });

  it("infers period from a from/to range", () => {
    const times = [360, 420, 480, 540, 600, 660, 720, 780, 960, 1020, 1080];
    expect(inferPeriodFromRange(6 * 60, 9 * 60, times)).toBe("AM");
    expect(inferPeriodFromRange(7 * 60, 11 * 60, times)).toBe("AM");
    expect(inferPeriodFromRange(11 * 60, 13 * 60, times)).toBe("NOON");
    expect(inferPeriodFromRange(16 * 60, 18 * 60, times)).toBe("PM");
    expect(inferPeriodFromRange(times[0], times[times.length - 1], times)).toBe("WHOLE_DAY");
  });

  it("snaps a saved From/To that is not in the file onto a time the dropdown can show", () => {
    const times = [6 * 60 + 15, 7 * 60, 8 * 60, 9 * 60];
    expect(coerceFlowTimeWindow(6 * 60, 9 * 60, times, "AM")).toEqual({
      from: 6 * 60 + 15,
      to: 9 * 60,
    });
    expect(coerceFlowTimeWindow(7 * 60, 8 * 60, times, "AM")).toEqual({
      from: 7 * 60,
      to: 8 * 60,
    });
    expect(coerceFlowTimeWindow(null, null, [], "AM")).toEqual({ from: null, to: null });
  });

  it("highlights multiple periods when a manual range spans them", () => {
    const times = [360, 420, 480, 540, 600, 660, 720, 780, 960, 1020, 1080];
    expect(activePeriodsForRange(8 * 60, 12 * 60, times)).toEqual(["AM", "NOON"]);
    expect(activePeriodsForRange(12 * 60, 17 * 60, times)).toEqual(["NOON", "PM"]);
    expect(activePeriodsForRange(7 * 60, 9 * 60, times)).toEqual(["AM"]);
    expect(activePeriodsForRange(times[0], times[times.length - 1], times)).toEqual(["WHOLE_DAY"]);
  });

  it("formats dim_loc addresses for map geocoding", () => {
    expect(formatLocationAddress({
      loc_street_ns: "Rankin Rd",
      loc_street_ew: "Main St",
      loc_city: "Houston",
      loc_county: "Harris County",
    })).toBe("Rankin Rd & Main St, Houston, Harris County");
  });

  it("normalizes slash-separated street aliases", () => {
    expect(firstStreetSegment("Eastex Freeway Feeder Rd/Eastex Fwy/I 69/US 59 NB Frontage Rd"))
      .toBe("Eastex Freeway Feeder Rd");
    expect(firstStreetSegment("Rankin Rd/North Main"))
      .toBe("Rankin Rd/North Main");
    expect(firstStreetSegment("Main St")).toBe("Main St");
    expect(formatLocationAddress({
      loc_street_ns: "Eastex Freeway Feeder Rd/Eastex Fwy/I 69",
      loc_street_ew: "Rankin Rd/North Main",
      loc_city: "Houston",
      loc_county: "Harris County",
    })).toBe("Eastex Freeway Feeder Rd & Rankin Rd/North Main, Houston, Harris County");
    expect(buildGeocodeQuery({
      loc_street_ns: "Eastex Freeway Feeder Rd/Eastex Fwy/I 69",
      loc_street_ew: "Rankin Rd/North Main",
      loc_city: "Houston",
      loc_county: "Harris County",
    })).toBe("Eastex Freeway Feeder Rd and Rankin Rd/North Main, Houston, Harris County");
    expect(buildGeocodeQuery({ loc_index: "001" })).toBe("");
    expect(buildGeocodeQuery({ loc_index: "a001", address_label: "Loc a001" })).toBe("");
  });

  it("picks NS/EW street names for grid corridor labels from the locations list", () => {
    const locByIndex = buildLocationStreetLookup([
      { loc_index: "006", loc_street_ns: "Lincoln St", loc_street_ew: "Pendleton St" },
      { loc_index: "005", loc_street_ns: "Park St", loc_street_ew: "Pendleton St" },
      { loc_index: "008", loc_street_ns: "Lincoln St", loc_street_ew: "College St" },
    ]);
    const pin006 = { id: "p6", locIndex: "006", lat: 34.001, lng: -81.030 };
    const pin005 = { id: "p5", locIndex: "005", lat: 34.001, lng: -81.028 };
    const pin008 = { id: "p8", locIndex: "008", lat: 33.999, lng: -81.030 };
    expect(streetNameForCorridorPair(pin006, pin005, locByIndex)).toBe("Pendleton St");
    expect(streetNameForCorridorPair(pin006, pin008, locByIndex)).toBe("Lincoln St");
    expect(streetNameForPinApproach(pin006, "north", locByIndex)).toBe("Lincoln St");
    expect(streetNameForPinApproach(pin006, "east", locByIndex)).toBe("Pendleton St");
  });

  it("maps schematic approach sides to NS/EW street fields", () => {
    const loc = {
      loc_street_ns: "Congress Ave",
      loc_street_ew: "6th Street",
    };
    expect(streetNameForApproach(loc, "north")).toBe("Congress Ave");
    expect(streetNameForApproach(loc, "south")).toBe("Congress Ave");
    expect(streetNameForApproach(loc, "east")).toBe("6th Street");
    expect(streetNameForApproach(loc, "west")).toBe("6th Street");
    expect(streetNameForApproach(loc, "diagonal")).toBe("");
    expect(streetNameForApproach(null, "north")).toBe("");
  });

  it("treats Peck Road and Peck Rd as the same corridor street", () => {
    expect(streetsMatch("Peck Road", "Peck Rd")).toBe(true);
    expect(streetsMatch("Pendleton St", "Pendleton Street")).toBe(true);
    expect(streetsMatch("Park St", "Lincoln St")).toBe(false);
  });

  it("does not copy the NS street onto E/W when both location columns match", () => {
    const loc = { loc_street_ns: "Peck Road", loc_street_ew: "Peck Rd" };
    expect(streetNameForApproach(loc, "north")).toBe("Peck Road");
    expect(streetNameForApproach(loc, "east")).toBe("");
    expect(geocodeStreetFitsApproach("Peck Road", loc, "east")).toBe("");
    expect(geocodeStreetFitsApproach("Federal Dr", loc, "east")).toBe("Federal Dr");
  });

  it("rejects a geocode that is the other axis of the intersection", () => {
    const loc = { loc_street_ns: "Peck Road", loc_street_ew: "" };
    expect(geocodeStreetFitsApproach("Peck Road", loc, "east")).toBe("");
    expect(geocodeStreetFitsApproach("Federal Drive", loc, "east")).toBe("Federal Drive");
    expect(geocodeStreetFitsApproach("Federal Drive", {
      loc_street_ns: "Peck Road",
      loc_street_ew: "Federal Drive",
    }, "north")).toBe("Peck Road");
    expect(geocodeStreetFitsCorridor(
      "Federal Drive",
      { id: "a", locIndex: "054", lat: 34.07, lng: -118.03 },
      { id: "b", locIndex: "055", lat: 34.08, lng: -118.03 },
      buildLocationStreetLookup([
        { loc_index: "054", loc_street_ns: "Peck Road", loc_street_ew: "Federal Drive" },
        { loc_index: "055", loc_street_ns: "Peck Road", loc_street_ew: "Ramona Blvd" },
      ]),
      "north",
    )).toBe("Peck Road");
  });

  it("does not dash-link nearby pins that sit on different named streets", () => {
    const locByIndex = buildLocationStreetLookup([
      { loc_index: "054", loc_street_ns: "Peck Road", loc_street_ew: "Federal Drive" },
      { loc_index: "066", loc_street_ns: "Santa Anita Ave", loc_street_ew: "Ramona Blvd" },
    ]);
    const a = { id: "p54", locIndex: "054", lat: 34.070, lng: -118.030 };
    const b = { id: "p66", locIndex: "066", lat: 34.070, lng: -118.028 };
    const keys = findCorridorNeighborPairs([a, b], { locByIndex }).map((e) => e.key);
    expect(keys).not.toContain("p54|p66");
  });

  it("keeps a same-street corridor even when a closer pin sits off that road", () => {
    const locByIndex = buildLocationStreetLookup([
      { loc_index: "005", loc_street_ns: "Park St", loc_street_ew: "Pendleton St" },
      { loc_index: "008", loc_street_ns: "Lincoln St", loc_street_ew: "College St" },
      { loc_index: "012", loc_street_ns: "Park St", loc_street_ew: "Greene St" },
    ]);
    const p5 = { id: "p5", locIndex: "005", lat: 34.012, lng: -81.030 };
    const p8 = { id: "p8", locIndex: "008", lat: 34.010, lng: -81.038 };
    const p12 = { id: "p12", locIndex: "012", lat: 34.000, lng: -81.030 };
    const keys = findCorridorNeighborPairs([p5, p8, p12], { locByIndex }).map((e) => e.key);
    expect(keys).toContain("p12|p5");
    expect(keys).not.toContain("p12|p8");
  });

  it("links same-street pins farther than the default 1.2 km neighbor cap", () => {
    const locByIndex = buildLocationStreetLookup([
      { loc_index: "001", loc_street_ns: "Peck Road", loc_street_ew: "Federal Drive" },
      { loc_index: "010", loc_street_ns: "Peck Road", loc_street_ew: "Ramona Blvd" },
    ]);
    const a = { id: "p1", locIndex: "001", lat: 34.000, lng: -118.030 };
    const b = { id: "p10", locIndex: "010", lat: 34.016, lng: -118.030 };
    expect(haversineMeters(a, b)).toBeGreaterThan(1200);
    expect(haversineMeters(a, b)).toBeLessThan(3000);
    const keys = findCorridorNeighborPairs([a, b], { locByIndex }).map((e) => e.key);
    expect(keys).toEqual(["p1|p10"]);
  });

  it("builds location scope bounds from geocoded coords", () => {
    const bounds = boundsFromCoords([
      { lat: 29.76, lng: -95.36 },
      { lat: 29.78, lng: -95.34 },
    ]);
    expect(bounds).not.toBeNull();
    expect(isPointInBounds(29.77, -95.35, bounds)).toBe(true);
    expect(isPointInBounds(30.5, -95.35, bounds)).toBe(false);
    expect(isPointInBounds(29.77, -95.35, null)).toBe(true);
  });

  it("uses a generous minimum pad for a single geocoded location", () => {
    const bounds = boundsFromCoords([{ lat: 29.77, lng: -95.35 }]);
    // LOCATION_SCOPE_MIN_PAD_DEG (0.007°) → ~±0.78 km; center 29.77 → south 29.763, north 29.777
    expect(isPointInBounds(29.775, -95.35, bounds)).toBe(true);
    expect(isPointInBounds(29.765, -95.35, bounds)).toBe(true);
    expect(isPointInBounds(29.755, -95.35, bounds)).toBe(false);
  });

  it("keeps every dim_loc row and merges file-only location indexes", () => {
    const api = [
      { loc_id: "a1", loc_index: "001", loc_street_ns: "A St", loc_street_ew: "B St" },
      { loc_id: "a2", loc_index: "001", loc_street_ns: "C St", loc_street_ew: "D St" },
      { loc_id: "a3", loc_index: "002", loc_street_ns: "E St", loc_street_ew: "F St" },
    ];
    expect(mergeProjectLocations(api, ["003"])).toHaveLength(4);
    expect(locationRowKey(api[0])).toBe("a1");
    expect(locationRowKey(api[1])).toBe("a2");
    expect(extractLocIndexesFromFiles([
      { file_name: "26-470119-001-Class 1.csv" },
      { file_name: "26-470119-002-Class 1.csv" },
    ])).toEqual(["001", "002"]);
  });

  it("reuses deleted pin codes before allocating new ones", () => {
    expect(takeNextPinCode({ a: "001", c: "003" }, ["002"])).toEqual({
      code: "002",
      remaining: [],
    });
    expect(recyclePinCode(["003"], "002")).toEqual(["002", "003"]);
    expect(takeNextPinCode({}, ["001", "002"])).toEqual({
      code: "001",
      remaining: ["002"],
    });
  });

  it("sums all-flow slots when optional movement columns are absent", () => {
    const file = {
      movements: ["NL", "NT", "SL", "ST"],
      intervals: [
        "01/01/2024 07:00",
        "01/01/2024 07:15",
        "01/01/2024 08:45",
      ],
      series: {
        NL: { values: [10, 10, 10] },
        NT: { values: [5, 5, 5] },
        SL: { values: [8, 8, 8] },
        ST: { values: [4, 4, 4] },
      },
    };
    const values = startSlotValues(file, 7 * 60, 8 * 60 + 45);
    expect(values.NT).toBe("15");
    expect(values.ST).not.toBe("null");
  });

  it("reads every interval's slots in one pass, matching the per-interval call", () => {
    const file = {
      movements: ["NL", "NT", "SL", "ST"],
      intervals: ["01/01/2024 07:00", "01/01/2024 07:15", "01/01/2024 07:15"],
      series: {
        NL: { values: [10, 1, 2] },
        NT: { values: [5, 3, 4] },
        SL: { values: [8, null, 1] },
        ST: { values: [4, 6, 7] },
      },
    };
    const byMinute = slotValuesByMinute(file);
    expect([...byMinute.keys()]).toEqual([7 * 60, 7 * 60 + 15]);
    for (const [mins, values] of byMinute) {
      expect(values).toEqual(startSlotValues(file, mins, mins));
    }
    // Repeated labels add together, same as asking for that single minute.
    expect(byMinute.get(7 * 60 + 15).NT).toBe("7");
    expect(slotValuesByMinute(null).size).toBe(0);
  });

  it("marks all-flow slots null when a contributing movement is blank", () => {
    const file = {
      movements: ["NL", "NT", "WL", "WT"],
      intervals: ["01/01/2024 07:00", "01/01/2024 07:15"],
      series: {
        NL: { values: [10, null] },
        NT: { values: [5, 5] },
        WL: { values: [2, 2] },
        WT: { values: [3, 3] },
      },
    };
    const values = startSlotValues(file, 7 * 60, 7 * 60 + 15);
    // NL movement feeds north-in (ST) and east-out (WL) macro sums, not the NL slot label.
    expect(values.ST).toBe("null");
    expect(values.WL).toBe("null");
    expect(values.NT).toBe("10");
  });

  it("counts Microtally L/T/R approach-leg aliases in All Flow without changing U-turn rules", () => {
    const file = {
      movements: ["N2L", "NT"],
      intervals: ["01/01/2024 07:00"],
      series: {
        N2L: { values: [7] },
        NT: { values: [3] },
      },
    };
    const values = startSlotValues(file, 7 * 60, 7 * 60);
    // North IN (ST) = N2L + NT
    expect(values.ST).toBe("10");

    const withU = {
      movements: ["NU", "N2U2"],
      intervals: ["01/01/2024 07:00"],
      series: {
        NU: { values: [1] },
        N2U2: { values: [5] },
      },
    };
    const uValues = startSlotValues(withU, 7 * 60, 7 * 60);
    // North IN keeps NU only; North OUT keeps NU + N2U2 (explicit list)
    expect(uValues.ST).toBe("1");
    expect(uValues.SL).toBe("6");
  });

  it("maps comparison badges to NB/SB/EB/WB bound labels", () => {
    expect(comparisonBadgeBoundLabel({ aSlot: "ST", bSlot: "NT" })).toBe("NB");
    expect(comparisonBadgeBoundLabel({ aSlot: "SL", bSlot: "NL" })).toBe("SB");
    expect(comparisonBadgeBoundLabel({ aSlot: "ET", bSlot: "WT" })).toBe("EB");
    expect(comparisonBadgeBoundLabel({ aSlot: "EL", bSlot: "WL" })).toBe("WB");
    expect(sortComparisonBadgesByBound([
      { id: "b", aSlot: "ET", bSlot: "WT" },
      { id: "a", aSlot: "ST", bSlot: "NT" },
      { id: "c", aSlot: "SL", bSlot: "NL" },
    ]).map((b) => comparisonBadgeBoundLabel(b))).toEqual(["NB", "SB", "EB"]);
  });

  it("filters and groups comparison badges by pin partner (updates when adjacency changes)", () => {
    const badges = [
      {
        id: "h-001-002-a",
        aPinId: "001",
        bPinId: "002",
        direction: "h",
        cmp: { text: "100% | +3 | -100%", tone: "off" },
      },
      {
        id: "h-001-002-b",
        aPinId: "001",
        bPinId: "002",
        direction: "h",
        cmp: { text: "0% | 0 | 0%", tone: "match" },
      },
      {
        id: "v-003-004-a",
        aPinId: "003",
        bPinId: "004",
        direction: "v",
        cmp: { text: "10% | +1 | -9%", tone: "near" },
      },
    ];
    expect(comparisonBadgesForPin(badges, "001")).toHaveLength(2);
    expect(comparisonBadgesForPin(badges, "003")).toHaveLength(1);
    expect(comparisonBadgesForPin(badges, "999")).toEqual([]);

    const groups001 = groupPinComparisonsByPartner(badges, "001", (id) => id);
    expect(groups001).toHaveLength(1);
    expect(groups001[0].partnerId).toBe("002");
    expect(groups001[0].partnerLabel).toBe("002");
    expect(groups001[0].badges).toHaveLength(2);

    // After "dragging" 001 next to 003 instead of 002 — only the new pair remains.
    const afterDrag = [
      {
        id: "h-001-003-a",
        aPinId: "001",
        bPinId: "003",
        direction: "h",
        cmp: { text: "50% | +2 | -33%", tone: "near" },
      },
    ];
    const groupsAfter = groupPinComparisonsByPartner(afterDrag, "001", (id) => id);
    expect(groupsAfter.map((g) => g.partnerId)).toEqual(["003"]);
  });

  it("filters comparison badges for corridor pairs and leg sides", () => {
    const badges = [
      { id: "1", aPinId: "a", bPinId: "b", aSlot: "ET", bSlot: "WT", cmp: { text: "1" } },
      { id: "2", aPinId: "a", bPinId: "b", aSlot: "EL", bSlot: "WL", cmp: { text: "2" } },
      { id: "3", aPinId: "a", bPinId: "c", aSlot: "ST", bSlot: "NT", cmp: { text: "3" } },
    ];
    expect(badgesForPinPair(badges, "a", "b")).toHaveLength(2);
    expect(badgesForPinPair(badges, "b", "a")).toHaveLength(2);
    // E–W legs (east and west) both surface EB/WB corridor badges for the same partner.
    expect(badgesForPinLegSide(badges, "a", "east", "b").map((b) => b.id)).toEqual(["1", "2"]);
    expect(badgesForPinLegSide(badges, "a", "west", "b").map((b) => b.id)).toEqual(["1", "2"]);
    // N–S legs surface NB/SB; no horizontal badges for a vertical partner.
    expect(badgesForPinLegSide(badges, "a", "north", "c").map((b) => b.id)).toEqual(["3"]);
    expect(badgesForPinLegSide(badges, "a", "west", "c")).toEqual([]);
  });

  it("matches badge pin ids when one side is numeric and the other is a string", () => {
    const badges = [
      { id: "1", aPinId: 1, bPinId: "2", aSlot: "ET", bSlot: "WT", cmp: { text: "1" } },
      { id: "2", aPinId: "2", bPinId: 3, aSlot: "EL", bSlot: "WL", cmp: { text: "2" } },
    ];
    expect(badgesForPinPair(badges, "1", "2")).toHaveLength(1);
    expect(badgesForPinPair(badges, 2, 3)).toHaveLength(1);
    expect(comparisonBadgesForPin(badges, "1")).toHaveLength(1);
    expect(comparisonBadgesForPin(badges, 3)).toHaveLength(1);
    expect(badgesForPinLegSide(badges, 1, "east", "2").map((b) => b.id)).toEqual(["1"]);
  });

  it("builds corridor neighbor sides from geographic pairs", () => {
    const pins = [
      { id: "w", lat: 30.0, lng: -97.001, locIndex: "001" },
      { id: "e", lat: 30.0, lng: -97.0, locIndex: "002" },
    ];
    const map = buildCorridorNeighborsByPinSide(pins);
    expect(map.w?.east).toBe("e");
    expect(map.e?.west).toBe("w");
  });

  it("finds location groups that share nearly the same coordinates", () => {
    const groups = findDuplicateCoordGroups([
      { id: "001", lat: 32.75, lng: -97.05, label: "001" },
      { id: "002", lat: 32.7500001, lng: -97.0500001, label: "002" },
      { id: "003", lat: 32.80, lng: -97.10, label: "003" },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].map((p) => p.id).sort()).toEqual(["001", "002"]);
  });

  it("returns no duplicate groups when every location has a distinct spot", () => {
    expect(findDuplicateCoordGroups([
      { id: "001", lat: 32.75, lng: -97.05 },
      { id: "002", lat: 32.76, lng: -97.06 },
    ])).toEqual([]);
  });

  it("matches Excel Iterate Adj Dif formulas and Loc headers", () => {
    expect(iterateAdjDif("WB", 2, 0, 0)).toBe(2);
    expect(iterateAdjDif("WB", 2, 1, 0)).toBe(3);
    expect(iterateAdjDif("EB", 2, 1, 0)).toBe(1);
    expect(iterateAdjDif("NB", -3, 0, 2)).toBe(-5);
    expect(iterateAdjDif("SB", -3, 0, 2)).toBe(-1);
    expect(iterateLocHeader("001")).toBe("Loc 001");
    expect(iterateLocHeader("1", "Cars-002")).toBe("Loc 001");
    expect(iterateLocHeader("", "25-130382 Cars-002")).toBe("Loc 002");
    expect(noDirectConnectionNotice("Loc 003", "Loc a001")).toBe(
      "Loc 003 and Loc a001 have no direct connection.",
    );
    expect(noDirectConnectionNotice("Loc 015", "Loc 016")).toBe(
      "Loc 015 and Loc 016 have no direct connection.",
    );
  });

  it("matches Excel iterate_2025 slot Dif signs", () => {
    // NB = ST(A) − NT(B); WB = EL(A) − WL(B)
    expect(iterateSlotDif("NB", 281, 279)).toBe(2);
    expect(iterateSlotDif("WB", 100, 90)).toBe(10);
    // SB = NL(B) − SL(A); EB = WT(B) − ET(A)
    expect(iterateSlotDif("SB", 50, 55)).toBe(5);
    expect(iterateSlotDif("EB", 10, 12)).toBe(2);
    expect(iterateSlotDif("NB", null, 1)).toBeNull();
  });

  it("connects the L-corner (005–006 and 006–008) instead of the 005–008 shortcut", () => {
    // 008 is closer east of 005 than 006 is (006 sits further down the diagonal).
    const loc005 = { id: "005", lat: 40.0000, lng: -74.0050 };
    const loc006 = { id: "006", lat: 39.9970, lng: -74.0000 };
    const loc008 = { id: "008", lat: 40.0000, lng: -74.0000 };
    const keys = findCorridorNeighborPairs([loc005, loc006, loc008])
      .map((e) => e.key)
      .sort();
    expect(keys).toEqual(["005|006", "006|008"]);
    const { horizontal, vertical } = findCardinalNeighborPairs([loc005, loc006, loc008]);
    const hKeys = horizontal.map((p) => [p.west.id, p.east.id].sort().join("|")).sort();
    const vKeys = vertical.map((p) => [p.north.id, p.south.id].sort().join("|")).sort();
    expect([...hKeys, ...vKeys].sort()).toEqual(["005|006", "006|008"]);
  });

  it("keeps consecutive pins on a straight street and skips the far hop", () => {
    const a = { id: "a", lat: 40.00, lng: -74.000 };
    const b = { id: "b", lat: 40.00, lng: -74.003 };
    const c = { id: "c", lat: 40.00, lng: -74.006 };
    const keys = findCorridorNeighborPairs([a, b, c]).map((e) => e.key).sort();
    expect(keys).toEqual(["a|b", "b|c"]);
  });

  it("links consecutive loc indexes beyond the default 1200m neighbor cap", () => {
    // ~1.45 km apart at this latitude — over MAX_NEIGHBOR_DISTANCE_M, under consecutive cap.
    const loc001 = { id: "p1", locIndex: "001", lat: 29.96, lng: -95.290 };
    const loc002 = { id: "p2", locIndex: "002", lat: 29.96, lng: -95.275 };
    const loc003 = { id: "p3", locIndex: "003", lat: 29.96, lng: -95.260 };
    const d12 = haversineMeters(loc001, loc002);
    const d23 = haversineMeters(loc002, loc003);
    expect(d12).toBeGreaterThan(MAX_NEIGHBOR_DISTANCE_M);
    expect(d23).toBeGreaterThan(MAX_NEIGHBOR_DISTANCE_M);
    expect(d12).toBeLessThan(MAX_CONSECUTIVE_LOC_NEIGHBOR_DISTANCE_M);
    expect(d23).toBeLessThan(MAX_CONSECUTIVE_LOC_NEIGHBOR_DISTANCE_M);

    const keys = findCorridorNeighborPairs([loc001, loc002, loc003])
      .map((e) => e.key)
      .sort();
    expect(keys).toEqual(["p1|p2", "p2|p3"]);
  });

  it("uses labels map to detect consecutive locs when pin.locIndex is missing", () => {
    const loc001 = { id: "p1", lat: 29.96, lng: -95.290 };
    const loc002 = { id: "p2", lat: 29.96, lng: -95.275 };
    const loc003 = { id: "p3", lat: 29.96, lng: -95.260 };
    const cell = { ET: "10", WT: "10", EL: "0", WL: "0" };
    const badges = computeMapComparisonBadges(
      [loc001, loc002, loc003],
      { p1: cell, p2: cell, p3: cell },
      {},
      { p1: "001", p2: "002", p3: "003" },
    );
    const partnersFor = (pinId) => [
      ...new Set(
        badges
          .filter((b) => b.aPinId === pinId || b.bPinId === pinId)
          .map((b) => (b.aPinId === pinId ? b.bPinId : b.aPinId)),
      ),
    ].sort();
    expect(partnersFor("p2")).toEqual(["p1", "p3"]);
    expect(partnersFor("p3")).toEqual(["p2"]);
  });

  it("still rejects non-consecutive pairs beyond the default 1200m cap", () => {
    const loc001 = { id: "p1", locIndex: "001", lat: 29.96, lng: -95.290 };
    const loc003 = { id: "p3", locIndex: "003", lat: 29.96, lng: -95.275 };
    expect(haversineMeters(loc001, loc003)).toBeGreaterThan(MAX_NEIGHBOR_DISTANCE_M);
    expect(findCorridorNeighborPairs([loc001, loc003])).toEqual([]);
  });

  it("drops diagonal / offset pins within 1200m (no shared corridor axis)", () => {
    expect(ALIGN_CROSS_TRACK_M).toBe(100);
    // ~500m apart on a SE diagonal — under neighbor cap, over cross-track.
    const a = { id: "d1", locIndex: "010", lat: 40.000, lng: -74.000 };
    const b = { id: "d2", locIndex: "020", lat: 39.997, lng: -73.996 };
    expect(haversineMeters(a, b)).toBeLessThan(MAX_NEIGHBOR_DISTANCE_M);
    expect(corridorAxisAligned(a, b)).toBe(false);
    expect(findCorridorNeighborPairs([a, b])).toEqual([]);
  });

  it("does not link pins on parallel E–W streets", () => {
    // ~334m N–S gap + strong E–W stagger: NS/diagonal pairs fail alignment even
    // with jog allowance; only along-street E–W neighbors should link.
    const northW = { id: "nw", locIndex: "001", lat: 40.003, lng: -74.0060 };
    const northE = { id: "ne", locIndex: "002", lat: 40.003, lng: -74.0000 };
    const southW = { id: "sw", locIndex: "010", lat: 40.000, lng: -74.0030 };
    const southE = { id: "se", locIndex: "011", lat: 40.000, lng: -73.9970 };
    const nsOffsetM = Math.abs(northW.lat - southW.lat) * 111320;
    expect(nsOffsetM).toBeGreaterThan(ALIGN_CROSS_TRACK_M);
    expect(corridorAxisAligned(northW, southW)).toBe(false);
    expect(corridorAxisAligned(northW, southE)).toBe(false);
    expect(corridorAxisAligned(northE, southW)).toBe(false);
    const keys = findCorridorNeighborPairs([northW, northE, southW, southE])
      .map((e) => e.key)
      .sort();
    expect(keys).toEqual(["ne|nw", "se|sw"]);
  });

  it("on a colinear corridor links only adjacent pins (006–005–004)", () => {
    const loc006 = { id: "006", locIndex: "006", lat: 40.000, lng: -74.006 };
    const loc005 = { id: "005", locIndex: "005", lat: 40.000, lng: -74.003 };
    const loc004 = { id: "004", locIndex: "004", lat: 40.000, lng: -74.000 };
    const keys = findCorridorNeighborPairs([loc006, loc005, loc004])
      .map((e) => e.key)
      .sort();
    expect(keys).toEqual(["004|005", "005|006"]);
  });

  it("keeps TMC–TMC plus TMC–ATR when an ATR sits on that road", () => {
    const loc001 = { id: "001", locIndex: "001", lat: 40.006, lng: -74.000 };
    const atr = {
      id: "atr-1",
      locIndex: "a001",
      locationKey: "atr:a001",
      lat: 40.003,
      lng: -74.000,
    };
    const loc002 = { id: "002", locIndex: "002", lat: 40.000, lng: -74.000 };
    expect(pinIsAtrStation(atr)).toBe(true);
    expect(pinIsAtrStation(loc001)).toBe(false);
    const keys = findCorridorNeighborPairs([loc001, atr, loc002]).map((e) => e.key).sort();
    expect(keys).toEqual(["001|002", "001|atr-1", "002|atr-1"]);
    const kept = addTmcPairsAcrossAtr(
      [
        { a: loc001, b: atr, dist: haversineMeters(loc001, atr) },
        { a: atr, b: loc002, dist: haversineMeters(atr, loc002) },
      ],
      [loc001, atr, loc002],
    );
    expect(kept.map((e) => [e.a.id, e.b.id].sort().join("|")).sort()).toEqual([
      "001|002",
      "001|atr-1",
      "002|atr-1",
    ]);
  });

  it("joins the TMC next to an ATR when the ATR already reaches a far TMC on a bend", () => {
    const loc010 = { id: "010", locIndex: "010", lat: 34.060, lng: -118.030 };
    const a004 = {
      id: "atr-4",
      locIndex: "a004",
      locationKey: "atr:a004",
      lat: 34.061,
      lng: -118.030,
    };
    const loc018 = { id: "018", locIndex: "018", lat: 34.075, lng: -118.018 };
    const kept = addTmcPairsAcrossAtr(
      [
        { a: loc010, b: a004, dist: haversineMeters(loc010, a004) },
        { a: a004, b: loc018, dist: haversineMeters(a004, loc018) },
      ],
      [loc010, a004, loc018],
    );
    expect(kept.map((e) => [e.a.id, e.b.id].sort().join("|")).sort()).toEqual([
      "010|018",
      "010|atr-4",
      "018|atr-4",
    ]);
  });

  it("does not join perpendicular TMC neighbors of a crossroads ATR", () => {
    const a004 = {
      id: "atr-4",
      locIndex: "a004",
      locationKey: "atr:a004",
      lat: 34.071,
      lng: -118.030,
    };
    const loc010 = { id: "010", locIndex: "010", lat: 34.060, lng: -118.030 };
    const loc018 = { id: "018", locIndex: "018", lat: 34.082, lng: -118.030 };
    const loc009 = { id: "009", locIndex: "009", lat: 34.071, lng: -118.045 };
    const loc011 = { id: "011", locIndex: "011", lat: 34.071, lng: -118.015 };
    const pins = [loc010, loc018, loc009, loc011, a004];
    const hop = (a, b) => ({ a, b, dist: haversineMeters(a, b) });
    const kept = addTmcPairsAcrossAtr(
      [hop(loc010, a004), hop(loc018, a004), hop(loc009, a004), hop(loc011, a004)],
      pins,
    );
    const keys = kept.map((e) => [e.a.id, e.b.id].sort().join("|")).sort();
    expect(keys).toEqual([
      "009|011",
      "009|atr-4",
      "010|018",
      "010|atr-4",
      "011|atr-4",
      "018|atr-4",
    ]);
  });

  it("does not skip a TMC already on that through road", () => {
    const loc009 = { id: "009", locIndex: "009", lat: 34.070, lng: -118.045 };
    const a004 = {
      id: "atr-4",
      locIndex: "a004",
      locationKey: "atr:a004",
      lat: 34.070,
      lng: -118.030,
    };
    const loc010 = { id: "010", locIndex: "010", lat: 34.070, lng: -118.022 };
    const loc011 = { id: "011", locIndex: "011", lat: 34.070, lng: -118.015 };
    const hop = (a, b) => ({ a, b, dist: haversineMeters(a, b) });
    const kept = addTmcPairsAcrossAtr(
      [hop(loc009, a004), hop(loc011, a004)],
      [loc009, loc010, loc011, a004],
    );
    const keys = kept.map((e) => [e.a.id, e.b.id].sort().join("|")).sort();
    expect(keys).toContain("009|atr-4");
    expect(keys).toContain("011|atr-4");
    expect(keys).not.toContain("009|011");
  });

  it("does not join 009 to 018 when Havana bends east of a004", () => {
    const loc009 = { id: "009", locIndex: "009", lat: 34.070, lng: -118.045 };
    const loc010 = { id: "010", locIndex: "010", lat: 34.070, lng: -118.030 };
    const loc018 = { id: "018", locIndex: "018", lat: 34.082, lng: -118.018 };
    const a004 = {
      id: "atr-4",
      locIndex: "a004",
      locationKey: "atr:a004",
      lat: 34.071,
      lng: -118.030,
    };
    const hop = (a, b) => ({ a, b, dist: haversineMeters(a, b) });
    const kept = addTmcPairsAcrossAtr(
      [
        hop(loc009, a004),
        hop(loc010, a004),
        hop(loc018, a004),
        hop(loc009, loc018),
        hop(loc009, loc010),
      ],
      [loc009, loc010, loc018, a004],
    );
    const keys = kept.map((e) => [e.a.id, e.b.id].sort().join("|")).sort();
    expect(keys).toContain("009|010");
    expect(keys).toContain("010|018");
    expect(keys).not.toContain("009|018");
  });

  it("keeps a TMC–TMC corridor when an ATR sits on a side street of only one end", () => {
    const west = { id: "032", locIndex: "032", lat: 34.068, lng: -118.040 };
    const east = { id: "033", locIndex: "033", lat: 34.072, lng: -118.030 };
    const south = { id: "040", locIndex: "040", lat: 34.060, lng: -118.030 };
    const atr = {
      id: "atr-9",
      locIndex: "a009",
      locationKey: "atr:a009",
      lat: 34.066,
      lng: -118.030,
    };
    const hop = (a, b) => ({ a, b, dist: haversineMeters(a, b) });
    const kept = addTmcPairsAcrossAtr(
      [hop(west, east), hop(east, south), hop(east, atr), hop(atr, south)],
      [west, east, south, atr],
    );
    const keys = kept.map((e) => [e.a.id, e.b.id].sort().join("|"));
    expect(keys).toContain("032|033");
  });

  it("joins 009 to 010 on 160th when a004 sits just north of 010", () => {
    const loc009 = { id: "009", locIndex: "009", lat: 34.070, lng: -118.045 };
    const loc010 = { id: "010", locIndex: "010", lat: 34.070, lng: -118.030 };
    const loc018 = { id: "018", locIndex: "018", lat: 34.082, lng: -118.018 };
    const a004 = {
      id: "atr-4",
      locIndex: "a004",
      locationKey: "atr:a004",
      lat: 34.071,
      lng: -118.030,
    };
    const hop = (a, b) => ({ a, b, dist: haversineMeters(a, b) });
    const kept = addTmcPairsAcrossAtr(
      [hop(loc009, a004), hop(loc010, a004), hop(loc018, a004)],
      [loc009, loc010, loc018, a004],
    );
    const keys = kept.map((e) => [e.a.id, e.b.id].sort().join("|")).sort();
    expect(keys).toContain("009|010");
    expect(keys).toContain("010|018");
    expect(keys).not.toContain("009|018");
  });

  it("connects the far TMC when the ATR sits between two TMCs on one road", () => {
    const loc007 = { id: "007", locIndex: "007", lat: 40.000383, lng: -104.837322 };
    const loc012 = { id: "012", locIndex: "012", lat: 39.986951, lng: -104.837384 };
    const loc011 = { id: "011", locIndex: "011", lat: 39.987241, lng: -104.844851 };
    const a006 = {
      id: "atr-6",
      locIndex: "a006",
      locationKey: "atr:a006",
      lat: 39.987807,
      lng: -104.837376,
    };
    const hop = (a, b) => ({ a, b, dist: haversineMeters(a, b) });
    const kept = addTmcPairsAcrossAtr(
      [hop(loc007, loc012), hop(loc012, a006), hop(loc011, loc012)],
      [loc007, loc012, loc011, a006],
    );
    const keys = kept.map((e) => [e.a.id, e.b.id].sort().join("|"));
    expect(keys).toContain("007|atr-6");
    expect(keys).toContain("012|atr-6");
    expect(keys).toContain("007|012");
    expect(keys).not.toContain("011|atr-6");
    const drawn = corridorPairsForGridView(kept).map((e) => [e.a.id, e.b.id].sort().join("|"));
    expect(drawn).toContain("007|012");
    expect(drawn).not.toContain("007|atr-6");
    expect(drawn).not.toContain("012|atr-6");
  });

  it("does not tie a side-street ATR to the TMCs on either side of its junction", () => {
    const loc010 = { id: "010", locIndex: "010", lat: 39.98673, lng: -104.86553 };
    const loc011 = { id: "011", locIndex: "011", lat: 39.98724, lng: -104.84485 };
    const loc012 = { id: "012", locIndex: "012", lat: 39.98695, lng: -104.83738 };
    const a005 = {
      id: "atr-5",
      locIndex: "a005",
      locationKey: "atr:a005",
      lat: 39.98686,
      lng: -104.84496,
    };
    const hop = (a, b) => ({ a, b, dist: haversineMeters(a, b) });
    const kept = addTmcPairsAcrossAtr(
      [hop(loc010, loc011), hop(loc011, loc012), hop(loc011, a005)],
      [loc010, loc011, loc012, a005],
    );
    const keys = kept.map((e) => [e.a.id, e.b.id].sort().join("|"));
    expect(keys).toContain("011|atr-5");
    expect(keys).not.toContain("010|atr-5");
    expect(keys).not.toContain("012|atr-5");
  });

  it("does not chord a T-junction TMC to an ATR on the other street", () => {
    const loc010 = { id: "010", locIndex: "010", lat: 34.070, lng: -118.030 };
    const loc011 = { id: "011", locIndex: "011", lat: 34.070, lng: -118.020 };
    const atr = {
      id: "atr-5",
      locIndex: "a005",
      locationKey: "atr:a005",
      lat: 34.069,
      lng: -118.020,
    };
    const keys = findCorridorNeighborPairs([loc010, loc011, atr]).map((e) => e.key).sort();
    expect(keys).toEqual(["010|011", "011|atr-5"]);
  });

  it("does not join two ATRs that each sit on their own TMC", () => {
    const loc010 = { id: "010", locIndex: "010", lat: 34.070, lng: -118.030 };
    const loc011 = { id: "011", locIndex: "011", lat: 34.070, lng: -118.020 };
    const a004 = {
      id: "atr-4",
      locIndex: "a004",
      locationKey: "atr:a004",
      lat: 34.071,
      lng: -118.030,
    };
    const a005 = {
      id: "atr-5",
      locIndex: "a005",
      locationKey: "atr:a005",
      lat: 34.069,
      lng: -118.020,
    };
    const keys = findCorridorNeighborPairs([loc010, loc011, a004, a005]).map((e) => e.key).sort();
    expect(keys).toEqual(["010|011", "010|atr-4", "011|atr-5"]);
    expect(keys).not.toContain("atr-4|atr-5");
  });

  it("links same-street neighbors when skipped loc numbers sit on a parallel street", () => {
    // Survey snakes 004–005–006 east along the north row, then 007–008–012
    // are not sequential on the south — 007 is east, 008 is west (Columbia-style).
    const nW = { id: "006", locIndex: "006", lat: 40.002, lng: -74.006 };
    const nM = { id: "005", locIndex: "005", lat: 40.002, lng: -74.003 };
    const nE = { id: "004", locIndex: "004", lat: 40.002, lng: -74.000 };
    const sW = { id: "008", locIndex: "008", lat: 40.000, lng: -74.006 };
    const sM = { id: "012", locIndex: "012", lat: 40.000, lng: -74.003 };
    const sE = { id: "007", locIndex: "007", lat: 40.000, lng: -74.000 };
    const keys = findCorridorNeighborPairs([nW, nM, nE, sW, sM, sE])
      .map((e) => e.key)
      .sort();
    expect(keys).toContain("006|008");
    expect(keys).toContain("005|012");
    expect(keys).toContain("004|007");
    expect(keys).toContain("005|006");
    expect(keys).toContain("004|005");
    expect(keys).not.toContain("006|007");
    expect(keys).not.toContain("004|008");
  });

  it("links a jogged N–S street when the map road is still the same corridor", () => {
    const north = { id: "U022", lat: 40.004, lng: -74.000 };
    const south = { id: "A009", lat: 40.000, lng: -73.9985 };
    expect(haversineMeters(north, south)).toBeLessThan(MAX_NEIGHBOR_DISTANCE_M);
    expect(corridorAxisAligned(north, south)).toBe(true);
    const keys = findCorridorNeighborPairs([north, south]).map((e) => e.key);
    expect(keys).toEqual(["A009|U022"]);
  });

  it("links all four sides of an axis-aligned city block (003–002 / 010–009)", () => {
    const nw = { id: "003", locIndex: "003", lat: 40.002, lng: -74.003 };
    const ne = { id: "002", locIndex: "002", lat: 40.002, lng: -74.000 };
    const sw = { id: "010", locIndex: "010", lat: 40.000, lng: -74.003 };
    const se = { id: "009", locIndex: "009", lat: 40.000, lng: -74.000 };
    const keys = findCorridorNeighborPairs([nw, ne, sw, se]).map((e) => e.key).sort();
    expect(keys).toEqual(["002|003", "002|009", "003|010", "009|010"]);
  });

  it("guards huge pin sets by skipping via filtering above CORRIDOR_FULL_VIA_MAX_PINS", () => {
    expect(CORRIDOR_FULL_VIA_MAX_PINS).toBe(500);
    const n = CORRIDOR_FULL_VIA_MAX_PINS + 1;
    const pins = Array.from({ length: n }, (_, i) => ({
      id: String(i),
      lat: 40 + (i % 50) * 0.00005,
      lng: -74 - Math.floor(i / 50) * 0.00005,
    }));
    const pairs = findCorridorNeighborPairs(pins);
    expect(Array.isArray(pairs)).toBe(true);
    expect(pairs.length).toBeGreaterThan(0);
  });

  it("prefers consecutive loc neighbors over a closer non-consecutive pin", () => {
    const a = { id: "a", locIndex: "001", lat: 40.0, lng: -74.000 };
    const b = { id: "b", locIndex: "002", lat: 40.0, lng: -74.002 };
    const c = { id: "c", locIndex: "003", lat: 40.0, lng: -74.004 };
    const d = { id: "d", locIndex: "099", lat: 40.0, lng: -74.003 };
    expect(haversineMeters(b, d)).toBeLessThan(haversineMeters(b, c));
    const keys = findCorridorNeighborPairs([a, b, c, d]).map((e) => e.key).sort();
    expect(keys).toContain("b|c");
    expect(keys).not.toContain("b|d");
    expect(keys).toEqual(["a|b", "b|c"]);
  });

  it("links 005–012 on Park St when offset pins sit on a parallel E–W street", () => {
    const locByIndex = buildLocationStreetLookup([
      { loc_index: "005", loc_street_ns: "Park St", loc_street_ew: "Pendleton St" },
      { loc_index: "008", loc_street_ns: "Lincoln St", loc_street_ew: "College St" },
      { loc_index: "007", loc_street_ns: "Assembly St", loc_street_ew: "College St" },
      { loc_index: "012", loc_street_ns: "Park St", loc_street_ew: "Greene St" },
    ]);
    const p5 = { id: "p5", locIndex: "005", lat: 34.01, lng: -81.03 };
    const p8 = { id: "p8", locIndex: "008", lat: 34.005, lng: -81.038 };
    const p7 = { id: "p7", locIndex: "007", lat: 34.005, lng: -81.027 };
    const p12 = { id: "p12", locIndex: "012", lat: 34.0, lng: -81.03 };
    expect(corridorAxisAligned(p8, p12)).toBe(false);
    const pairs = findCorridorNeighborPairs([p5, p8, p7, p12], { locByIndex });
    const edge = pairs.find((e) => e.key === "p12|p5");
    expect(edge).toBeTruthy();
    expect(edge.approachA).toBe("south");
    expect(edge.approachB).toBe("north");
    expect(pairs.map((e) => e.key)).toContain("p7|p8");
    expect(pairs.map((e) => e.key)).not.toContain("p12|p8");
  });

  it("links facing legs on the same NS street when loc indexes are not consecutive", () => {
    const locByIndex = buildLocationStreetLookup([
      { loc_index: "005", loc_street_ns: "Croom St", loc_street_ew: "Honolulu St" },
      { loc_index: "008", loc_street_ns: "Lincoln Ave", loc_street_ew: "Lowell St" },
      { loc_index: "012", loc_street_ns: "Croom St", loc_street_ew: "Guthrie St" },
    ]);
    const loc005 = { id: "p5", locIndex: "005", lat: 40.002, lng: -74.003 };
    const loc008 = { id: "p8", locIndex: "008", lat: 39.997, lng: -74.006 };
    const loc012 = { id: "p12", locIndex: "012", lat: 40.000, lng: -74.003 };
    expect(corridorAxisAligned(loc008, loc012)).toBe(false);
    const pairs = findCorridorNeighborPairs([loc005, loc008, loc012], { locByIndex });
    const edge = pairs.find((e) => e.key === "p12|p5");
    expect(edge).toBeTruthy();
    expect(edge.approachA).toBe("south");
    expect(edge.approachB).toBe("north");
    expect(pairs.map((e) => e.key)).not.toContain("p12|p8");
  });

  it("links jogged N–S corridors when facing legs share Park St (012 south ↔ 020 north)", () => {
    const locByIndex = buildLocationStreetLookup([
      { loc_index: "012", loc_street_ns: "Park St", loc_street_ew: "Greene St" },
      { loc_index: "020", loc_street_ns: "Park St", loc_street_ew: "US 76/Blossom St" },
    ]);
    const loc012 = { id: "p12", locIndex: "012", lat: 34.010, lng: -81.030 };
    const loc020 = { id: "p20", locIndex: "020", lat: 34.000, lng: -81.026 };
    expect(corridorAxisAligned(loc012, loc020)).toBe(false);
    const pairs = findCorridorNeighborPairs([loc012, loc020], { locByIndex });
    expect(pairs.map((e) => e.key)).toEqual(["p12|p20"]);
    expect(pairs[0].approachA).toBe("south");
    expect(pairs[0].approachB).toBe("north");
  });

  describe("street-facing corridor pairs carry comparison badges", () => {
    const locByIndex = buildLocationStreetLookup([
      { loc_index: "012", loc_street_ns: "Park St", loc_street_ew: "Greene St" },
      { loc_index: "020", loc_street_ns: "Park St", loc_street_ew: "US 76/Blossom St" },
    ]);
    const loc012 = { id: "p12", locIndex: "012", lat: 34.010, lng: -81.030 };
    const loc020 = { id: "p20", locIndex: "020", lat: 34.000, lng: -81.026 };
    const pins = [loc012, loc020];
    const cell = { ST: "100", NT: "90", SL: "10", NL: "12" };
    const cells = { p12: cell, p20: cell };

    it("classifies the pair by its named approach, not raw bearing", () => {
      const { horizontal, vertical } = findCardinalNeighborPairs(pins, { locByIndex });
      expect(horizontal).toEqual([]);
      expect(vertical).toHaveLength(1);
      expect(vertical[0].north.id).toBe("p12");
      expect(vertical[0].south.id).toBe("p20");
    });

    it("reads the axis off the leg the corridor leaves, so bound labels match", () => {
      const top = { id: "007", lat: 34.08, lng: -118.02 };
      const bottom = { id: "011", lat: 34.07, lng: -118.02 };
      const southbound = findCardinalNeighborPairs([top, bottom], {
        pairs: [{ a: top, b: bottom, key: "007|011", approachA: "south", approachB: "north" }],
      });
      expect(southbound.horizontal).toEqual([]);
      expect(southbound.vertical[0].north.id).toBe("007");
      expect(southbound.vertical[0].south.id).toBe("011");

      // A dash that leaves the east leg compares ET/WT, so it is a WB/EB pair
      // even though the two pins are stacked on the map.
      const eastbound = findCardinalNeighborPairs([top, bottom], {
        pairs: [{ a: top, b: bottom, key: "007|011", approachA: "east", approachB: "west" }],
      });
      expect(eastbound.vertical).toEqual([]);
      expect(eastbound.horizontal[0].west.id).toBe("007");
      expect(eastbound.horizontal[0].east.id).toBe("011");
    });

    it("emits NB/SB badges for a dash-linked pair when locByIndex is supplied", () => {
      // Without the lookup the grid draws no dash line either, so no badge is correct.
      expect(computeMapComparisonBadges(pins, cells, {}, {})).toEqual([]);
      const badges = computeMapComparisonBadges(pins, cells, {}, {}, { locByIndex });
      expect(badges.length).toBeGreaterThan(0);
      expect(badges.every((b) => b.direction === "v")).toBe(true);
      expect([...new Set(badges.map((b) => b.boundLabel))].sort()).toEqual(["NB", "SB"]);
      expect(comparisonBadgesForPin(badges, "p12").length).toBeGreaterThan(0);
      expect(badgesForPinPair(badges, "p12", "p20").length).toBeGreaterThan(0);
    });

    it("exposes the pair on the leg side the dash line uses", () => {
      const bySide = buildCorridorNeighborsByPinSide(pins, { locByIndex });
      expect(bySide.p12.south).toBe("p20");
      expect(bySide.p20.north).toBe("p12");
      const badges = computeMapComparisonBadges(pins, cells, {}, {}, { locByIndex });
      expect(badgesForPinLegSide(badges, "p12", "south", "p20").length).toBeGreaterThan(0);
    });
  });

  it("does not street-skip an intermediate pin when facing street names differ (029–028–023)", () => {
    const locByIndex = buildLocationStreetLookup([
      { loc_index: "029", loc_street_ns: "W 6th St", loc_street_ew: "Hill Top Rd" },
      { loc_index: "028", loc_street_ns: "Banda St", loc_street_ew: "Mabini St" },
      { loc_index: "023", loc_street_ns: "P. Garcia St", loc_street_ew: "Hill Top Rd" },
    ]);
    const p29 = { id: "p29", locIndex: "029", lat: 14.0, lng: 120.0 };
    const p28 = { id: "p28", locIndex: "028", lat: 14.0, lng: 120.003 };
    const p23 = { id: "p23", locIndex: "023", lat: 14.0, lng: 120.006 };
    const keys = findCorridorNeighborPairs([p29, p28, p23], { locByIndex })
      .map((e) => e.key)
      .sort();
    // 023 and 029 share Hill Top Rd, but 028 sits on the line between them.
    expect(keys).not.toContain("p23|p29");
  });

  it("uses explicit corridor pairs for map percentages when auto pairing would skip them", () => {
    const loc001 = { id: "p1", locIndex: "001", lat: 29.96, lng: -95.290 };
    const loc003 = { id: "p3", locIndex: "003", lat: 29.96, lng: -95.275 };
    expect(findCorridorNeighborPairs([loc001, loc003])).toEqual([]);
    const cells = {
      p1: { ET: "100", WT: "10", EL: "0", WL: "0" },
      p3: { ET: "10", WT: "80", EL: "0", WL: "0" },
    };
    const badges = computeMapComparisonBadges(
      [loc001, loc003],
      cells,
      {},
      {},
      {
        pairs: [{
          a: loc001,
          b: loc003,
          key: "p1|p3",
          approachA: "east",
          approachB: "west",
        }],
      },
    );
    expect(badges.length).toBeGreaterThan(0);
    expect(badgesForPinPair(badges, "p1", "p3").length).toBeGreaterThan(0);
    expect(badges.every((b) => b.direction === "h")).toBe(true);
    const grouped = groupPinComparisonsByPartner(badges, "p1", (id) => id);
    expect(grouped.map((g) => g.partnerId)).toEqual(["p3"]);
  });

  it("uses Iterate directed labels for turn connections (south↔west)", () => {
    const loc001 = { id: "p1", locIndex: "001", lat: 29.965, lng: -95.280 };
    const loc003 = { id: "p3", locIndex: "003", lat: 29.960, lng: -95.275 };
    const cells = {
      // WB → NB: IN ST@south=50, OUT WL@west=49 → Iterate DIF +1
      p1: { SL: "20", ST: "50", NT: "0", NL: "0", WL: "0", WT: "0", EL: "0", ET: "0" },
      p3: { WL: "49", WT: "18", SL: "0", ST: "0", NT: "0", NL: "0", EL: "0", ET: "0" },
    };
    const badges = computeMapComparisonBadges(
      [loc001, loc003],
      cells,
      {},
      {},
      {
        pairs: [{
          a: loc001,
          b: loc003,
          key: "p1|p3",
          approachA: "south",
          approachB: "west",
        }],
      },
    );
    expect(badges.every((b) => b.direction === "turn")).toBe(true);
    expect([...new Set(badges.map((b) => b.boundLabel))].sort()).toEqual([
      "SB → EB",
      "WB → NB",
    ]);
    expect(badges.every((b) => b.axisLabel === "S↔W")).toBe(true);
    const wbNb = badges.find((b) => b.boundLabel === "WB → NB");
    expect(wbNb.cmp.diff).toBe(1);
    expect(wbNb.cmp.text).toContain("| +1 |");
    const grouped = groupPinComparisonsByPartner(badges, "p1", () => "003");
    expect(grouped[0].axisLabel).toBe("S↔W");
    expect(badgesForPinLegSide(badges, "p1", "south", "p3").length).toBe(2);
  });
});
