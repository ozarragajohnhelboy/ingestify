#!/usr/bin/env python3
"""Generate styled PDF integration guide for external dev team.

Usage:
  pip install reportlab
  python backend/scripts/generate_pubsub_integration_pdf.py

Output:
  docs/Ingestify-PubSub-Inline-JSON-Integration-Guide.pdf
"""
from __future__ import annotations

import argparse
from pathlib import Path

DEFAULT_OUTPUT = (
    Path(__file__).resolve().parents[2]
    / "docs"
    / "Ingestify-PubSub-Inline-JSON-Integration-Guide.pdf"
)

ENVELOPE_JSON = """{
  "message": {
    "data": "<base64-encoded JSON export>",
    "messageId": "unique-id"
  },
  "subscription": "..."
}"""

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

CHUNK_FIELDS = """"chunk_index": 0,
"total_chunks": 3"""

FLOW_BOXES = [
    ("C Vision", "JSON export"),
    ("Google Pub/Sub", "Topic"),
    ("Ingestify", "pubsub/push"),
    ("Decode", "message.data"),
    ("Validate", "JSON"),
    ("PostgreSQL", "save data"),
    ("200 OK", "response"),
]

FLOW_STEPS = [
    (
        "<b>C Vision publishes the export</b> — The complete JSON export is published to the "
        "agreed Pub/Sub topic. The document is sent inside "
        "<font face='Courier'>message.data</font> as base64."
    ),
    (
        "<b>Pub/Sub pushes to Ingestify</b> — Google Pub/Sub delivers the message via HTTPS "
        "push to <font face='Courier'>https://pubsub.one-nds.net/api/gcs-events/pubsub/push</font>."
    ),
    (
        "<b>Decode message.data</b> — Ingestify receives the push envelope and decodes "
        "<font face='Courier'>message.data</font> from base64 to raw JSON."
    ),
    (
        "<b>Validate the JSON</b> — Ingestify checks the export against the expected schema "
        "(<font face='Courier'>transaction</font>, <font face='Courier'>trajectories</font>, "
        "and required fields)."
    ),
    (
        "<b>Save to PostgreSQL</b> — Valid data is mapped and written to "
        "<font face='Courier'>dim_job_trans</font>, <font face='Courier'>tbl_job_trans</font>, "
        "and <font face='Courier'>tbl_trans_object</font>."
    ),
    (
        "<b>Return 200 OK</b> — Ingestify acknowledges successful processing so Pub/Sub "
        "does not retry the message."
    ),
]

# Brand palette
NAVY = "#1e3a5f"
BLUE = "#2563eb"
SLATE = "#475569"
LIGHT_BG = "#f8fafc"
CODE_BG = "#f1f5f9"
BORDER = "#cbd5e1"


