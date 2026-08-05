"""In-memory deliverable type labels for detect/upload UX (not a DB catalog).

Deliverable uploads are identified by dim_job_trans.source = 'deliverable'.
"""

from __future__ import annotations

import uuid

# Fixed namespace — uuid5(name) is stable across environments (API list ids only).
_DELIVERABLE_TYPE_NAMESPACE = uuid.UUID("a7f3c2e1-4b5d-6e8f-9a0b-1c2d3e4f5a6b")

DELIVERABLE_TYPE_NAMES: tuple[str, ...] = (
    "ATR Volume",
    "ATR Speed",
    "Turning Movement Count",
    "Bikes and Peds",
    "Parking",
    "Drone",
    "Synchro",
    "Traffix",
    "PRN",
    "Queue Length",
    "Travel Time",
    "Gap Studies",
    "Other Final Deliverable",
    "Supporting file",
)

# User-facing label for files stored without count extraction (assets / attachments).
ASSET_DELIV_TYPE_NAME = "Supporting file"
# Legacy label kept for matching older detect/upload rows.
ASSET_DELIV_TYPE_ALIASES = frozenset({"supporting file", "project asset"})


def deliverable_type_uuid(name: str) -> uuid.UUID:
    return uuid.uuid5(_DELIVERABLE_TYPE_NAMESPACE, str(name or "").strip())


def deliverable_type_catalog() -> list[dict[str, str | None]]:
    return [
        {
            "deliv_type_id": str(deliverable_type_uuid(name)),
            "deliv_type_name": name,
            "description": None,
        }
        for name in DELIVERABLE_TYPE_NAMES
    ]
