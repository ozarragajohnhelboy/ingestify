"""Parse project/location from GCS object paths for TRJ ingest."""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class ParsedTrjPath:
    project_id: str
    location_id: str
    object_name: str


def parse_trj_path(
    object_name: str,
    *,
    moved_from_prefix: str = "moved-from-storage/",
) -> ParsedTrjPath | None:
    """
    Expected layout:
      {moved_from_prefix}{project_id}/{location_id}/.../*.trj
    """
    normalized = str(object_name or "").replace("\\", "/").strip("/")
    if not normalized.lower().endswith(".trj"):
        return None

    base = str(moved_from_prefix or "").replace("\\", "/").strip("/")
    if base:
        if normalized == base or not normalized.startswith(f"{base}/"):
            return None
        remainder = normalized[len(base) + 1 :]
    else:
        remainder = normalized

    segments = [segment for segment in remainder.split("/") if segment]
    if len(segments) < 3:
        return None

    project_id = segments[0].strip()
    location_id = segments[1].strip()
    if not project_id or not location_id:
        return None

    return ParsedTrjPath(
        project_id=project_id,
        location_id=location_id,
        object_name=normalized,
    )