def build_pdf(output: Path) -> None:
    try:
        from reportlab.lib import colors
        from reportlab.lib.pagesizes import A4
        from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
        from reportlab.lib.units import cm
        from reportlab.platypus import (
            BaseDocTemplate,
            Frame,
            ListFlowable,
            ListItem,
            NextPageTemplate,
            PageBreak,
            PageTemplate,
            Paragraph,
            Spacer,
            Table,
            TableStyle,
        )
        from reportlab.platypus.flowables import Flowable
    except ImportError as exc:
        raise SystemExit("Install reportlab: pip install reportlab") from exc

    class CodeBlock(Flowable):
        def __init__(self, text: str, width: float, font_size: int = 7) -> None:
            super().__init__()
            self.text = text
            self.width = width
            self.font_size = font_size
            lines = text.splitlines() or [""]
            self.height = len(lines) * (font_size + 3) + 16

        def draw(self) -> None:
            canvas = self.canv
            canvas.saveState()
            canvas.setFillColor(colors.HexColor(CODE_BG))
            canvas.setStrokeColor(colors.HexColor(BORDER))
            canvas.roundRect(0, 0, self.width, self.height, 4, fill=1, stroke=1)
            canvas.setFont("Courier", self.font_size)
            canvas.setFillColor(colors.HexColor("#1e293b"))
            y = self.height - 12
            for line in self.text.splitlines():
                canvas.drawString(10, y, line[:120])
                y -= self.font_size + 3
            canvas.restoreState()

    class FlowDiagram(Flowable):
        """Single-row left-to-right flow with correct arrow sequence."""

        def __init__(self, width: float) -> None:
            super().__init__()
            self.width = width
            self.height = 58

        def _draw_box(self, x: float, y: float, w: float, h: float, title: str, subtitle: str) -> None:
            canvas = self.canv
            canvas.setFillColor(colors.HexColor(LIGHT_BG))
            canvas.setStrokeColor(colors.HexColor(NAVY))
            canvas.setLineWidth(1.1)
            canvas.roundRect(x, y, w, h, 4, fill=1, stroke=1)
            canvas.setFillColor(colors.HexColor(NAVY))
            canvas.setFont("Helvetica-Bold", 7)
            canvas.drawCentredString(x + w / 2, y + h - 14, title)
            canvas.setFillColor(colors.HexColor(SLATE))
            canvas.setFont("Helvetica", 6)
            canvas.drawCentredString(x + w / 2, y + h - 26, subtitle)

        def _draw_arrow_h(self, x1: float, x2: float, y: float) -> None:
            canvas = self.canv
            canvas.setStrokeColor(colors.HexColor(BLUE))
            canvas.setFillColor(colors.HexColor(BLUE))
            canvas.setLineWidth(1.2)
            canvas.line(x1, y, x2 - 4, y)
            canvas.line(x2 - 4, y, x2 - 8, y - 2.5)
            canvas.line(x2 - 4, y, x2 - 8, y + 2.5)

        def draw(self) -> None:
            canvas = self.canv
            canvas.saveState()

            gap = 8
            count = len(FLOW_BOXES)
            box_h = 48
            box_y = (self.height - box_h) / 2
            box_w = (self.width - (count - 1) * gap - 16) / count
            arrow_y = box_y + box_h / 2

            xs = [8 + i * (box_w + gap) for i in range(count)]
            for i, (title, subtitle) in enumerate(FLOW_BOXES):
                self._draw_box(xs[i], box_y, box_w, box_h, title, subtitle)
                if i < count - 1:
                    self._draw_arrow_h(xs[i] + box_w, xs[i + 1], arrow_y)

            canvas.restoreState()

    def draw_header_footer(canvas, doc) -> None:
        canvas.saveState()
        w, h = A4
        if doc.page == 1:
            canvas.setFillColor(colors.HexColor(NAVY))
            canvas.rect(0, h - 3.2 * cm, w, 3.2 * cm, fill=1, stroke=0)
            canvas.setFillColor(colors.white)
            canvas.setFont("Helvetica-Bold", 20)
            canvas.drawString(2 * cm, h - 1.5 * cm, "Ingestify")
            canvas.setFont("Helvetica", 11)
            canvas.drawString(2 * cm, h - 2.2 * cm, "Pub/Sub JSON Export Integration")
            canvas.setFont("Helvetica", 8)
            canvas.setFillColor(colors.HexColor("#bfdbfe"))
            canvas.drawString(2 * cm, h - 2.85 * cm, "For C Vision")
        else:
            canvas.setStrokeColor(colors.HexColor(BORDER))
            canvas.setLineWidth(0.5)
            canvas.line(2 * cm, h - 1.4 * cm, w - 2 * cm, h - 1.4 * cm)
            canvas.setFont("Helvetica-Bold", 9)
            canvas.setFillColor(colors.HexColor(NAVY))
            canvas.drawString(2 * cm, h - 1.1 * cm, "Ingestify — Pub/Sub JSON Export Integration")

        canvas.setFont("Helvetica", 8)
        canvas.setFillColor(colors.HexColor(SLATE))
        canvas.drawRightString(w - 2 * cm, 1.2 * cm, f"Page {doc.page}")
        canvas.restoreState()

    frame = Frame(2 * cm, 2 * cm, A4[0] - 4 * cm, A4[1] - 4.5 * cm, id="normal")
    first_frame = Frame(2 * cm, 2 * cm, A4[0] - 4 * cm, A4[1] - 6.5 * cm, id="first")

    doc = BaseDocTemplate(
        str(output),
        pagesize=A4,
        title="Ingestify Pub/Sub JSON Export Integration",
        author="NDS Ingestify",
    )
    doc.addPageTemplates(
        [
            PageTemplate(id="First", frames=[first_frame], onPage=draw_header_footer),
            PageTemplate(id="Later", frames=[frame], onPage=draw_header_footer),
        ]
    )

    styles = getSampleStyleSheet()
    body = ParagraphStyle(
        "Body",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=10,
        leading=14,
        textColor=colors.HexColor("#334155"),
        spaceAfter=8,
    )
    section = ParagraphStyle(
        "Section",
        parent=styles["Heading2"],
        fontName="Helvetica-Bold",
        fontSize=13,
        textColor=colors.HexColor(NAVY),
        spaceBefore=16,
        spaceAfter=8,
    )
    sub = ParagraphStyle(
        "Sub",
        parent=styles["Heading3"],
        fontName="Helvetica-Bold",
        fontSize=11,
        textColor=colors.HexColor(BLUE),
        spaceBefore=12,
        spaceAfter=6,
    )
    meta = ParagraphStyle(
        "Meta",
        parent=body,
        fontSize=9,
        textColor=colors.HexColor(SLATE),
        backColor=colors.HexColor(LIGHT_BG),
        borderPadding=8,
        spaceAfter=12,
    )
    list_item = ParagraphStyle(
        "ListItem",
        parent=body,
        fontSize=9.5,
        leading=13,
        leftIndent=4,
        spaceAfter=6,
    )

    content_width = A4[0] - 4 * cm
    story: list = []

    story.append(Spacer(1, 0.4 * cm))
    story.append(
        Paragraph(
            "<b>Topic:</b> "
            '<font face="Courier" color="#2563eb">'
            "projects/ndsdatawarehouse/topics/ingestify-trj-webhook-topic</font><br/>"
            "<b>Endpoint:</b> "
            '<font color="#2563eb">https://pubsub.one-nds.net/api/gcs-events/pubsub/push</font> '
            "<i>(configured by NDS — Pub/Sub pushes here)</i>",
            meta,
        )
    )

    story.append(Paragraph("1. Purpose", section))
    story.append(
        Paragraph(
            "This integration allows C Vision to send trajectory JSON export data directly "
            "to NDS through Google Cloud Pub/Sub.",
            body,
        )
    )
    story.append(
        Paragraph(
            "When C Vision publishes a JSON export to the agreed Pub/Sub topic, Ingestify "
            "receives the message, validates the payload, and saves the data to PostgreSQL. "
            "The export is written to <font face='Courier'>dim_job_trans</font> (transaction header), "
            "<font face='Courier'>tbl_job_trans</font> (trajectory records), and "
            "<font face='Courier'>tbl_trans_object</font> (per-object details).",
            body,
        )
    )
    story.append(
        Paragraph(
            "C Vision publishes the <b>complete JSON export document</b> as the Pub/Sub message "
            "payload. The full export is delivered inside "
            "<font face='Courier'>message.data</font> — no separate file upload step is needed "
            "on the C Vision side.",
            body,
        )
    )

    story.append(Paragraph("2. Flow", section))
    story.append(FlowDiagram(content_width))
    story.append(Spacer(1, 10))
    story.append(
        ListFlowable(
            [ListItem(Paragraph(step, list_item)) for step in FLOW_STEPS],
            bulletType="1",
            start="1",
            leftIndent=18,
        )
    )
    story.append(Spacer(1, 8))

    story.append(Paragraph("3. Pub/Sub message format", section))
    story.append(
        Paragraph(
            "C Vision publishes the JSON export to the topic. Pub/Sub wraps it in a push "
            "envelope when delivering to Ingestify.<br/><br/>"
            "<b>What C Vision publishes</b> — the JSON export document (Section 4).<br/>"
            "<b>Push envelope</b> (what Ingestify receives — for reference only):",
            body,
        )
    )
    story.append(CodeBlock(ENVELOPE_JSON, content_width, font_size=8))

    story.append(NextPageTemplate("Later"))
    story.append(PageBreak())
    story.append(Paragraph("4. JSON export payload", section))
    story.append(
        Paragraph(
            "This is the schema we accept — same format provided by C Vision:",
            body,
        )
    )
    story.append(CodeBlock(SAMPLE_PAYLOAD, content_width, font_size=6))

    story.append(Paragraph("Required fields", sub))
    table_data = [
        ["Object", "Required"],
        ["transaction", "transaction_id, project_id, location_id"],
        ["trajectories", "At least 1; each needs transaction_id, trajectory_id"],
        ["chunks", "Optional"],
    ]
    tbl = Table(table_data, colWidths=[4 * cm, content_width - 4 * cm])
    tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor(NAVY)),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 9),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor(LIGHT_BG)]),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor(BORDER)),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 8),
                ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                ("TOPPADDING", (0, 0), (-1, -1), 6),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                ("FONTNAME", (0, 1), (0, -1), "Courier"),
            ]
        )
    )
    story.append(tbl)
    story.append(Spacer(1, 10))

    story.append(Paragraph("Chunked export (multiple messages)", sub))
    story.append(Paragraph("Add to <font face='Courier'>transaction</font>:", body))
    story.append(CodeBlock(CHUNK_FIELDS, content_width, font_size=8))
    story.append(
        Paragraph(
            "Use the same <font face='Courier'>transaction_id</font> across all messages. "
            "Each message contains only a subset of <font face='Courier'>trajectories</font>.",
            body,
        )
    )

    output.parent.mkdir(parents=True, exist_ok=True)
    doc.build(story)
    print(f"Wrote {output}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Generate Pub/Sub integration PDF")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()
    build_pdf(args.output)
