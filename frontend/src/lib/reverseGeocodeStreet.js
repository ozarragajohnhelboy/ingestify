/**
 * Reverse-geocode a lat/lng to a street (route) name for corridor labels.
 * Prefers Google Maps Geocoder when loaded; falls back to OSM Nominatim
 * (same approach as the NDS platform prototype).
 */

import { bearingDeg, haversineMeters } from "./flowCompareCore.js";

/** @type {Map<string, string>} */
const streetCache = new Map();

/** @type {Map<string, Promise<string>>} */
const inflight = new Map();

/** Nominatim: max ~1 request/sec. */
let nominatimChain = Promise.resolve();
let nominatimNextAt = 0;

/** Resolvers waiting for Google Maps Geocoder to become available. */
let googleReadyWaiters = [];

export function isGoogleGeocoderAvailable() {
  return Boolean(typeof window !== "undefined" && window.google?.maps?.Geocoder);
}

/** Call when the Google Maps JS API finishes loading. */
export function notifyGoogleGeocoderReady() {
  if (!isGoogleGeocoderAvailable()) return;
  const waiters = googleReadyWaiters;
  googleReadyWaiters = [];
  for (const resolve of waiters) resolve(true);
}

function waitForGoogleGeocoder(timeoutMs = 8000) {
  if (isGoogleGeocoderAvailable()) return Promise.resolve(true);
  const ms = Math.max(0, Number(timeoutMs) || 0);
  if (!ms) return Promise.resolve(false);
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      googleReadyWaiters = googleReadyWaiters.filter((fn) => fn !== done);
      resolve(ok);
    };
    const timer = window.setTimeout(() => done(false), ms);
    googleReadyWaiters.push(done);
  });
}

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/reverse";
const NOMINATIM_UA = "bt-upload-app/all-flow-grid (ndsdata.com)";

/** Round coords so nearby lookups share a cache slot (~11 m). */
export function streetCacheKey(lat, lng) {
  const la = Number(lat);
  const lo = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(lo)) return "";
  return `${la.toFixed(4)},${lo.toFixed(4)}`;
}

/** Compass bearing for a schematic approach (0 = north, 90 = east). */
export const CARDINAL_BEARING_DEG = {
  north: 0,
  east: 90,
  south: 180,
  west: 270,
};

/**
 * Move `meters` along `bearingDeg` (0=N, 90=E) from a WGS84 point.
 * Used to sample a street name away from the intersection center.
 */
export function offsetLatLngMeters(lat, lng, bearingDeg, meters) {
  const la = Number(lat);
  const lo = Number(lng);
  const m = Number(meters);
  if (!Number.isFinite(la) || !Number.isFinite(lo) || !Number.isFinite(m)) {
    return null;
  }
  const R = 6371000;
  const δ = m / R;
  const θ = ((Number(bearingDeg) || 0) * Math.PI) / 180;
  const φ1 = (la * Math.PI) / 180;
  const λ1 = (lo * Math.PI) / 180;
  const sinφ1 = Math.sin(φ1);
  const cosφ1 = Math.cos(φ1);
  const sinδ = Math.sin(δ);
  const cosδ = Math.cos(δ);
  const φ2 = Math.asin(sinφ1 * cosδ + cosφ1 * sinδ * Math.cos(θ));
  const λ2 = λ1 + Math.atan2(
    Math.sin(θ) * sinδ * cosφ1,
    cosδ - sinφ1 * Math.sin(φ2),
  );
  return {
    lat: (φ2 * 180) / Math.PI,
    lng: (((λ2 * 180) / Math.PI + 540) % 360) - 180,
  };
}

/**
 * Geographic sample point along a pin's approach, for reverse-geocoding a
 * leg street name when there is no corridor midpoint.
 * @param {number} [schematicHeadingDeg] Per-pin road tilt (same units as grid heading).
 */
export function legStreetSamplePoint(pin, side, meters = 45, schematicHeadingDeg = 0) {
  const base = CARDINAL_BEARING_DEG[side];
  if (base == null || !pin) return null;
  const tilt = Number(schematicHeadingDeg) || 0;
  const bearing = ((base + tilt) % 360 + 360) % 360;
  return offsetLatLngMeters(pin.lat, pin.lng, bearing, meters);
}

/**
 * Sample along a corridor segment away from the intersection center.
 * Uses bearing from A toward B (~30% of span, 50–150 m).
 */
