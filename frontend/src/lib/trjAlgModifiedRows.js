import { locationIndexSearchKey, locationIndexesMatch } from "./trjAnalyticsRows.js";

function analyticsQuarterHourKey(timestamp) {
  const match = String(timestamp || "").match(/^(\d{4}-\d{2}-\d{2}T\d{2}:)(\d{2})/);
  if (!match) return "";
  const minute = Math.floor(Number(match[2]) / 15) * 15;
  return `${match[1]}${String(minute).padStart(2, "0")}:00`;
}

/** Apply saved ALG review changes to TRJ rows, scoped to each saved report's location. */
export function trjRowsForSavedAlgReports(rows, report, selectedLocationId) {
  const reports = (Array.isArray(report) ? report : [report]).filter((item) => item?.found);
  if (!reports.length || !Array.isArray(rows) || !rows.length) return rows;

  return rows.map((file) => {
    const fileRows = (file.rows || []).map((row) => ({ ...row, count_value: Number(row.count_value) || 0 }));
    const bucketAndMovement = (row) => {
      const bucket = analyticsQuarterHourKey(row?.interval_start);
      const movement = String(row?.movement || "").trim().toUpperCase();
      return bucket && movement ? `${bucket}|${movement}` : "";
    };
    const isSelectedLocation = (row, locationId) => (
      row?.loc_index == null || locationIndexesMatch(row.loc_index, locationId)
    );

    const rowIndexesByKey = new Map();
    const rowIndexesByLocationBucket = new Map();
    const rowIndexesByLocationDate = new Map();
    const totalsByKey = new Map();
    const locBucketKey = (locationId, bucket) => `${locationIndexSearchKey(locationId)}|${bucket}`;
    const movementKey = (locationId, bucket, movement) => `${locBucketKey(locationId, bucket)}|${movement}`;
    const addIndex = (map, key, index) => {
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(index);
    };

    fileRows.forEach((row, index) => {
      const bucket = analyticsQuarterHourKey(row?.interval_start);
      const movement = String(row?.movement || "").trim().toUpperCase();
      const locationKey = row?.loc_index == null ? "" : locationIndexSearchKey(row.loc_index);
      if (!bucket || !movement || !locationKey) return;
      const locBucket = `${locationKey}|${bucket}`;
      const key = `${locBucket}|${movement}`;
      addIndex(rowIndexesByKey, key, index);
      addIndex(rowIndexesByLocationBucket, locBucket, index);
      addIndex(rowIndexesByLocationDate, `${locationKey}|${bucket.slice(0, 10)}`, index);
      totalsByKey.set(key, (totalsByKey.get(key) || 0) + row.count_value);
    });

    const indexesFor = (map, key, locationId) => {
      const indexed = map.get(key) || [];
      if (indexed.length || reports.length > 1) return indexed;
      // Older analytics payloads can omit loc_index; infer it only for one ALG location.
      const parts = key.split("|");
      const bucket = parts[1];
      const movement = parts.slice(2).join("|");
      return fileRows.flatMap((row, index) => (
        row?.loc_index == null
        && isSelectedLocation(row, locationId)
        && bucketAndMovement(row) === `${bucket}|${movement}`
          ? [index]
          : []
      ));
    };
    const totalFor = (locationId, bucket, movement) => {
      const key = movementKey(locationId, bucket, movement);
      if (totalsByKey.has(key)) return totalsByKey.get(key) || 0;
      return indexesFor(rowIndexesByKey, key, locationId).reduce(
        (total, index) => total + fileRows[index].count_value,
        0,
      );
    };
    const registerRow = (row) => {
      const index = fileRows.push(row) - 1;
      const bucket = analyticsQuarterHourKey(row.interval_start);
      const movement = String(row.movement || "").trim().toUpperCase();
      const locationKey = locationIndexSearchKey(row.loc_index);
      if (!bucket || !movement || !locationKey) return;
      const locBucket = `${locationKey}|${bucket}`;
      const key = `${locBucket}|${movement}`;
      addIndex(rowIndexesByKey, key, index);
      addIndex(rowIndexesByLocationBucket, locBucket, index);
      addIndex(rowIndexesByLocationDate, `${locationKey}|${bucket.slice(0, 10)}`, index);
      totalsByKey.set(key, (totalsByKey.get(key) || 0) + row.count_value);
    };
    const takeFromMovement = (locationId, bucket, movement, amount, moveTo = "") => {
      const key = movementKey(locationId, bucket, movement);
      const indexes = indexesFor(rowIndexesByKey, key, locationId);
      const sourceTotal = totalFor(locationId, bucket, movement);
      const target = Math.min(Math.max(0, amount), Math.max(0, sourceTotal));
      if (!target || !sourceTotal) return 0;
      const allocations = indexes.map((index) => Math.floor(
        (target * Math.max(0, fileRows[index].count_value)) / sourceTotal,
      ));
      let remainder = target - allocations.reduce((total, value) => total + value, 0);
      for (let offset = 0; remainder > 0 && offset < indexes.length; offset += 1) {
        const capacity = Math.max(0, fileRows[indexes[offset]].count_value) - allocations[offset];
        if (capacity <= 0) continue;
        allocations[offset] += 1;
        remainder -= 1;
      }
      let movedTotal = 0;
      for (let offset = 0; offset < indexes.length; offset += 1) {
        const index = indexes[offset];
        const moved = allocations[offset];
        if (!moved) continue;
        const row = fileRows[index];
        fileRows[index] = { ...row, count_value: row.count_value - moved };
        movedTotal += moved;
        if (moveTo) {
          registerRow({
            ...row,
            loc_index: row.loc_index || locationId,
            movement: moveTo,
            entry_name: null,
            exit_name: null,
            count_value: moved,
            __algMovementRemapped: true,
          });
        }
      }
      totalsByKey.set(key, Math.max(0, sourceTotal - movedTotal));
      return movedTotal;
    };
    const addAdjustment = (locationId, bucket, movement, amount) => {
      if (amount <= 0) return;
      const locationKey = locationIndexSearchKey(locationId);
      const bucketKey = locBucketKey(locationId, bucket);
      const indexes = rowIndexesByLocationBucket.get(bucketKey)
        || rowIndexesByLocationDate.get(`${locationKey}|${bucket.slice(0, 10)}`)
        || [];
      const base = indexes.length ? fileRows[indexes[0]] : null;
      if (!base) return;
      registerRow({
        ...base,
        loc_index: base.loc_index || locationId,
        interval_start: bucket,
        movement,
        entry_name: null,
        exit_name: null,
        types: [],
        speed_value: null,
        count_value: amount,
        __algCountAdjustment: true,
      });
    };

    for (const savedReport of reports) {
      const locationId = String(
        selectedLocationId && selectedLocationId !== "all"
          ? selectedLocationId
          : savedReport.location_id || "",
      ).trim();
      if (!locationId) continue;
      const classDecisions = new Map();
      for (const item of savedReport.class_intervals || []) {
        const bucket = analyticsQuarterHourKey(item?.interval_start);
        const movement = String(item?.movement || "").trim().toUpperCase();
        if (bucket && movement && ["accepted", "rejected"].includes(item?.review_decision)) {
          classDecisions.set(`${bucket}|${movement}`, item.review_decision);
        }
      }
      for (const interval of savedReport.intervals || []) {
        const bucket = analyticsQuarterHourKey(interval?.interval_start);
        if (!bucket) continue;
        const counts = interval?.movement_counts || {};
        const originalMovements = interval?.original_trj_movements || {};
        for (const [rawMovement, rawCount] of Object.entries(counts)) {
          const movement = String(rawMovement || "").trim().toUpperCase();
          const algCount = Math.max(0, Number(rawCount) || 0);
          if (!movement) continue;
          const decision = interval?.review_decision
            || classDecisions.get(`${bucket}|${movement}`);
          if (!["accepted", "rejected"].includes(decision)) continue;

          const originalMovement = String(originalMovements[movement] || movement).trim().toUpperCase();
          if (originalMovement === movement) {
            const difference = algCount - totalFor(locationId, bucket, movement);
            if (difference < 0) takeFromMovement(locationId, bucket, movement, -difference);
            else if (difference > 0) addAdjustment(locationId, bucket, movement, difference);
            continue;
          }

          const sourceCount = totalFor(locationId, bucket, originalMovement);
          const removed = takeFromMovement(
            locationId,
            bucket,
            originalMovement,
            Math.min(algCount, sourceCount),
            movement,
          );
          if (removed < algCount) addAdjustment(locationId, bucket, movement, algCount - removed);
        }
      }
    }

    return { ...file, rows: fileRows };
  });
}
