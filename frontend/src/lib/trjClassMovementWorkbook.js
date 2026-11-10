export function trjClassMovementSheetRows({
  movementName,
  intervalsByMovement,
  classKeys,
  timeLabel,
}) {
  const rowsByInterval = intervalsByMovement.get(movementName) || new Map();
  return [...rowsByInterval.keys()].sort().map((interval) => {
    const values = classKeys.map((classKey) => Number(rowsByInterval.get(interval)?.[classKey]) || 0);
    return [timeLabel(interval), ...values, values.reduce((sum, value) => sum + value, 0)];
  });
}
