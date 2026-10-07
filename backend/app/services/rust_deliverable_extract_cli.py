"""Stdin/stdout helper for ingest-worker deliverable_extract (Python extractors, JSON out)."""
from __future__ import annotations

import base64
import json
import sys
from typing import Any

from app.ingest.pipeline import get_pipeline
from app.services.canonical_json import canonical_dataset_to_dict


def _err(reason: str) -> None:
    sys.stdout.write(json.dumps({"status": "error", "reason": reason}) + "\n")
    sys.stdout.flush()


def main() -> int:
    try:
        line = sys.stdin.readline()
        if not line.strip():
            _err("empty job")
            return 1
        job: dict[str, Any] = json.loads(line)
    except json.JSONDecodeError as exc:
        _err(f"invalid job json: {exc}")
        return 1

    filename = str(job.get("filename") or "").strip()
    payload_b64 = str(job.get("payload_b64") or "")
    if not filename or not payload_b64:
        _err("filename and payload_b64 are required")
        return 1

    try:
        payload = base64.b64decode(payload_b64)
    except Exception as exc:
        _err(f"payload decode failed: {exc}")
        return 1

    project_hint = str(job.get("project_hint") or "").strip() or None
    deliv_type_override = str(job.get("deliv_type_override") or "").strip() or None
    hints_raw = job.get("extractor_hints") or []
    extractor_hints = [str(x).strip() for x in hints_raw if str(x or "").strip()]

    pipeline = get_pipeline(reload=False)
    try:
        workbook = pipeline.read(filename, payload)
        dataset, confidence, extractor_id = pipeline.extract(
            workbook,
            project_hint=project_hint,
            deliv_type_override=deliv_type_override,
            extractor_hints=extractor_hints or None,
        )
    except Exception as exc:
        _err(str(exc) or "extract failed")
        return 1

    out = {
        "status": "ok",
        "confidence": confidence,
        "extractor_id": extractor_id,
        "dataset": canonical_dataset_to_dict(dataset),
    }
    sys.stdout.write(json.dumps(out) + "\n")
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
