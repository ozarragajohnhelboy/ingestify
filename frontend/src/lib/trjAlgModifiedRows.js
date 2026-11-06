import { locationIndexSearchKey, locationIndexesMatch } from "./trjAnalyticsRows.js";

function analyticsQuarterHourKey(timestamp) {
  const match = String(timestamp || "").match(/^(\d{4}-\d{2}-\d{2}T\d{2}:)(\d{2})/);
  if (!match) return "";
  const minute = Math.floor(Number(match[2]) / 15) * 15;
  return `${match[1]}${String(minute).padStart(2, "0")}:00`;
}

function trjRowIsBike(row) {
  let hasBike = false;
  for (const rawType of Array.isArray(row?.types) ? row.types : []) {
    const type = String(rawType || "").trim().toUpperCase();
    if (/^FHWA\d+$/.test(type)) return false;
    if (type.includes("BIKE")) hasBike = true;
  }
  return hasBike;
}

/** Apply saved ALG volume and class counts to TRJ rows at the matching location and interval. */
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
    const replacedSourceMovementKeys = new Set();
    const locBucketKey = (locationId, bucket) => `${locationIndexSearchKey(locationId)}|${bucket}`;
    const movementKey = (locationId, bucket, movement) => `${locBucketKey(locationId, bucket)}|${movement}`;
    const locationMovementKey = (locationId, movement) => (
      `${locationIndexSearchKey(locationId)}|${String(movement || "").trim().toUpperCase()}`
    );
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
      // Saved ALG intervals already contain the final count for every row:
      // accepted rows use manual counts; rejected or pending rows keep original counts.
      for (const interval of savedReport.intervals || []) {
        const bucket = analyticsQuarterHourKey(interval?.interval_start);
        if (!bucket) continue;
        const counts = interval?.movement_counts || {};
        const originalMovements = interval?.original_trj_movements || {};
        for (const [rawMovement, rawCount] of Object.entries(counts)) {
          const movement = String(rawMovement || "").trim().toUpperCase();
          const algCount = Math.max(0, Number(rawCount) || 0);
          if (!movement) continue;

          const originalMovement = String(originalMovements[movement] || movement).trim().toUpperCase();
          if (originalMovement === movement) {
            const difference = algCount - totalFor(locationId, bucket, movement);
            if (difference < 0) takeFromMovement(locationId, bucket, movement, -difference);
            else if (difference > 0) addAdjustment(locationId, bucket, movement, difference);
            continue;
          }

          const sourceCount = totalFor(locationId, bucket, originalMovement);
          const originalAlgCount = Math.max(
            0,
            Number(interval?.original_algorithm_counts?.[movement] ?? algCount) || 0,
          );
          const originalCountToRemove = Math.min(originalAlgCount, sourceCount);
          const destinationCount = totalFor(locationId, bucket, movement);
          if (destinationCount > 0) {
            // Subtract the original ALG amount from the source. The old
            // destination value is added to the source while the destination
            // is replaced by the final ALG count.
            takeFromMovement(locationId, bucket, originalMovement, originalCountToRemove);
            takeFromMovement(locationId, bucket, movement, destinationCount);
            addAdjustment(locationId, bucket, originalMovement, destinationCount);
            if (algCount > 0) addAdjustment(locationId, bucket, movement, algCount);
          } else {
            const amountToMove = Math.min(algCount, originalCountToRemove);
            const moved = takeFromMovement(
              locationId,
              bucket,
              originalMovement,
              amountToMove,
              movement,
            );
            const remainingOriginalCount = originalCountToRemove - moved;
            if (remainingOriginalCount > 0) {
              takeFromMovement(locationId, bucket, originalMovement, remainingOriginalCount);
            }
            if (moved < algCount) addAdjustment(locationId, bucket, movement, algCount - moved);
          }
          replacedSourceMovementKeys.add(locationMovementKey(locationId, originalMovement));
        }
      }

      // Saved class intervals contain the final FHWA counts for accepted and rejected rows.
      // Replace the raw class pattern only for matching location/movement/time rows.
      for (const interval of savedReport.class_intervals || []) {
        const bucket = analyticsQuarterHourKey(interval?.interval_start);
        const movement = String(interval?.movement || "").trim().toUpperCase();
        if (!bucket || !movement || !interval?.class_counts || typeof interval.class_counts !== "object") continue;

        const classCounts = Object.fromEntries(Object.entries(interval.class_counts).map(([key, value]) => [
          String(key || "").trim().toUpperCase(),
          Math.max(0, Number(value) || 0),
        ]).filter(([key]) => /^FHWA(?:[1-9]|1[0-3])$/.test(key)));
        if (!Object.keys(classCounts).length) continue;

        const indexes = indexesFor(rowIndexesByKey, movementKey(locationId, bucket, movement), locationId);
        const nonBikeIndexes = indexes.filter((index) => !trjRowIsBike(fileRows[index]));
        if (nonBikeIndexes.length) {
          const weights = nonBikeIndexes.map((index) => Math.max(0, Number(fileRows[index].count_value) || 0));
          const totalWeight = weights.reduce((sum, value) => sum + value, 0);
          for (const index of nonBikeIndexes) {
            fileRows[index] = {
              ...fileRows[index],
              __algClassCounts: Object.fromEntries(Object.keys(classCounts).map((key) => [key, 0])),
              __algClassPattern: true,
            };
          }
          for (const [key, count] of Object.entries(classCounts)) {
            const allocations = weights.map((weight) => totalWeight > 0
              ? Math.floor((count * weight) / totalWeight)
              : 0);
            let remainder = count - allocations.reduce((sum, value) => sum + value, 0);
            if (totalWeight <= 0 && allocations.length) {
              allocations[0] = count;
              remainder = 0;
            }
            for (let index = 0; remainder > 0 && index < allocations.length; index += 1) {
              allocations[index] += 1;
              remainder -= 1;
            }
            for (let offset = 0; offset < nonBikeIndexes.length; offset += 1) {
              const index = nonBikeIndexes[offset];
              fileRows[index].__algClassCounts[key] = allocations[offset];
            }
          }
          continue;
        }

        const locationKey = locationIndexSearchKey(locationId);
        const locBucket = locBucketKey(locationId, bucket);
        const nearbyIndexes = rowIndexesByLocationBucket.get(locBucket)
          || rowIndexesByLocationDate.get(`${locationKey}|${bucket.slice(0, 10)}`)
          || [];
        const base = nearbyIndexes.map((index) => fileRows[index]).find((row) => !trjRowIsBike(row));
        registerRow({
          ...(base || {}),
          loc_index: base?.loc_index || locationId,
          interval_start: bucket,
          movement,
          entry_name: null,
          exit_name: null,
          types: Object.keys(classCounts).filter((key) => classCounts[key] > 0),
          speed_value: null,
          count_value: 0,
          __algClassCounts: classCounts,
          __algClassPattern: true,
        });
      }
    }

    return {
      ...file,
      rows: fileRows.filter((row) => {
        if (Number(row.count_value) > 0) return true;
        const movement = String(row?.movement || "").trim().toUpperCase();
        const rowLocationKey = row?.loc_index == null
          ? (reports.length === 1 ? locationIndexSearchKey(reports[0].location_id) : "")
          : locationIndexSearchKey(row.loc_index);
        return !replacedSourceMovementKeys.has(`${rowLocationKey}|${movement}`);
      }),
    };
  });
}
