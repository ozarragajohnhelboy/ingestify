import { describe, expect, it, beforeEach, vi } from "vitest";
import {
  clearStreetGeocodeCache,
  streetCacheKey,
  streetNameFromGoogleResults,
  streetNameFromNominatimPayload,
  offsetLatLngMeters,
  legStreetSamplePoint,
  corridorStreetSamplePoint,
  reverseGeocodeStreetBatch,
  CARDINAL_BEARING_DEG,
  isGoogleGeocoderAvailable,
  notifyGoogleGeocoderReady,
} from "../../../src/lib/reverseGeocodeStreet.js";

describe("reverseGeocodeStreet", () => {
  beforeEach(() => {
    clearStreetGeocodeCache();
  });

  it("builds a stable rounded cache key", () => {
    expect(streetCacheKey(40.7128123, -74.0060123)).toBe("40.7128,-74.0060");
    expect(streetCacheKey(40.7128499, -74.0060499)).toBe("40.7128,-74.0060");
    expect(streetCacheKey(NaN, 1)).toBe("");
  });

  it("reads road from Nominatim address payload", () => {
    expect(
      streetNameFromNominatimPayload({
        address: { road: "Main Street", city: "Austin" },
      }),
    ).toBe("Main Street");
    expect(
      streetNameFromNominatimPayload({
        address: { pedestrian: "River Walk" },
      }),
    ).toBe("River Walk");
    expect(streetNameFromNominatimPayload({})).toBe("");
  });

  it("reads route from Google Geocoder results", () => {
    expect(
      streetNameFromGoogleResults([
        {
          address_components: [
            { long_name: "123", types: ["street_number"] },
            { long_name: "Congress Avenue", short_name: "Congress Ave", types: ["route"] },
            { long_name: "Austin", types: ["locality"] },
          ],
        },
      ]),
    ).toBe("Congress Avenue");
  });

  it("falls back to formatted_address head when no route component", () => {
    expect(
      streetNameFromGoogleResults([
        { formatted_address: "Ranch Road 620, Austin, TX, USA" },
      ]),
    ).toBe("Ranch Road 620");
  });

  it("offsets lat/lng along a cardinal bearing", () => {
    const origin = { lat: 30.0, lng: -97.0 };
    const north = offsetLatLngMeters(origin.lat, origin.lng, CARDINAL_BEARING_DEG.north, 100);
    const east = offsetLatLngMeters(origin.lat, origin.lng, CARDINAL_BEARING_DEG.east, 100);
    expect(north.lat).toBeGreaterThan(origin.lat);
    expect(Math.abs(north.lng - origin.lng)).toBeLessThan(0.0002);
    expect(east.lng).toBeGreaterThan(origin.lng);
    expect(Math.abs(east.lat - origin.lat)).toBeLessThan(0.0002);
    expect(offsetLatLngMeters(NaN, 0, 0, 10)).toBeNull();
  });

  it("builds a leg street sample point for each approach", () => {
    const pin = { id: "1", lat: 30.2672, lng: -97.7431 };
    const n = legStreetSamplePoint(pin, "north", 45);
    const s = legStreetSamplePoint(pin, "south", 45);
    expect(n.lat).toBeGreaterThan(pin.lat);
    expect(s.lat).toBeLessThan(pin.lat);
    expect(legStreetSamplePoint(pin, "diagonal")).toBeNull();
    expect(legStreetSamplePoint(null, "north")).toBeNull();
  });

  it("tilts leg street samples by schematic heading", () => {
    const pin = { id: "1", lat: 30.0, lng: -97.0 };
    const north = legStreetSamplePoint(pin, "north", 100, 0);
    const tilted = legStreetSamplePoint(pin, "north", 100, 30);
    expect(tilted.lat).not.toBe(north.lat);
    expect(tilted.lng).not.toBe(north.lng);
  });

  it("samples along a corridor segment away from the intersection midpoint", () => {
    const a = { lat: 40.0, lng: -74.0 };
    const b = { lat: 40.0, lng: -74.01 };
    const sample = corridorStreetSamplePoint(a, b);
    expect(sample.lat).toBeCloseTo(40.0, 5);
    expect(sample.lng).toBeGreaterThan(-74.01);
    expect(sample.lng).toBeLessThan(-74.0);
    expect(corridorStreetSamplePoint(null, b)).toBeNull();
  });

  it("resolves street names in batch with bounded concurrency", async () => {
    const prevWindow = globalThis.window;
    vi.stubGlobal("window", {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      google: {
        maps: {
          Geocoder: class {
            geocode(_req, cb) {
              cb(
                [{
                  address_components: [
                    { long_name: "Batch Street", types: ["route"] },
                  ],
                }],
                "OK",
              );
            }
          },
        },
      },
    });

    try {
      const out = await reverseGeocodeStreetBatch([
        { key: "a", lat: 30.1, lng: -97.1 },
        { key: "b", lat: 30.2, lng: -97.2 },
      ], { concurrency: 2, googleOnly: true });
      expect(out).toEqual({ a: "Batch Street", b: "Batch Street" });
    } finally {
      if (prevWindow === undefined) vi.unstubAllGlobals();
      else globalThis.window = prevWindow;
    }
  });

  it("reports Google geocoder availability from window.google", () => {
    const win = {};
    vi.stubGlobal("window", win);
    try {
      expect(isGoogleGeocoderAvailable()).toBe(false);
      win.google = { maps: { Geocoder: class {} } };
      notifyGoogleGeocoderReady();
      expect(isGoogleGeocoderAvailable()).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
