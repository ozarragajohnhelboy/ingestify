#!/usr/bin/env python3
"""Generate simple DOCX integration guide for external dev team.

Usage:
  pip install python-docx
  python backend/scripts/generate_pubsub_integration_docx.py
"""
from __future__ import annotations

import argparse
from pathlib import Path

DEFAULT_OUTPUT = (
    Path(__file__).resolve().parents[2]
    / "docs"
    / "Ingestify-PubSub-Inline-JSON-Integration-Guide.docx"
)

FLOW_DIAGRAM = """\
┌─────────────────┐     ┌──────────────────┐     ┌─────────────────────────────┐
│  Dev team       │     │  Google Pub/Sub  │     │  Ingestify                  │
│                 │     │                  │     │                             │
│  JSON export    │───▶│  Topic            │───▶│  POST /api/gcs-events/      │
│  (full document)│     │                  │     │       pubsub/push           │
└─────────────────┘     └──────────────────┘     │         │                   │
                                                 │         ▼                   │
                                                 │  Decode message.data        │
                                                 │  Validate JSON              │
                                                 │  Save to PostgreSQL         │
                                                 │  Return 200 OK              │
                                                 └─────────────────────────────┘"""

SAMPLE_PAYLOAD = """{
  "transaction": {
    "transaction_id": "488305cb-9687-4dd8-8b6b-56b9c93a1535",
    "instance_id": "f71cce5f-baf3-5940-92fb-58edcdaa1144",
    "location_id": "test",
    "project_id": "test",
    "storage_path": "/home/lapin/projects/nds-traffic-analyzer/workflow/2026-04-14-app-crash",
    "export_type": "raw",
    "export_version": "v1",
    "created_at": "2026-06-11T11:02:43.997Z",
    "survey_start": "2026-04-12T16:20:01Z",
    "survey_end": "2026-04-12T16:50:01Z",
    "duration_hours": "0.500",
    "received_at": "2026-06-11T11:04:23.73933Z",
    "source_service_account_email": "traffic-viewer-cloud@videoprocessing-359714.iam.gserviceaccount.com",
    "chunk_count": "1",
    "status": "stored"
  },
  "chunks": [
    {
      "transaction_id": "488305cb-9687-4dd8-8b6b-56b9c93a1535",
      "chunk_index": 0,
      "object_count": 139,
      "payload_sha256": "65c8c3bb059452f0b2586108b5b73774f394ccc878c843a5b06eef4e44e36c94",
      "received_at": "2026-06-11T11:04:23.73933Z"
    }
  ],
  "trajectories": [
    {
      "transaction_id": "488305cb-9687-4dd8-8b6b-56b9c93a1535",
      "trajectory_id": "78a1df3d-b67f-45bc-be99-b927c019cb8a",
      "class_code": "FHWA3",
      "entry_time": "2026-04-12T16:20:02.68Z",
      "exit_time": "2026-04-12T16:20:03.2Z",
      "speed": 0.0,
      "entry_code": "W",
      "exit_code": "E",
      "chunk_index": 0
    }
  ]
}"""


def _add_monospace(doc, text: str, *, size: int = 9) -> None:
    from docx.shared import Pt

    p = doc.add_paragraph()
    run = p.add_run(text)
    run.font.name = "Courier New"
    run.font.size = Pt(size)


def build_docx(output: Path) -> None:
    try:
        from docx import Document
        from docx.enum.text import WD_ALIGN_PARAGRAPH
        from docx.shared import Pt
    except ImportError as exc:
        raise SystemExit("Install python-docx: pip install python-docx") from exc

    doc = Document()
    style = doc.styles["Normal"]
    style.font.size = Pt(11)

    title = doc.add_heading("Ingestify — Pub/Sub JSON Export Integration", level=0)
    title.alignment = WD_ALIGN_PARAGRAPH.CENTER

    p = doc.add_paragraph()
    p.add_run("Endpoint: ").bold = True
    p.add_run("https://pubsub.one-nds.net/api/gcs-events/pubsub/push")

    doc.add_heading("1. What it does", level=1)
    doc.add_paragraph(
        "When the dev team publishes a JSON export to the Pub/Sub topic, Ingestify "
        "receives the message, parses the JSON, and saves it to the database "
        "(dim_job_trans, tbl_job_trans, tbl_trans_object)."
    )
    doc.add_paragraph(
        "No GCS upload — the full JSON export is sent inside Pub/Sub message.data."
    )

    doc.add_heading("2. Flow", level=1)
    _add_monospace(doc, FLOW_DIAGRAM)
    doc.add_paragraph(
        "For large exports (> ~7 MB), split across multiple messages with the same "
        "transaction_id and different chunk_index values (0, 1, 2…)."
    )

    doc.add_heading("3. Pub/Sub message format", level=1)
    doc.add_paragraph(
        "The decoded content of message.data is the JSON export (Section 4). "
        "Push envelope:"
    )
    doc.add_paragraph(
        '{\n  "message": {\n    "data": "<base64-encoded JSON export>",\n'
        '    "messageId": "unique-id"\n  },\n  "subscription": "..."\n}',
        style="Intense Quote",
    )

    doc.add_heading("4. JSON export payload", level=1)
    doc.add_paragraph("This is the schema we accept — same format provided by the dev team:")
    doc.add_paragraph(SAMPLE_PAYLOAD, style="Intense Quote")

    doc.add_heading("Required fields", level=2)
    req = doc.add_table(rows=4, cols=2)
    req.style = "Table Grid"
    req.rows[0].cells[0].text = "Object"
    req.rows[0].cells[1].text = "Required"
    req.rows[1].cells[0].text = "transaction"
    req.rows[1].cells[1].text = "transaction_id, project_id, location_id"
    req.rows[2].cells[0].text = "trajectories"
    req.rows[2].cells[1].text = "At least 1; each needs transaction_id, trajectory_id"
    req.rows[3].cells[0].text = "chunks"
    req.rows[3].cells[1].text = "Optional"

    doc.add_heading("Chunked export (multiple messages)", level=2)
    doc.add_paragraph("Add to transaction:")
    doc.add_paragraph('"chunk_index": 0,\n"total_chunks": 3', style="Intense Quote")
    doc.add_paragraph(
        "Use the same transaction_id across all messages. "
        "Each message contains only a subset of trajectories."
    )

    output.parent.mkdir(parents=True, exist_ok=True)
    doc.save(str(output))
    print(f"Wrote {output}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()
    build_docx(args.output)
