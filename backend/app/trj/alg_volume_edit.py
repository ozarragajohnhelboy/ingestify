"""Replay direction edits against reviewed volume before writing deliverable counts."""
import math

from app.trj.alg_class_save import _alg_slot, _class_total

MAX_COUNT = 2147483647


def apply_volume_edits(counts, edits):
    result = dict(counts)
    if not isinstance(edits, list):
        raise ValueError("Volume edits must be a list.")
    for edit in edits:
        if not isinstance(edit, dict):
            raise ValueError("Invalid volume edit.")
        mode, direction, target = edit.get("mode"), edit.get("direction"), edit.get("target")
        percentage = edit.get("percentage")
        if isinstance(percentage, bool) or not isinstance(percentage, (int, float)) or not math.isfinite(percentage):
            raise ValueError("Volume edit percentage must be a finite number.")
        if mode not in {"move", "adjust"} or direction not in result:
            raise ValueError("Choose a valid volume edit mode and direction.")
        if mode == "move" and (target not in result or target == direction or not 0 <= percentage <= 100):
            raise ValueError("Move requires different directions and a percentage from 0 to 100.")
        if mode == "adjust" and target is not None:
            raise ValueError("Adjust changes one direction only.")
        exact = result[direction] * percentage / 100
        if not math.isfinite(exact):
            raise ValueError("Edited volume count is too large.")
        amount = (1 if exact >= 0 else -1) * math.floor(abs(exact) + 0.5)
        if mode == "move":
            result[direction] -= amount
            result[target] += amount
        else:
            result[direction] = max(0, result[direction] + amount)
        if any(not isinstance(count, int) or count < 0 or count > MAX_COUNT for count in result.values()):
            raise ValueError("Edited volume counts must be whole numbers from 0 to 2,147,483,647.")
    return result


def validate_volume_edits(intervals, class_intervals, class_review):
    """Return pre-edit rows for the existing class/volume consistency check."""
    classes = {(_alg_slot(row["interval_start"]), row["movement"]): row for row in class_intervals}
    before = []
    for row in intervals:
        edits = row.get("applied_volume_edits", [])
        if not edits:
            before.append(row)
            continue
        # Algorithm Counts before the edits: the TRJ count, or with Class sheets the class-review volume.
        counts = dict(row["original_algorithm_counts"])
        if class_review:
            for movement in counts:
                reviewed = classes.get((_alg_slot(row["interval_start"]), movement))
                if reviewed and reviewed["review_decision"] == "accepted":
                    counts[movement] = _class_total(reviewed["class_counts"])
                elif reviewed:
                    change = _class_total(reviewed["algorithm_class_counts"]) - _class_total(reviewed["original_class_counts"])
                    counts[movement] = max(0, counts[movement] + change)
        expected = apply_volume_edits(counts, edits)
        # Accepted manual counts replace the edited Algorithm Counts, like they replace the TRJ count.
        if not class_review and row["review_decision"] == "accepted":
            for movement, manual in row["manual_counts"].items():
                if manual is not None and movement in expected:
                    expected[movement] = manual
        if expected != row["movement_counts"]:
            raise ValueError("Saved volume counts do not match the direction edits.")
        before.append({**row, "movement_counts": counts})
    return before
