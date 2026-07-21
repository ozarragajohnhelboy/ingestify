"""Validate canonical datasets before DB load."""

from __future__ import annotations

from dataclasses import dataclass, field

from app.ingest.model.canonical import CanonicalDataset

_ALLOWED_METRICS = {
    "Volume Count",
    "Pedestrian Count",
    "Bike Count",
    "Speed Observation",
    "Speed Bin Count",
}


@dataclass(slots=True)
class ValidationResult:
    ok: bool
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


def validate_dataset(dataset: CanonicalDataset) -> ValidationResult:
    errors: list[str] = []
    warnings: list[str] = list(dataset.warnings)

    if not dataset.metadata.deliverable_type:
        errors.append("metadata.deliverable_type is required")
    if not dataset.observations:
        errors.append("dataset has no observations")

    for i, obs in enumerate(dataset.observations[:5000]):
        if obs.obs_timestamp is None:
            errors.append(f"observation[{i}] missing timestamp")
            break
        if obs.value is None:
            errors.append(f"observation[{i}] missing value")
            break
        if obs.metric and obs.metric not in _ALLOWED_METRICS:
            warnings.append(f"observation[{i}] metric '{obs.metric}' not in seed set (will auto-register)")

    if len(dataset.observations) > 2_000_000:
        errors.append("observation count exceeds hard limit (2,000,000)")

    return ValidationResult(ok=not errors, errors=errors, warnings=warnings)
