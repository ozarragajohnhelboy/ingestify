"""Universal manual template hints when automated deliverable parsers do not match."""

from __future__ import annotations

NO_EXTRACTOR_MESSAGE = (
    "No automated parser matched this file. Download the universal CSV template, "
    "fill in your interval counts, and upload that file here."
)

# Relative API path — frontend prepends the API base URL.
MANUAL_TEMPLATE_DOWNLOAD_PATH = "/api/deliverable/template?format=csv&include_examples=1"


def is_no_extractor_message(text: str | None) -> bool:
    lower = str(text or "").strip().lower()
    if not lower:
        return False
    needles = (
        "no parser",
        "no matching deliverable",
        "not recognized",
        "no automated parser",
        "too low to store count",
        "unknown deliverable",
    )
    return any(n in lower for n in needles)


def attach_manual_template_offer(row: dict) -> dict:
    """Add download metadata for UI when count data could not be parsed automatically."""
    row = dict(row)
    row["manual_template_available"] = True
    row["manual_template_download_path"] = MANUAL_TEMPLATE_DOWNLOAD_PATH
    if is_no_extractor_message(row.get("error")) or is_no_extractor_message(row.get("detect_note")):
        base = str(row.get("error") or row.get("detect_note") or "").strip()
        if NO_EXTRACTOR_MESSAGE not in base:
            row["error"] = f"{base} {NO_EXTRACTOR_MESSAGE}".strip() if base else NO_EXTRACTOR_MESSAGE
    return row
