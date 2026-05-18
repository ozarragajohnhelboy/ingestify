from __future__ import annotations

import re

_PROJECT_CODE_RE = re.compile(r"\b\d{2}-\d{6}\b")


def parse_project_code(value) -> str | None:
    if value is None:
        text = ""
    elif isinstance(value, bytes):
        text = value.decode("utf-8", errors="replace")
    else:
        text = str(value)
    text = text.replace("\\", "/")
    match = _PROJECT_CODE_RE.search(text)
    if match:
        return match.group(0)
    cleaned = text.strip().strip("/")
    if not cleaned:
        return None
    parts = [part for part in cleaned.split("/") if part]
    if not parts:
        return None
    first = parts[0]
    stem = first.rsplit(".", 1)[0]
    first_token = stem.split()[0] if stem else ""
    if first_token.isdigit():
        return str(int(first_token))
    if stem.isdigit():
        return str(int(stem))
    if first.isdigit():
        return str(int(first))
    return first
