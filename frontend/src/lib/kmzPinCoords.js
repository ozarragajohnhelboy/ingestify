/**
 * Session-only KMZ/KML pin coordinates for All Flow.
 * Parses placemarks in the browser — nothing is uploaded to the API/DB.
 */

import { isAtrLocIndex, locationRowKey, normalizeLocIndex, toAtrLocIndex } from "./flowCompareCore.js";

const ZIP_LOCAL_SIG = 0x04034b50;

/**
 * Pull Loc 001/002 from placemark labels even when the full name differs
 * from the Locations List (e.g. "Site_A_001_North" → 001).
 */
export function extractLocCodeFromPlacemarkLabel(label) {
  const raw = String(label || "").trim();
  if (!raw) return "";
  if (/^\d{1,3}$/.test(raw)) return normalizeLocIndex(raw);

  // Same hyphen suffix style as count files / pin names: …-001, …-001.csv
  const hyphen = [...raw.matchAll(/-(\d{1,3})(?=\(|$|-|\.|\s|_)/g)];
  if (hyphen.length) return normalizeLocIndex(hyphen[hyphen.length - 1][1]);

  const under = [...raw.matchAll(/_(\d{1,3})(?=_|$|\s|-)/g)];
  if (under.length) return normalizeLocIndex(under[under.length - 1][1]);

  const locWord = raw.match(/\bloc(?:ation)?\s*[#:]?\s*(\d{1,3})\b/i);
  if (locWord) return normalizeLocIndex(locWord[1]);

  const trailing = raw.match(/(?:^|[\s/])(\d{1,3})$/);
  if (trailing) return normalizeLocIndex(trailing[1]);

  return "";
}

function elementLocalName(el) {
  if (!el) return "";
  if (el.localName) return el.localName;
  return String(el.nodeName || "").replace(/^.*:/, "");
}

function firstDescendantText(root, localName) {
  if (!root?.getElementsByTagName) return "";
  const nodes = root.getElementsByTagName("*");
  for (let i = 0; i < nodes.length; i += 1) {
    if (elementLocalName(nodes[i]) === localName) {
      return String(nodes[i].textContent || "").trim();
    }
  }
  return "";
}

function parseCoordinatePair(text) {
  const parts = String(text || "").trim().split(/\s+/)[0]?.split(",") || [];
  const lon = Number.parseFloat(parts[0]);
  const lat = Number.parseFloat(parts[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { lat, lng: lon };
}

function stripXmlNoise(value) {
  return String(value || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .trim();
}

function firstTaggedText(block, localName) {
  const re = new RegExp(
    `<(?:[\\w-]+:)?${localName}\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w-]+:)?${localName}>`,
    "i",
  );
  const match = String(block || "").match(re);
  return match ? stripXmlNoise(match[1]) : "";
}

/** Regex fallback — works in Node/vitest where DOMParser is missing. */
function parseKmlPlacemarkPointsRegex(kmlText) {
  const placemarks = [];
  const re = /<(?:[\w-]+:)?Placemark\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?Placemark>/gi;
  let match = re.exec(kmlText);
  while (match) {
    const block = match[1] || "";
    const pointBlock = block.match(
      /<(?:[\w-]+:)?Point\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?Point>/i,
    )?.[1];
    if (pointBlock) {
      const coord = parseCoordinatePair(firstTaggedText(pointBlock, "coordinates"));
      if (coord) {
        const name = firstTaggedText(block, "name") || "Pin";
        const description = firstTaggedText(block, "description");
        const code = extractLocCodeFromPlacemarkLabel(name)
          || extractLocCodeFromPlacemarkLabel(description);
        placemarks.push({
          name,
          lat: coord.lat,
          lng: coord.lng,
          code: code || "",
        });
      }
    }
    match = re.exec(kmlText);
  }
  return placemarks;
}

function parseKmlPlacemarkPointsDom(kmlText) {
  const doc = new DOMParser().parseFromString(kmlText, "application/xml");
  const parseError = doc.getElementsByTagName("parsererror")[0];
  if (parseError) {
    throw new Error("Not a valid KML document.");
  }

  const placemarks = [];
  const all = doc.getElementsByTagName("*");
  for (let i = 0; i < all.length; i += 1) {
    const el = all[i];
    if (elementLocalName(el) !== "Placemark") continue;

    let pointEl = null;
    const kids = el.getElementsByTagName("*");
    for (let j = 0; j < kids.length; j += 1) {
      if (elementLocalName(kids[j]) === "Point") {
        pointEl = kids[j];
        break;
      }
    }
    if (!pointEl) continue;

    const coord = parseCoordinatePair(firstDescendantText(pointEl, "coordinates"));
    if (!coord) continue;

    const name = firstDescendantText(el, "name") || "Pin";
    const description = firstDescendantText(el, "description");
    const code = extractLocCodeFromPlacemarkLabel(name)
      || extractLocCodeFromPlacemarkLabel(description);

    placemarks.push({
      name,
      lat: coord.lat,
      lng: coord.lng,
      code: code || "",
    });
  }
  return placemarks;
}

/** @param {string} kmlText */
export function parseKmlPlacemarkPoints(kmlText) {
  const text = String(kmlText || "");
  if (!text.trim()) {
    throw new Error("KML file is empty.");
  }
  // Prefer DOMParser in the browser; regex fallback for Node/vitest.
  if (typeof DOMParser !== "undefined") {
    return parseKmlPlacemarkPointsDom(text);
  }
  return parseKmlPlacemarkPointsRegex(text);
}

function readU16(view, offset) {
  return view.getUint16(offset, true);
}

function readU32(view, offset) {
  return view.getUint32(offset, true);
}

async function inflateRaw(bytes) {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("This browser cannot decompress KMZ — upload a .kml file instead.");
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Minimal ZIP reader for KMZ (local-file entries, store or deflate).
 * @param {ArrayBuffer} buffer
 * @returns {Promise<{ name: string, data: Uint8Array }[]>}
 */
export async function unzipKmzEntries(buffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const entries = [];
  let offset = 0;

  while (offset + 30 <= bytes.length) {
    if (readU32(view, offset) !== ZIP_LOCAL_SIG) break;

    const method = readU16(view, offset + 8);
    const compSize = readU32(view, offset + 18);
    const nameLen = readU16(view, offset + 26);
    const extraLen = readU16(view, offset + 28);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLen + extraLen;
    if (dataStart + compSize > bytes.length) {
      throw new Error("KMZ archive is truncated or unsupported.");
    }

    const name = new TextDecoder("utf-8").decode(bytes.subarray(nameStart, nameStart + nameLen));
    const compressed = bytes.subarray(dataStart, dataStart + compSize);
    let data;
    if (method === 0) {
      data = compressed.slice();
    } else if (method === 8) {
      data = await inflateRaw(compressed);
    } else {
      throw new Error(`Unsupported KMZ compression method (${method}).`);
    }

    entries.push({ name, data });
    offset = dataStart + compSize;
  }

  if (!entries.length) {
    throw new Error("No files found inside KMZ.");
  }
  return entries;
}

function pickPrimaryKmlEntry(entries) {
  const kml = entries.filter((e) => /\.kml$/i.test(e.name) && !e.name.endsWith("/"));
  if (!kml.length) return null;
  const doc = kml.find((e) => /(^|\/)doc\.kml$/i.test(e.name));
  return doc || kml[0];
}

/** @param {ArrayBuffer} buffer */
export async function parseKmzBytes(buffer) {
  const entries = await unzipKmzEntries(buffer);
  const kmlEntry = pickPrimaryKmlEntry(entries);
  if (!kmlEntry) {
    throw new Error("KMZ has no .kml document inside.");
  }
  const text = new TextDecoder("utf-8").decode(kmlEntry.data);
  return parseKmlPlacemarkPoints(text);
}

/**
 * @param {File|Blob} file
 * @returns {Promise<Array<{ name: string, lat: number, lng: number, code: string }>>}
 */
/**
 * Map-controls ATR overlay: every point becomes a001 / a002….
 * Does not match or move TMC 001.
 * @param {Array<{ name?: string, lat: number, lng: number, code?: string }>} placemarks
 */
export function atrPinsFromPlacemarks(placemarks) {
  const used = new Set();
  const pins = [];
  let seq = 1;
  const nextAtrCode = () => {
    let code = `a${String(seq).padStart(3, "0")}`;
    while (used.has(code)) {
      seq += 1;
      code = `a${String(seq).padStart(3, "0")}`;
    }
    seq += 1;
    return code;
  };
  for (const pm of Array.isArray(placemarks) ? placemarks : []) {
    const lat = Number(pm?.lat);
    const lng = Number(pm?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    let code = toAtrLocIndex(pm?.code)
      || toAtrLocIndex(extractLocCodeFromPlacemarkLabel(pm?.name));
    if (!code || used.has(code)) code = nextAtrCode();
    used.add(code);
    pins.push({
      code,
      lat,
      lng,
      name: String(pm?.name || code),
      locationKey: `atr:${code}`,
    });
  }
  return pins;
}

/**
 * Overlay TMC pins from a KMZ without writing them to the database.
 * ATR a001 placemarks stay out so the overlay does not steal ATR stations.
 */
export function tmcPinsFromPlacemarks(placemarks) {
  const used = new Set();
  const pins = [];
  for (const pm of Array.isArray(placemarks) ? placemarks : []) {
    const lat = Number(pm?.lat);
    const lng = Number(pm?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const raw = String(pm?.code || "").trim() || extractLocCodeFromPlacemarkLabel(pm?.name);
    if (isAtrLocIndex(raw)) continue;
    const code = normalizeLocIndex(raw);
    if (!code || used.has(code)) continue;
    used.add(code);
    pins.push({
      code,
      lat,
      lng,
      name: String(pm?.name || code),
      locationKey: code,
    });
  }
  return pins;
}

export async function parseKmzOrKmlFile(file) {
  if (!file) throw new Error("No file selected.");
  const name = String(file.name || "").toLowerCase();
  const buffer = await file.arrayBuffer();
  if (name.endsWith(".kml") || file.type === "application/vnd.google-earth.kml+xml") {
    return parseKmlPlacemarkPoints(new TextDecoder("utf-8").decode(buffer));
  }
  if (name.endsWith(".kmz") || file.type === "application/vnd.google-earth.kmz") {
    return parseKmzBytes(buffer);
  }
  // Fallback: try KML text, then KMZ zip
  try {
    return parseKmlPlacemarkPoints(new TextDecoder("utf-8").decode(buffer));
  } catch {
    return parseKmzBytes(buffer);
  }
}

/**
 * Match placemarks to project locations by Loc code (001/002…), not full name.
 * @param {Array<{ name: string, lat: number, lng: number, code?: string }>} placemarks
 * @param {Array<object>} locations
 */
export function matchKmzPlacemarksToLocations(placemarks, locations) {
  const rows = Array.isArray(locations) ? locations : [];
  const locationCodes = new Set(
    rows.map((loc) => normalizeLocIndex(loc?.loc_index)).filter(Boolean),
  );

  /** @type {Record<string, { lat: number, lng: number, name: string }>} */
  const byCode = {};
  const matched = [];
  const unmatchedPlacemarks = [];
  const duplicateCodes = new Set();

  for (const pm of placemarks || []) {
    const code = normalizeLocIndex(pm?.code) || extractLocCodeFromPlacemarkLabel(pm?.name);
    if (!code || !locationCodes.has(code)) {
      unmatchedPlacemarks.push({
        name: pm?.name || "Pin",
        code: code || "",
        lat: pm?.lat,
        lng: pm?.lng,
      });
      continue;
    }
    if (byCode[code]) duplicateCodes.add(code);
    byCode[code] = { lat: pm.lat, lng: pm.lng, name: pm.name || code };
    matched.push({ code, name: pm.name || code, lat: pm.lat, lng: pm.lng });
  }

  const unmatchedLocations = rows
    .map((loc) => normalizeLocIndex(loc?.loc_index))
    .filter((code) => code && !byCode[code]);

  return {
    byCode,
    matched,
    unmatchedPlacemarks,
    unmatchedLocations,
    duplicateCodes: [...duplicateCodes],
  };
}

/**
 * Overlay KMZ coords onto a geocode map keyed by locationRowKey / loc index.
 * @param {Record<string, { lat: number, lng: number }>} coordsByKey
 * @param {Array<object>} locations
 * @param {Record<string, { lat: number, lng: number }>} byCode
 */
export function mergeKmzOverridesIntoCoords(coordsByKey, locations, byCode) {
  const next = { ...(coordsByKey || {}) };
  const codes = byCode || {};
  for (const loc of locations || []) {
    const code = normalizeLocIndex(loc?.loc_index);
    const coord = code ? codes[code] : null;
    if (!coord || !Number.isFinite(coord.lat) || !Number.isFinite(coord.lng)) continue;
    const point = { lat: coord.lat, lng: coord.lng };
    const rowKey = locationRowKey(loc);
    if (rowKey) next[rowKey] = point;
    if (code) next[code] = point;
  }
  return next;
}

export function summarizeKmzMatch(match, fileName = "") {
  const matchedCount = match?.matched?.length || 0;
  const base = fileName ? `${fileName}: ` : "";
  if (!matchedCount) {
    return `${base}no Loc codes matched project locations (session only — not saved).`;
  }
  const unmatchedLoc = match?.unmatchedLocations?.length || 0;
  const extra = unmatchedLoc
    ? ` · ${unmatchedLoc} location(s) still on geocode`
    : "";
  return `${base}applied ${matchedCount} exact pin(s)${extra} (session only — not saved).`;
}
