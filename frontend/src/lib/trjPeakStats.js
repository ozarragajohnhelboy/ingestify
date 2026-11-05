/** The highest-volume bucket after the analytics row filters have been applied. */
export function computeTrjPeakInterval(rows, intervalMinutes = 15) {
  const minutes = Math.max(1, Number(intervalMinutes) || 15);
  const buckets = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const timestamp = String(row?.interval_start || "");
    const match = timestamp.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    if (!match) continue;
    const [, year, month, day, hour, minute] = match;
    let bucket;
    if (minutes >= 1440) {
      bucket = `${year}-${month}-${day}T00:00:00`;
    } else {
      const ms = Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
      const step = minutes * 60 * 1000;
      bucket = new Date(Math.floor(ms / step) * step).toISOString().slice(0, 19);
    }
    buckets.set(bucket, (buckets.get(bucket) || 0) + (Number(row?.count_value) || 0));
  }
  let peak = null;
  for (const entry of buckets) {
    if (!peak || entry[1] > peak[1]) peak = entry;
  }
  return peak;
}

export function trjPeakCardLabel(intervalMinutes = 15) {
  return Number(intervalMinutes) >= 1440 ? "Peak Day" : "Peak Hour";
}