export function corridorStreetSamplePoint(a, b) {
  const latA = Number(a?.lat);
  const lngA = Number(a?.lng);
  const latB = Number(b?.lat);
  const lngB = Number(b?.lng);
  if (![latA, lngA, latB, lngB].every(Number.isFinite)) return null;
  const br = bearingDeg({ lat: latA, lng: lngA }, { lat: latB, lng: lngB });
  const distM = haversineMeters({ lat: latA, lng: lngA }, { lat: latB, lng: lngB });
  const sampleM = Math.min(Math.max(distM * 0.3, 50), 150);
  return offsetLatLngMeters(latA, lngA, br, sampleM);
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

const GEOCODE_RETRY_DELAYS_MS = [600, 1200, 2400, 4800];

function geocodeOnce(Geocoder, lat, lng) {
  return new Promise((resolve) => {
    try {
      const geocoder = new Geocoder();
      geocoder.geocode({ location: { lat, lng } }, (results, status) => {
        if (status === "OK" || status === "ZERO_RESULTS") {
          resolve({ name: streetNameFromGoogleResults(results) || "" });
          return;
        }
        resolve({ status });
      });
    } catch {
      resolve({ status: "ERROR" });
    }
  });
}

async function reverseViaGoogle(lat, lng) {
  const Geocoder = typeof window !== "undefined" ? window.google?.maps?.Geocoder : null;
  if (!Geocoder) return null;
  // Grid, map, and leg labels geocode at the same time on open. A throttled
  // reply used to leave that leg unnamed, so its facing connection was missed.
  for (let attempt = 0; ; attempt += 1) {
    const reply = await geocodeOnce(Geocoder, lat, lng);
    if (reply.name != null) return reply.name;
    if (reply.status !== "OVER_QUERY_LIMIT" || attempt >= GEOCODE_RETRY_DELAYS_MS.length) return null;
    await delay(GEOCODE_RETRY_DELAYS_MS[attempt]);
  }
}

/**
 * Resolve a display street name for a geographic point.
 * Returns "" when unknown. Results are cached by rounded lat/lng.
 * @param {{ googleOnly?: boolean, preferGoogleWaitMs?: number }} [opts]
 */
export async function reverseGeocodeStreetName(lat, lng, opts = {}) {
  const la = Number(lat);
  const lo = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(lo)) return "";

  const key = streetCacheKey(la, lo);
  if (!key) return "";
  if (streetCache.has(key)) return streetCache.get(key) || "";

  if (inflight.has(key)) return inflight.get(key);

  const { googleOnly = false, preferGoogleWaitMs } = opts;
  const waitMs = Number.isFinite(Number(preferGoogleWaitMs)) ? Number(preferGoogleWaitMs) : 8000;

  const job = (async () => {
    let name = "";
    if (!googleOnly && !isGoogleGeocoderAvailable() && waitMs > 0) {
      await waitForGoogleGeocoder(waitMs);
    }
    const googleName = await reverseViaGoogle(la, lo);
    if (googleName != null) {
      name = googleName;
    } else if (!googleOnly) {
      try {
        name = await reverseViaNominatim(la, lo);
      } catch {
        name = "";
      }
    }
    if (name) streetCache.set(key, name);
    return name;
  })();

  inflight.set(key, job);
  try {
    return await job;
  } finally {
    inflight.delete(key);
  }
}

/**
 * Resolve many street names with bounded concurrency (avoids geocoder throttling).
 * @param {{ key: string, lat: number, lng: number }[]} points
 * @param {{ concurrency?: number }} [options]
 * @returns {Promise<Record<string, string>>}
 */
export async function reverseGeocodeStreetBatch(points, options = {}) {
  const list = Array.isArray(points) ? points : [];
  const concurrency = Math.max(1, Math.min(8, Number(options.concurrency) || 4));
  const geocodeOpts = { googleOnly: Boolean(options.googleOnly) };
  const out = {};
  let cursor = 0;
  const worker = async () => {
    while (cursor < list.length) {
      const idx = cursor;
      cursor += 1;
      const pt = list[idx];
      if (!pt?.key) continue;
      const name = await reverseGeocodeStreetName(pt.lat, pt.lng, geocodeOpts);
      if (name) out[pt.key] = name;
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, () => worker()));
  return out;
}

/** Test helper — clear in-memory cache. */
export function clearStreetGeocodeCache() {
  streetCache.clear();
  inflight.clear();
  googleReadyWaiters = [];
}
