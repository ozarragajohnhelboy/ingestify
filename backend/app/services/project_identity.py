from __future__ import annotations

import re
from pathlib import Path


_TRJ_CODE_RE = re.compile(r"(?P<year>\d{4})-?\d{2}-?\d{2}[_-](?P<code>\d{6})")
_PROJECT_CODE_RE = re.compile(r"(?P<yy>\d{2})-(?P<code>\d{6})(?:-(?P<zone>\d{1,4}))?")
_DATETIME_TRJ_FILENAME_RE = re.compile(
    # Common trajectory object stem: YYYYMMDD_HHmmss… (optional letter suffix / extra ext)
    r"^\d{8}_\d{6}",
)
_CSV_TOTALS_RE = re.compile(r"(?P<yy>\d{2})-(?P<code>\d{6}).*?(?:Totals|Total)[-_\s]*(?P<zone>\d{1,4})", re.IGNORECASE)


def parse_project_code(value: str | None) -> str | None:
    if not value:
        return None
    text = str(value).strip()
    name = Path(text).name

    # Prefer canonical folder-style codes embedded in full object paths first
    # (e.g. moved-from-storage/26-360050/... ) so trajectory filenames like
    # 20260314_060153B.mp4.trj are not mistaken for project IDs (would yield 26-060153).
    project_match = _PROJECT_CODE_RE.search(text)
    if project_match:
        return f"{project_match.group('yy')}-{project_match.group('code')}"

    project_match = _PROJECT_CODE_RE.search(name)
    if project_match:
        return f"{project_match.group('yy')}-{project_match.group('code')}"

    core = name
    if core.lower().endswith(".trj"):
        core = core[:-4]
    if _DATETIME_TRJ_FILENAME_RE.match(core):
        # YYYYMMDD_HHmmss-style trajectory object name — not a project-code carrier.
        return None

    trj_match = _TRJ_CODE_RE.search(name)
    if trj_match:
        return f"{trj_match.group('year')[-2:]}-{trj_match.group('code')}"

    return None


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
