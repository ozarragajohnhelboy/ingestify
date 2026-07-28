from __future__ import annotations

import re
from pathlib import Path

NO_PROJECT_ID = "NO_PROJ_ID"

_TRJ_CODE_RE = re.compile(r"(?P<year>\d{4})-?\d{2}-?\d{2}[_-](?P<code>\d{6})")
_PROJECT_CODE_RE = re.compile(
    r"(?P<yy>\d{2})-(?P<code>[A-Za-z0-9]{6,})(?:-(?P<zone>[A-Za-z0-9]{1,4}))?",
    re.IGNORECASE,
)
_DATETIME_TRJ_FILENAME_RE = re.compile(
    r"^\d{8}_\d{6}",
)
_CSV_TOTALS_RE = re.compile(
    r"(?P<yy>\d{2})-(?P<code>[A-Za-z0-9]{6,}).*?(?:Totals|Total)[-_\s]*(?P<zone>[A-Za-z0-9]{1,4})",
    re.IGNORECASE,
)


def parse_project_code(value: str | None) -> str | None:
    if not value:
        return None
    text = str(value).strip()
    if not text:
        return None
    if text.upper() == NO_PROJECT_ID:
        return NO_PROJECT_ID
    name = Path(text).name

    project_match = _PROJECT_CODE_RE.search(text)
    if project_match:
        return f"{project_match.group('yy')}-{project_match.group('code').upper()}"

    project_match = _PROJECT_CODE_RE.search(name)
    if project_match:
        return f"{project_match.group('yy')}-{project_match.group('code').upper()}"

    core = name
    if core.lower().endswith(".trj"):
        core = core[:-4]
    if _DATETIME_TRJ_FILENAME_RE.match(core):
        return None

    trj_match = _TRJ_CODE_RE.search(name)
    if trj_match:
        return f"{trj_match.group('year')[-2:]}-{trj_match.group('code')}"

    text = text.replace("\\", "/")
    legacy = re.search(r"\b\d{2}-[A-Za-z0-9]{6,}\b", text, re.IGNORECASE)
    if legacy:
        yy, code = legacy.group(0).split("-", 1)
        return f"{yy}-{code.upper()}"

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


def parse_zone_code(value: str | None) -> str | None:
    if not value:
        return None
    name = Path(str(value)).name

    csv_match = _CSV_TOTALS_RE.search(name)
    if csv_match:
        return csv_match.group("zone").zfill(3)

    project_match = _PROJECT_CODE_RE.search(name)
    if project_match and project_match.group("zone"):
        return project_match.group("zone").zfill(3)

    return None


def project_name_from_input(value: str | None, fallback_code: str | None = None) -> str | None:
    if value:
        text = str(value).strip().strip("/")
        if text:
            return Path(text).name or text
    return fallback_code
