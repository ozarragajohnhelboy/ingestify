/**
 * Self-contained-ish benchmark for findCorridorNeighborPairs.
 *
 * Usage (from frontend/):
 *   node benchmark/findCorridorBench.js [nPins] [scenario] [trials]
 * Example:
 *   node benchmark/findCorridorBench.js 500 clustered 5
 *
 * Exports helpers for local runs. Not a CI performance gate — smoke-run with
 * small n via: npm run bench:corridor
 */
import { performance } from "node:perf_hooks";
import {
  findCorridorNeighborPairs,
  MAX_NEIGHBOR_DISTANCE_M,
} from "../src/lib/flowCompareCore.js";

const EARTH_M_PER_DEG_LAT = 111_320;

function offsetLatLng(center, northM, eastM) {
  const lat = center.lat + northM / EARTH_M_PER_DEG_LAT;
  const lng = center.lng + eastM / (EARTH_M_PER_DEG_LAT * Math.cos((center.lat * Math.PI) / 180));
  return { lat, lng };
}

/** Clustered pins around a center (worst-ish for dense via checks). */
export function genClustered(n, center = { lat: 40.0, lng: -74.0 }, radiusM = 800) {
  const pins = [];
  for (let i = 0; i < n; i += 1) {
    const ang = (i / Math.max(n, 1)) * Math.PI * 2;
    const r = (radiusM * ((i % 17) + 1)) / 18;
    const { lat, lng } = offsetLatLng(center, Math.sin(ang) * r, Math.cos(ang) * r);
    pins.push({ id: String(i).padStart(3, "0"), lat, lng });
  }
  return pins;
}

/** Uniform grid-ish spread inside a bbox (degrees). */
export function genUniform(n, bbox = { south: 39.98, north: 40.02, west: -74.04, east: -73.96 }) {
  const pins = [];
  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  for (let i = 0; i < n; i += 1) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const lat = bbox.south + ((bbox.north - bbox.south) * (r + 0.5)) / rows;
    const lng = bbox.west + ((bbox.east - bbox.west) * (c + 0.5)) / cols;
    pins.push({ id: String(i).padStart(3, "0"), lat, lng });
  }
  return pins;
}

export function runOne(n, scenario = "clustered") {
  const pins = scenario === "uniform" ? genUniform(n) : genClustered(n);
  const t0 = performance.now();
  const pairs = findCorridorNeighborPairs(pins);
  const ms = performance.now() - t0;
  return { n, scenario, ms, pairCount: pairs.length, maxNeighborM: MAX_NEIGHBOR_DISTANCE_M };
}

function main(argv) {
  const n = Math.max(2, Number(argv[2]) || 200);
  const scenario = String(argv[3] || "clustered");
  const trials = Math.max(1, Number(argv[4]) || 3);
  const rows = [];
  for (let t = 0; t < trials; t += 1) {
    rows.push(runOne(n, scenario));
  }
  const avg = rows.reduce((s, r) => s + r.ms, 0) / rows.length;
  console.log(JSON.stringify({ n, scenario, trials, avgMs: Number(avg.toFixed(2)), rows }, null, 2));
}

const isDirect = process.argv[1] && process.argv[1].replace(/\\/g, "/").endsWith("findCorridorBench.js");
if (isDirect) main(process.argv);

export { findCorridorNeighborPairs };
