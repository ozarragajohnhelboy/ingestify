import { describe, expect, it } from "vitest";
import {
  atrPinsFromPlacemarks,
  extractLocCodeFromPlacemarkLabel,
  tmcPinsFromPlacemarks,
  matchKmzPlacemarksToLocations,
  mergeKmzOverridesIntoCoords,
  parseKmlPlacemarkPoints,
  summarizeKmzMatch,
} from "@/lib/kmzPinCoords.js";

describe("extractLocCodeFromPlacemarkLabel", () => {
  it("reads bare and Loc-prefixed codes", () => {
    expect(extractLocCodeFromPlacemarkLabel("001")).toBe("001");
    expect(extractLocCodeFromPlacemarkLabel("2")).toBe("002");
    expect(extractLocCodeFromPlacemarkLabel("Loc 003")).toBe("003");
    expect(extractLocCodeFromPlacemarkLabel("Location #4")).toBe("004");
  });

  it("extracts code when full KMZ name differs from Locations List", () => {
    expect(extractLocCodeFromPlacemarkLabel("Site_A_001_North")).toBe("001");
    expect(extractLocCodeFromPlacemarkLabel("Intersection 002")).toBe("002");
    expect(extractLocCodeFromPlacemarkLabel("26-450017 HT-002")).toBe("002");
    expect(extractLocCodeFromPlacemarkLabel("26-450017-001")).toBe("001");
  });

  it("ignores names without a loc code", () => {
    expect(extractLocCodeFromPlacemarkLabel("Main St & 1st Ave")).toBe("");
    expect(extractLocCodeFromPlacemarkLabel("")).toBe("");
  });
});

describe("parseKmlPlacemarkPoints", () => {
  it("parses Point placemarks and skips polygons", () => {
    const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <Placemark>
      <name>Site_A_001_North</name>
      <Point><coordinates>-95.123,29.456,0</coordinates></Point>
    </Placemark>
    <Placemark>
      <name>Area only</name>
      <Polygon><outerBoundaryIs><LinearRing>
        <coordinates>-95,29,0 -95.1,29,0 -95.1,29.1,0 -95,29,0</coordinates>
      </LinearRing></outerBoundaryIs></Polygon>
    </Placemark>
    <Placemark>
      <name>26-450017 HT-002</name>
      <description>ignore</description>
      <Point><coordinates>-95.200,29.500</coordinates></Point>
    </Placemark>
  </Document>
</kml>`;
    const pins = parseKmlPlacemarkPoints(kml);
    expect(pins).toHaveLength(2);
    expect(pins[0]).toMatchObject({
      name: "Site_A_001_North",
      code: "001",
      lat: 29.456,
      lng: -95.123,
    });
    expect(pins[1]).toMatchObject({
      code: "002",
      lat: 29.5,
      lng: -95.2,
    });
  });
});

describe("matchKmzPlacemarksToLocations", () => {
  const locations = [
    { loc_id: "uuid-1", loc_index: "001" },
    { loc_id: "uuid-2", loc_index: "002" },
  ];

  it("matches by loc code only", () => {
    const match = matchKmzPlacemarksToLocations(
      [
        { name: "Weird name 001", lat: 1, lng: 2, code: "001" },
        { name: "Other", lat: 3, lng: 4, code: "002" },
        { name: "Extra 099", lat: 5, lng: 6, code: "099" },
      ],
      locations,
    );
    expect(Object.keys(match.byCode).sort()).toEqual(["001", "002"]);
    expect(match.matched).toHaveLength(2);
    expect(match.unmatchedPlacemarks).toHaveLength(1);
    expect(match.unmatchedLocations).toEqual([]);
  });

  it("reports locations still missing a KMZ match", () => {
    const match = matchKmzPlacemarksToLocations(
      [{ name: "Only 001", lat: 1, lng: 2, code: "001" }],
      locations,
    );
    expect(match.unmatchedLocations).toEqual(["002"]);
  });
});

describe("mergeKmzOverridesIntoCoords", () => {
  it("overrides geocoded coords by location key and code", () => {
    const locations = [
      { loc_id: "uuid-1", loc_index: "001" },
      { loc_id: "uuid-2", loc_index: "002" },
    ];
    const geocoded = {
      "uuid-1": { lat: 0, lng: 0 },
      "001": { lat: 0, lng: 0 },
      "uuid-2": { lat: 0, lng: 0 },
      "002": { lat: 0, lng: 0 },
    };
    const merged = mergeKmzOverridesIntoCoords(geocoded, locations, {
      "001": { lat: 29.1, lng: -95.1 },
    });
    expect(merged["uuid-1"]).toEqual({ lat: 29.1, lng: -95.1 });
    expect(merged["001"]).toEqual({ lat: 29.1, lng: -95.1 });
    expect(merged["uuid-2"]).toEqual({ lat: 0, lng: 0 });
  });
});

describe("atrPinsFromPlacemarks", () => {
  it("overlays ATR as a001 without using TMC 001", () => {
    const pins = atrPinsFromPlacemarks([
      { name: "001", lat: 29.9697, lng: -95.2832, code: "001" },
      { name: "Main St", lat: 29.97, lng: -95.28 },
    ]);
    expect(pins.map((p) => p.code)).toEqual(["a001", "a002"]);
    expect(pins[0].locationKey).toBe("atr:a001");
    expect(pins[0].lat).toBe(29.9697);
    expect(pins.some((p) => p.code === "001")).toBe(false);
  });
});

describe("tmcPinsFromPlacemarks", () => {
  it("plots TMC 001 from the KMZ and skips ATR a001", () => {
    const pins = tmcPinsFromPlacemarks([
      { name: "TMC-001", lat: 29.96, lng: -95.28, code: "001" },
      { name: "a001", lat: 29.97, lng: -95.29, code: "a001" },
      { name: "Main St", lat: 29.98, lng: -95.27 },
    ]);
    expect(pins.map((pin) => pin.code)).toEqual(["001"]);
    expect(pins[0].locationKey).toBe("001");
  });
});

describe("summarizeKmzMatch", () => {
  it("mentions session-only apply count", () => {
    const text = summarizeKmzMatch(
      { matched: [{ code: "001" }, { code: "002" }], unmatchedLocations: [] },
      "pins.kmz",
    );
    expect(text).toContain("applied 2 exact pin(s)");
    expect(text).toContain("session only");
  });
});
