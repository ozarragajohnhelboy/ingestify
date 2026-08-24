/**
 * Reverse-geocode a lat/lng to a street (route) name for corridor labels.
 * Prefers Google Maps Geocoder when loaded; falls back to OSM Nominatim
 * (same approach as the NDS platform prototype).
 */

/** @type {Map<string, string>} */
const streetCache = new Map();

/** @type {Map<string, Promise<string>>} */
const inflight = new Map();

/** Nominatim: max ~1 request/sec. */
let nominatimChain = Promise.resolve();
let nominatimNextAt = 0;

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/reverse";
const NOMINATIM_UA = "bt-upload-app/all-flow-grid (ndsdata.com)";

/** Round coords so nearby lookups share a cache slot (~11 m). */
export function streetCacheKey(lat, lng) {
  const la = Number(lat);
  const lo = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(lo)) return "";
  return `${la.toFixed(4)},${lo.toFixed(4)}`;
}

/** Pull a road name from a Nominatim reverse-geocode JSON body. */
export function streetNameFromNominatimPayload(data) {
  const addr = data?.address || {};
  const road = String(
    addr.road
      || addr.pedestrian
      || addr.footway
      || addr.path
      || addr.cycleway
      || addr.residential
      || "",
  ).trim();
  return road;
}

/** Pull a route name from a Google Maps GeocoderResult list. */
export function streetNameFromGoogleResults(results) {
  const list = Array.isArray(results) ? results : [];
  for (const result of list) {
    const comps = Array.isArray(result?.address_components) ? result.address_components : [];
    const route = comps.find((c) => Array.isArray(c?.types) && c.types.includes("route"));
    const name = String(route?.long_name || route?.short_name || "").trim();
    if (name) return name;
  }
  // Fallback: first line of formatted address before the comma.
  for (const result of list) {
    const formatted = String(result?.formatted_address || "").trim();
    if (!formatted) continue;
    const head = formatted.split(",")[0].trim();
    if (head && !/^\d+$/.test(head)) return head;
  }
  return "";
}

function delay(ms) {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

async function reverseViaNominatim(lat, lng) {
  const run = async () => {
    const wait = Math.max(0, nominatimNextAt - Date.now());
    if (wait) await delay(wait);
    nominatimNextAt = Date.now() + 1100;
    const url = `${NOMINATIM_URL}?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&format=json&zoom=17&addressdetails=1`;
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "Accept-Language": "en",
        // Browsers may strip User-Agent; harmless if ignored.
        "User-Agent": NOMINATIM_UA,
      },
    });
    if (!res.ok) return "";
    const data = await res.json();
    return streetNameFromNominatimPayload(data);
  };
  const next = nominatimChain.then(run, run);
  nominatimChain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

function reverseViaGoogle(lat, lng) {
  const Geocoder = typeof window !== "undefined" ? window.google?.maps?.Geocoder : null;
  if (!Geocoder) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const geocoder = new Geocoder();
      geocoder.geocode({ location: { lat, lng } }, (results, status) => {
        if (status !== "OK" && status !== "ZERO_RESULTS") {
          resolve(null);
          return;
        }
        resolve(streetNameFromGoogleResults(results) || "");
      });
    } catch {
      resolve(null);
    }
  });
}

/**
 * Resolve a display street name for a geographic point.
 * Returns "" when unknown. Results are cached by rounded lat/lng.
 */
export async function reverseGeocodeStreetName(lat, lng) {
  const la = Number(lat);
  const lo = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(lo)) return "";

  const key = streetCacheKey(la, lo);
  if (!key) return "";
  if (streetCache.has(key)) return streetCache.get(key) || "";

  if (inflight.has(key)) return inflight.get(key);

  const job = (async () => {
    let name = "";
    const googleName = await reverseViaGoogle(la, lo);
    if (googleName != null) {
      name = googleName;
    } else {
      try {
        name = await reverseViaNominatim(la, lo);
      } catch {
        name = "";
      }
    }
    streetCache.set(key, name);
    return name;
  })();

  inflight.set(key, job);
  try {
    return await job;
  } finally {
    inflight.delete(key);
  }
}

/** Test helper — clear in-memory cache. */
export function clearStreetGeocodeCache() {
  streetCache.clear();
  inflight.clear();
}
