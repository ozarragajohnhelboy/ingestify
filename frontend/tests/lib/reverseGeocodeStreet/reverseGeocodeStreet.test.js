import { describe, expect, it, beforeEach } from "vitest";
import {
  clearStreetGeocodeCache,
  streetCacheKey,
  streetNameFromGoogleResults,
  streetNameFromNominatimPayload,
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
});
