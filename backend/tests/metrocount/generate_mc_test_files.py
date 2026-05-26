#!/usr/bin/env python3
"""
MetroCount Test File Generator
================================
Generates synthetic MetroCount class (.txt/.prn) and volume (.txt) test files
covering every criterion in the pre-upload and post-upload validation checklist.

Supports all three observed MetroCount formats:
  - FHWA Class (*BEGIN/*END format)
  - MetroCount Volume (Event List Report format)
  - Peek (.prn legacy two-direction volume format)

Usage:
    python generate_mc_test_files.py

Output:
    mc_test_output/
        00_valid_baseline/
        01_pre_upload_blocking/
        02_class_source_errors/
        03_class_source_warnings/
        04_volume_source_errors/
        05_volume_source_warnings/
        manifest.json
        README.txt
"""

import json
import random
from dataclasses import dataclass, field, asdict
from datetime import datetime, timedelta
from pathlib import Path
from typing import Optional

random.seed(42)  # reproducible random data

OUT = Path("\Documents\Tube Count")

CATEGORIES = [
    "00_valid_baseline",
    "01_pre_upload_blocking",
    "02_class_source_errors",
    "03_class_source_warnings",
    "04_volume_source_errors",
    "05_volume_source_warnings",
]

OUTCOMES = {
    "pass":              "✅ PASS          — no issues expected",
    "pre_upload_fail":   "🔴 PRE-UPLOAD FAIL — upload should be blocked",
    "post_error":        "🟠 POST-UPLOAD ERROR — error in validation report",
    "post_warning":      "🟡 POST-UPLOAD WARNING — warning in validation report",
}


@dataclass
class TC:
    category: str
    filename: str
    description: str
    expected: str
    check: str
    content: object = field(repr=False)
    binary: bool = False


ALL: list[TC] = []


# ══════════════════════════════════════════════════════════════════════════════
#  FHWA CLASS FORMAT HELPERS  (*BEGIN / *CLASS / rows / *END)
# ══════════════════════════════════════════════════════════════════════════════

_CLS_COL = "*CLASS         01   02   03   04   05   06   07   08   09   10   11   12   13"


def _begin(site: str, interval: int = 60, speed: float = 5.3, dirs: int = 2) -> str:
    return f"*BEGIN 66 01 {site} {interval:04d} 0 {speed} 0 {dirs}"


def _end(site: str, interval: int = 60, speed: float = 5.3, dirs: int = 2) -> str:
    return f"*END   66 01 {site} {interval:04d} 0 {speed} 0 {dirs}"


def _rand_class_counts() -> list[int]:
    """Realistic randomised FHWA class counts (class 1-13)."""
    c = [0] * 13
    c[1] = random.randint(20, 300)   # passenger cars dominate
    c[2] = random.randint(0, 50)
    c[3] = random.randint(0, 10)
    c[4] = random.randint(0, 15)
    c[5] = random.randint(0, 8)
    return c


def _class_data_row(date6: str, hour4: int, direction: int,
                    counts: Optional[list] = None) -> str:
    if counts is None:
        counts = _rand_class_counts()
    return f"{date6} {hour4:04d} {direction} {' '.join(f'{c:04d}' for c in counts)}"


def _build_class_file(
    site: str,
    date6: str,
    directions: tuple = (1, 2),
    hours: Optional[list] = None,
    extra_rows: Optional[list[str]] = None,
    include_begin: bool = True,
    include_end: bool = True,
    include_col_headers: bool = True,
    end_site_override: Optional[str] = None,
) -> str:
    if hours is None:
        hours = list(range(100, 2500, 100))  # 0100..2400
    lines = []
    if include_begin:
        lines.append(_begin(site))
    if include_col_headers:
        lines.append(_CLS_COL)
    for h in hours:
        for d in directions:
            lines.append(_class_data_row(date6, h, d))
    if extra_rows:
        lines.extend(extra_rows)
    if include_col_headers:
        lines.append(_CLS_COL)
    if include_end:
        lines.append(_end(end_site_override or site))
    return "\n".join(lines) + "\n"


# ══════════════════════════════════════════════════════════════════════════════
#  METACOUNT VOLUME (EVENT LIST) FORMAT HELPERS
# ══════════════════════════════════════════════════════════════════════════════

# Direction codes as seen in real files
DIR_CODES = {1: "North bound", 2: "East bound", 3: "South bound", 4: "West bound"}


def _vol_meta_block(
    site_id: str,
    site_name: str,
    dir_code: int,
    dir_name: str,
    survey_start: str,
    survey_end: str,
    filter_start: str,
    filter_end: str,
    include_mc_hdr: bool = True,
    include_el_hdr: bool = True,
    include_site: bool = True,
    include_input_a: bool = True,
    include_survey: bool = True,
) -> str:
    lines = []
    if include_mc_hdr:
        lines += ["", "MetroCount Traffic Executive"]
    if include_el_hdr:
        lines.append("Event List Report")
    lines += [
        "",
        "EventList-1234 -- English (ENU)",
        "",
        "Datasets: ",
    ]
    if include_site:
        lines.append(f"Site:\t[{site_id}] {site_name}")
    lines.append("Attribute:\tABCD1234")
    if include_input_a:
        lines.append(
            f"Input A:\t{dir_code} - {dir_name}, A trigger first."
            " - Lane= 1, Added to totals. (/2.000)"
        )
    lines.append("Input B:\t0 - Unused or unknown. - Lane= 0, Added to totals. (/2.000)")
    if include_survey:
        lines.append(f"Survey Duration:\t{survey_start} => {survey_end},")
    lines += [
        "Zone:\t",
        f"File:\t{site_id} 0 test.EC0 (Plus )",
        "Identifier:\tABCD1234 MC5900-X13 (c)MetroCount 09Nov16  ",
        "Algorithm:\tEvent Count (v5.08)",
        "Data type:\tAxle sensors - Paired (Class/Speed/Count)",
        "",
        "Profile:",
        f"Filter time:\t{filter_start} => {filter_end} (1)",
        "Separation:\tGapX > 0 sec",
        "Name:\tDefault Profile",
        "Scheme:\tCount events divided by setup divisor",
        "Units:\tNon metric (ft, mi, ft/s, mph, lb, ton)",
        "",
        "",
        "Column Legend: Date,Time,A,B",
        "",
    ]
    return "\n".join(lines) + "\n"


def _vol_data_rows(date_iso: str,
                   counts: Optional[dict] = None) -> tuple[str, float]:
    """Returns (rows_str, total_divided_by_2)."""
    dt = datetime.strptime(date_iso, "%Y-%m-%d")
    lines = [f"* {dt.strftime('%A, %B %d, %Y')}"]
    total = 0
    for h in range(24):
        c = counts.get(h, random.randint(0, 60)) if counts else random.randint(0, 60)
        total += c
        lines.append(f"{date_iso},{h:02d}:00,{c:8d},       0")
    return "\n".join(lines) + "\n", total / 2


def _vol_footer(events_in: float, events_total: float) -> str:
    pct = (events_in / events_total * 100) if events_total > 0 else 0.0
    return f"\nIn profile:\tEvents = {events_in:.2f} / {events_total:.2f} ({pct:.2f}%)\n"


def _build_volume_file(
    site_id: str,
    date_iso: str,
    dir_code: int = 1,
    dir_name: Optional[str] = None,
) -> str:
    if dir_name is None:
        dir_name = DIR_CODES.get(dir_code, "Unknown bound")
    dt = datetime.strptime(date_iso, "%Y-%m-%d")
    prev = (dt - timedelta(days=1)).strftime("%A, %B %d, %Y")
    nxt = (dt + timedelta(days=1)).strftime("%A, %B %d, %Y")
    hdr = _vol_meta_block(
        site_id, "TEST ROAD", dir_code, dir_name,
        f"14:00 {prev}", f"9:00 {nxt}",
        f"0:00 {dt.strftime('%A, %B %d, %Y')}",
        f"0:00 {nxt}",
    )
    rows, total = _vol_data_rows(date_iso)
    return hdr + rows + _vol_footer(total, total)


# ══════════════════════════════════════════════════════════════════════════════
#  PEEK (.PRN) FORMAT HELPERS  (legacy two-direction volume)
# ══════════════════════════════════════════════════════════════════════════════
# Header format: SITELABEL IDENTIFIER FIELD1 FIELD2 MMDDYY 2400 MMDDYY 0060 02 2 ...
# Data rows:     01 01 2 HHMM COUNT_DIR1 COUNT_DIR2

def _build_prn_file(site_label: str, date_mmddyy: str) -> str:
    lines = []
    lines.append(
        f"{site_label}.ew.sa.pd va39xmfx0000 01 0000 {date_mmddyy} 2400 "
        f"{date_mmddyy} 0060 02 2 100    54   210          "
    )
    lines.append("0000 0000 0000 0000 0000 0000 0000 0000 0000 24000000")
    lines.append("'                    '                    'test road")
    lines.append("01 02        0001 0002")
    lines.append("00 00")
    lines.append("00 00")
    for hour in range(100, 2500, 100):
        c1 = random.randint(0, 150)
        c2 = random.randint(0, 150)
        lines.append(f"01 01 2 {hour:04d} {c1:04d} {c2:04d}")
    return "\n".join(lines) + "\n"


# ══════════════════════════════════════════════════════════════════════════════
#  CATEGORY 0 — VALID BASELINES
# ══════════════════════════════════════════════════════════════════════════════

def gen_baselines():
    # --- FHWA Class ---
    for suffix, site in [("_EB", "00012345"), ("_WB", "00012345"),
                          ("_NB", "00067890"), ("_SB", "00067890")]:
        ALL.append(TC(
            "00_valid_baseline",
            f"{site}{suffix}.txt",
            f"Valid FHWA class file — {suffix.strip('_')} direction, full 24 h",
            "pass",
            "Baseline: valid class file",
            _build_class_file(site, "251118"),
        ))

    # Class file with .prn extension (same *BEGIN format, different ext)
    ALL.append(TC(
        "00_valid_baseline",
        "00099001_NB.prn",
        "Valid FHWA class file with .prn extension",
        "pass",
        "Baseline: valid class .prn extension accepted",
        _build_class_file("00099001", "260330"),
    ))

    # --- MetroCount Volume ---
    for dir_code, suffix in [(1, "_NB"), (3, "_SB"), (2, "_EB"), (4, "_WB")]:
        ALL.append(TC(
            "00_valid_baseline",
            f"VOL_55555{suffix}.txt",
            f"Valid MetroCount volume file — {suffix.strip('_')} direction",
            "pass",
            "Baseline: valid volume file",
            _build_volume_file("55555", "2026-03-30", dir_code),
        ))

    # --- Peek (.prn) legacy format ---
    ALL.append(TC(
        "00_valid_baseline",
        "00018040_valid.prn",
        "Valid Peek legacy .prn two-direction volume file",
        "pass",
        "Baseline: valid Peek .prn format",
        _build_prn_file("040", "102725"),
    ))


# ══════════════════════════════════════════════════════════════════════════════
#  CATEGORY 1 — PRE-UPLOAD BLOCKING
# ══════════════════════════════════════════════════════════════════════════════

def gen_pre_upload_blocking():

    # 1a. Empty file
    ALL.append(TC(
        "01_pre_upload_blocking", "empty_file.txt",
        "Completely empty file (0 bytes)",
        "pre_upload_fail",
        "Empty file fails pre-validation",
        "",
    ))

    # 1b. Wrong extension (.csv)
    ALL.append(TC(
        "01_pre_upload_blocking", "wrong_extension.csv",
        "Valid class content but saved with .csv extension",
        "pre_upload_fail",
        "File extension not .txt or .prn fails pre-validation",
        _build_class_file("00012345", "251118"),
    ))

    # 1c. Binary / corrupt content
    ALL.append(TC(
        "01_pre_upload_blocking", "binary_corrupt.txt",
        "File containing raw binary / corrupt bytes",
        "pre_upload_fail",
        "Binary/corrupt content fails pre-validation",
        bytes([0x00, 0xFF, 0xFE, 0x80, 0x7F, 0x01, 0xAB, 0xCD] * 64),
        binary=True,
    ))

    # 1d. Non-UTF-8 encoding (Latin-1 with high bytes)
    latin1_bytes = (
        "MetroCount Traffic Executive\nEvent List Report\n"
        "Données trafic: résumé horaire\n"
    ).encode("latin-1")
    ALL.append(TC(
        "01_pre_upload_blocking", "non_utf8_encoding.txt",
        "File encoded in Latin-1 with non-ASCII byte sequences",
        "pre_upload_fail",
        "Non-UTF-8 or non-ASCII-readable text fails pre-validation",
        latin1_bytes,
        binary=True,
    ))

    # 1e. Unrecognised / unknown MetroCount pattern
    ALL.append(TC(
        "01_pre_upload_blocking", "unknown_format.txt",
        "Plain text file with no MetroCount class or volume markers",
        "pre_upload_fail",
        "Unknown MetroCount pattern (cannot detect class or volume) fails pre-validation",
        (
            "Site Survey Export\n"
            "Column1,Column2,Column3\n"
            "Value1,Value2,Value3\n"
            "This file has nothing to do with traffic counting.\n"
        ),
    ))

    # 1f. Class file — valid structure but ZERO data rows
    ALL.append(TC(
        "01_pre_upload_blocking", "00011111_EB.txt",
        "Class file with proper header/footer but absolutely no data rows",
        "pre_upload_fail",
        "Parsed file with zero source rows fails pre-validation",
        "\n".join([_begin("00011111"), _CLS_COL, _CLS_COL, _end("00011111")]) + "\n",
    ))

    # 1g. Volume file — valid header but zero data rows
    dt = datetime(2026, 3, 30)
    nxt = (dt + timedelta(days=1)).strftime("%A, %B %d, %Y")
    hdr_only = _vol_meta_block(
        "55000", "TEST ROAD", 1, "North bound",
        f"14:00 {(dt - timedelta(days=1)).strftime('%A, %B %d, %Y')}",
        f"9:00 {nxt}",
        f"0:00 {dt.strftime('%A, %B %d, %Y')}",
        f"0:00 {nxt}",
    )
    ALL.append(TC(
        "01_pre_upload_blocking", "VOL_55000_NB_zero_rows.txt",
        "Volume file with full header but no hourly data rows at all",
        "pre_upload_fail",
        "Parsed file with zero source rows fails pre-validation",
        hdr_only + "\nIn profile:\tEvents = 0.00 / 0.00 (0.00%)\n",
    ))

    # 1h. Class file — row with invalid timestamp (hour 9999)
    lines = [_begin("00022222"), _CLS_COL]
    for h in range(100, 900, 100):
        for d in [1, 2]:
            lines.append(_class_data_row("251118", h, d))
    lines.append(
        "251118 9999 1 0000 0050 0010 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000"
    )
    for h in range(1000, 2500, 100):
        for d in [1, 2]:
            lines.append(_class_data_row("251118", h, d))
    lines += [_CLS_COL, _end("00022222")]
    ALL.append(TC(
        "01_pre_upload_blocking", "00022222_EB.txt",
        "Class file with an invalid hour value (9999) in one row",
        "pre_upload_fail",
        "Any row with missing or invalid timestamp fails pre-validation",
        "\n".join(lines) + "\n",
    ))

    # 1i. Class file — duplicate timestamp + direction key
    lines = [_begin("00033333"), _CLS_COL]
    for h in range(100, 2500, 100):
        for d in [1, 2]:
            lines.append(_class_data_row("251118", h, d))
    lines.append(_class_data_row("251118", 800, 1))  # 0800 dir=1 already exists
    lines += [_CLS_COL, _end("00033333")]
    ALL.append(TC(
        "01_pre_upload_blocking", "00033333_EB.txt",
        "Class file where timestamp 0800 + direction 1 appears twice",
        "pre_upload_fail",
        "Duplicate timestamps fail pre-validation — class key is timestamp + direction",
        "\n".join(lines) + "\n",
    ))

    # 1j. Volume file — duplicate timestamp key
    dt_str = "2025-11-18"
    dt = datetime.strptime(dt_str, "%Y-%m-%d")
    prev = (dt - timedelta(days=1)).strftime("%A, %B %d, %Y")
    nxt = (dt + timedelta(days=1)).strftime("%A, %B %d, %Y")
    hdr = _vol_meta_block(
        "66000", "TEST ROAD", 1, "North bound",
        f"14:00 {prev}", f"9:00 {nxt}",
        f"0:00 {dt.strftime('%A, %B %d, %Y')}", f"0:00 {nxt}",
    )
    rows_str = f"* {dt.strftime('%A, %B %d, %Y')}\n"
    for h in range(24):
        rows_str += f"{dt_str},{h:02d}:00,{random.randint(5, 50):8d},       0\n"
    rows_str += f"{dt_str},08:00,      25,       0\n"  # duplicate 08:00
    ALL.append(TC(
        "01_pre_upload_blocking", "VOL_66000_NB_dup_ts.txt",
        "Volume file where 08:00 appears twice",
        "pre_upload_fail",
        "Duplicate timestamps fail pre-validation — volume key is timestamp only",
        hdr + rows_str + _vol_footer(300, 300),
    ))

    # 1k. Class file — no bound in filename (no EB/WB/NB/SB suffix)
    ALL.append(TC(
        "01_pre_upload_blocking", "00044444.txt",
        "Class file with no directional suffix in filename (no _EB/_WB/_NB/_SB)",
        "pre_upload_fail",
        "Class file without bound in filename requires movement mapping selection; "
        "upload disabled until all required class mappings are chosen",
        _build_class_file("00044444", "251118"),
    ))

    # 1l. Row with null-like / missing count values (fewer columns than expected)
    lines = [_begin("00055000"), _CLS_COL]
    for h in range(100, 2500, 100):
        for d in [1, 2]:
            if h == 1100 and d == 1:
                # Only 5 count columns instead of 13 — null/missing counts
                lines.append(f"251118 {h:04d} {d} 0000 0150 0025")
            else:
                lines.append(_class_data_row("251118", h, d))
    lines += [_CLS_COL, _end("00055000")]
    ALL.append(TC(
        "01_pre_upload_blocking", "00055000_EB.txt",
        "Class file with a row that has only 3 count columns (missing/null counts at 1100 dir=1)",
        "pre_upload_fail",
        "Any normalized row with null count_value fails pre-validation",
        "\n".join(lines) + "\n",
    ))


# ══════════════════════════════════════════════════════════════════════════════
#  CATEGORY 2 — CLASS SOURCE ERRORS  (post-upload)
# ══════════════════════════════════════════════════════════════════════════════

def gen_class_errors():
    site = "00077777"
    date6 = "251118"

    # 2a. Missing *BEGIN header
    lines = [_CLS_COL]
    for h in range(100, 2500, 100):
        for d in [1, 2]:
            lines.append(_class_data_row(date6, h, d))
    lines += [_CLS_COL, _end(site)]
    ALL.append(TC(
        "02_class_source_errors", f"{site}_EB_no_begin.txt",
        "Class file with the *BEGIN header line removed entirely",
        "post_error", "Missing BEGIN header",
        "\n".join(lines) + "\n",
    ))

    # 2b. Missing *CLASS header lines
    lines = [_begin(site)]
    for h in range(100, 2500, 100):
        for d in [1, 2]:
            lines.append(_class_data_row(date6, h, d))
    lines.append(_end(site))
    ALL.append(TC(
        "02_class_source_errors", f"{site}_EB_no_class_hdr.txt",
        "Class file with both *CLASS column-header lines removed",
        "post_error", "Missing CLASS header line",
        "\n".join(lines) + "\n",
    ))

    # 2c. Missing *END footer
    lines = [_begin(site), _CLS_COL]
    for h in range(100, 2500, 100):
        for d in [1, 2]:
            lines.append(_class_data_row(date6, h, d))
    lines.append(_CLS_COL)
    ALL.append(TC(
        "02_class_source_errors", f"{site}_EB_no_end.txt",
        "Class file with the *END footer line removed",
        "post_error", "Missing END line",
        "\n".join(lines) + "\n",
    ))

    # 2d. *END footer site-ID mismatch
    ALL.append(TC(
        "02_class_source_errors", f"{site}_EB_end_mismatch.txt",
        "Class file where *END site ID (99999999) does not match *BEGIN site ID",
        "post_error", "END footer mismatch with BEGIN header",
        _build_class_file(site, date6, end_site_override="99999999"),
    ))

    # 2e. Header site-ID mismatch with filename
    ALL.append(TC(
        "02_class_source_errors", f"{site}_EB_siteid_mismatch.txt",
        "Class file where header site ID (00099999) does not match filename site ID (00077777)",
        "post_error", "Header site ID mismatch with filename site ID",
        _build_class_file("00099999", date6),  # header says 00099999, filename says 00077777
    ))

    # 2f. Duplicate row (same date / time / direction)
    lines = [_begin(site), _CLS_COL]
    for h in range(100, 2500, 100):
        for d in [1, 2]:
            lines.append(_class_data_row(date6, h, d))
    lines.append(_class_data_row(date6, 1200, 2))  # 1200 dir=2 is a duplicate
    lines += [_CLS_COL, _end(site)]
    ALL.append(TC(
        "02_class_source_errors", f"{site}_EB_dup_row.txt",
        "Class file with hour 1200 direction 2 appearing twice",
        "post_error", "Duplicate class row for same date/time/direction",
        "\n".join(lines) + "\n",
    ))

    # 2g. Invalid date/time row format
    lines = [_begin(site), _CLS_COL]
    for h in range(100, 2500, 100):
        for d in [1, 2]:
            if h == 900 and d == 1:
                lines.append(
                    "BADDATE 0900 1 0000 0050 0010 0000 0000 0000 0000 0000 0000 0000 0000 0000 0000"
                )
            else:
                lines.append(_class_data_row(date6, h, d))
    lines += [_CLS_COL, _end(site)]
    ALL.append(TC(
        "02_class_source_errors", f"{site}_EB_bad_datetime.txt",
        "Class file with malformed date field 'BADDATE' at hour 0900 dir 1",
        "post_error", "Invalid class date/time row",
        "\n".join(lines) + "\n",
    ))

    # 2h. Negative class counts
    lines = [_begin(site), _CLS_COL]
    for h in range(100, 2500, 100):
        for d in [1, 2]:
            if h == 1500 and d == 1:
                counts = _rand_class_counts()
                counts[1] = -50
                lines.append(_class_data_row(date6, h, d, counts))
            else:
                lines.append(_class_data_row(date6, h, d))
    lines += [_CLS_COL, _end(site)]
    ALL.append(TC(
        "02_class_source_errors", f"{site}_EB_negative_counts.txt",
        "Class file with a negative count value (-50) in class 2 at hour 1500 dir 1",
        "post_error", "Negative class counts",
        "\n".join(lines) + "\n",
    ))

    # 2i. 4-digit zero-padding violation  (000 instead of 0000)
    lines = [_begin(site), _CLS_COL]
    for h in range(100, 2500, 100):
        for d in [1, 2]:
            if h == 1000 and d == 2:
                counts = [0, 150, 25, 0, 5, 0, 0, 0, 0, 0, 0, 0, 0]
                parts = [f"{c:04d}" for c in counts]
                parts[3] = "000"   # class 4: 3-digit instead of 4-digit zero
                lines.append(f"{date6} {1000:04d} {d} {' '.join(parts)}")
            else:
                lines.append(_class_data_row(date6, h, d))
    lines += [_CLS_COL, _end(site)]
    ALL.append(TC(
        "02_class_source_errors", f"{site}_EB_bad_padding.txt",
        "Class file with 3-digit padding '000' (should be '0000') at hour 1000 dir 2 class 4",
        "post_error", "4-digit zero-padding rule violation in class count cells",
        "\n".join(lines) + "\n",
    ))

    # 2j. Non-numeric count cell (symbol / text in count column)
    lines = [_begin(site), _CLS_COL]
    for h in range(100, 2500, 100):
        for d in [1, 2]:
            if h == 1700 and d == 1:
                lines.append(
                    f"{date6} {1700:04d} {d} 0000 0150 ABCD 0000 0005 0000 0000 0000 0000 0000 0000 0000 0000"
                )
            else:
                lines.append(_class_data_row(date6, h, d))
    lines += [_CLS_COL, _end(site)]
    ALL.append(TC(
        "02_class_source_errors", f"{site}_EB_nonnumeric.txt",
        "Class file with non-numeric count cell 'ABCD' at hour 1700 dir 1 class 3",
        "post_error", "Non-numeric, symbol, null-like, or malformed class count rows",
        "\n".join(lines) + "\n",
    ))


# ══════════════════════════════════════════════════════════════════════════════
#  CATEGORY 3 — CLASS SOURCE WARNINGS  (post-upload)
# ══════════════════════════════════════════════════════════════════════════════

def gen_class_warnings():
    site = "00088888"
    date6 = "251118"

    # 3a. Not chronological rows
    hours = list(range(100, 2500, 100))
    shuffled = hours[:]
    random.shuffle(shuffled)
    lines = [_begin(site), _CLS_COL]
    for h in shuffled:
        for d in [1, 2]:
            lines.append(_class_data_row(date6, h, d))
    lines += [_CLS_COL, _end(site)]
    ALL.append(TC(
        "03_class_source_warnings", f"{site}_EB_not_chronological.txt",
        "Class file with hourly rows written in a shuffled / non-chronological order",
        "post_warning", "Not chronological rows warning",
        "\n".join(lines) + "\n",
    ))

    # 3b. Unexpected interval gap (skip hours 1000-1300)
    lines = [_begin(site), _CLS_COL]
    for h in range(100, 2500, 100):
        if 1000 <= h <= 1300:
            continue   # 4-hour gap
        for d in [1, 2]:
            lines.append(_class_data_row(date6, h, d))
    lines += [_CLS_COL, _end(site)]
    ALL.append(TC(
        "03_class_source_warnings", f"{site}_EB_interval_gap.txt",
        "Class file missing hours 1000-1300 — creates a 4-hour gap in the series",
        "post_warning", "Unexpected interval gap warning with minutes and timestamps",
        "\n".join(lines) + "\n",
    ))

    # 3c. Missing one direction at a specific hour
    lines = [_begin(site), _CLS_COL]
    for h in range(100, 2500, 100):
        for d in [1, 2]:
            if h == 1400 and d == 2:
                continue   # direction 2 absent at 14:00
            lines.append(_class_data_row(date6, h, d))
    lines += [_CLS_COL, _end(site)]
    ALL.append(TC(
        "03_class_source_warnings", f"{site}_EB_missing_one_dir.txt",
        "Class file with direction 2 completely absent at hour 1400",
        "post_warning", "Missing one direction at an hour warning",
        "\n".join(lines) + "\n",
    ))

    # 3d. Spans more than two calendar dates
    lines = [_begin(site), _CLS_COL]
    for date6_x in ["251117", "251118", "251119"]:  # three different dates
        for h in range(100, 2500, 100):
            for d in [1, 2]:
                lines.append(_class_data_row(date6_x, h, d))
    lines += [_CLS_COL, _end(site)]
    ALL.append(TC(
        "03_class_source_warnings", f"{site}_EB_spans_3_dates.txt",
        "Class file containing rows across three dates: Nov 17, 18, and 19 2025",
        "post_warning", "Spans more than two dates warning",
        "\n".join(lines) + "\n",
    ))

    # 3e. Hourly directional total over threshold (absurdly high)
    lines = [_begin(site), _CLS_COL]
    for h in range(100, 2500, 100):
        for d in [1, 2]:
            if h == 1700:
                counts = [0, 5000, 500, 100, 200, 50, 10, 5, 2, 1, 0, 0, 0]
            else:
                counts = None
            lines.append(_class_data_row(date6, h, d, counts))
    lines += [_CLS_COL, _end(site)]
    ALL.append(TC(
        "03_class_source_warnings", f"{site}_EB_high_volume.txt",
        "Class file with an unrealistically high hourly total (5000+ vehicles) at hour 1700",
        "post_warning", "Hourly directional total over threshold warning",
        "\n".join(lines) + "\n",
    ))


# ══════════════════════════════════════════════════════════════════════════════
#  CATEGORY 4 — VOLUME SOURCE ERRORS  (post-upload)
# ══════════════════════════════════════════════════════════════════════════════

def gen_volume_errors():
    date_iso = "2025-11-18"
    dt = datetime.strptime(date_iso, "%Y-%m-%d")
    prev = (dt - timedelta(days=1)).strftime("%A, %B %d, %Y")
    nxt  = (dt + timedelta(days=1)).strftime("%A, %B %d, %Y")
    fs   = f"0:00 {dt.strftime('%A, %B %d, %Y')}"
    fe   = f"0:00 {nxt}"

    def _hdr(site, **kw):
        return _vol_meta_block(
            site, "TEST RD", 1, "North bound",
            f"14:00 {prev}", f"9:00 {nxt}", fs, fe, **kw
        )

    def _fresh_rows():
        return _vol_data_rows(date_iso)

    # 4a. Missing MetroCount Traffic Executive header
    rows, t = _fresh_rows()
    ALL.append(TC(
        "04_volume_source_errors", "VOL_70001_NB_no_mc_hdr.txt",
        "Volume file missing the 'MetroCount Traffic Executive' top-line header",
        "post_error", "Missing MetroCount Traffic Executive header",
        _hdr("70001", include_mc_hdr=False) + rows + _vol_footer(t, t),
    ))

    # 4b. Missing Event List Report header
    rows, t = _fresh_rows()
    ALL.append(TC(
        "04_volume_source_errors", "VOL_70002_NB_no_el_hdr.txt",
        "Volume file missing the 'Event List Report' second header line",
        "post_error", "Missing Event List Report header",
        _hdr("70002", include_el_hdr=False) + rows + _vol_footer(t, t),
    ))

    # 4c. Completely unparseable data rows
    garbled = (
        f"* {dt.strftime('%A, %B %d, %Y')}\n"
        "NOT A VALID ROW AT ALL\n"
        "COLUMN | DATA | GARBAGE\n"
        "???,???,???,???\n"
    )
    ALL.append(TC(
        "04_volume_source_errors", "VOL_70003_NB_unparseable.txt",
        "Volume file where all data rows are completely garbled / unparseable",
        "post_error", "Unable to parse volume rows",
        _hdr("70003") + garbled,
    ))

    # 4d. Missing Site: header
    rows, t = _fresh_rows()
    ALL.append(TC(
        "04_volume_source_errors", "VOL_70004_NB_no_site.txt",
        "Volume file with the 'Site:' metadata line removed",
        "post_error", "Missing Site header",
        _hdr("70004", include_site=False) + rows + _vol_footer(t, t),
    ))

    # 4e. Missing Input A: line
    rows, t = _fresh_rows()
    ALL.append(TC(
        "04_volume_source_errors", "VOL_70005_NB_no_input_a.txt",
        "Volume file with the 'Input A:' direction line removed",
        "post_error", "Missing Input A line",
        _hdr("70005", include_input_a=False) + rows + _vol_footer(t, t),
    ))

    # 4f. Invalid date in a data row
    rows_str = f"* {dt.strftime('%A, %B %d, %Y')}\n"
    for h in range(24):
        date_part = "INVALID-DATE" if h == 10 else date_iso
        rows_str += f"{date_part},{h:02d}:00,{random.randint(5,50):8d},       0\n"
    ALL.append(TC(
        "04_volume_source_errors", "VOL_70006_NB_invalid_ts.txt",
        "Volume file with 'INVALID-DATE' as the date value at row 10:00",
        "post_error", "Invalid timestamp row",
        _hdr("70006") + rows_str + _vol_footer(200, 200),
    ))

    # 4g. Timestamp not on the hour (12:30)
    rows_str = f"* {dt.strftime('%A, %B %d, %Y')}\n"
    for h in range(24):
        time_part = "12:30" if h == 12 else f"{h:02d}:00"
        rows_str += f"{date_iso},{time_part},{random.randint(5,50):8d},       0\n"
    ALL.append(TC(
        "04_volume_source_errors", "VOL_70007_NB_not_on_hour.txt",
        "Volume file with a timestamp at 12:30 (should be on the hour: 12:00)",
        "post_error", "Timestamp not on the hour",
        _hdr("70007") + rows_str + _vol_footer(200, 200),
    ))

    # 4h. Duplicate timestamp
    rows_str = f"* {dt.strftime('%A, %B %d, %Y')}\n"
    for h in range(24):
        rows_str += f"{date_iso},{h:02d}:00,{random.randint(5,50):8d},       0\n"
    rows_str += f"{date_iso},09:00,      15,       0\n"  # second 09:00
    ALL.append(TC(
        "04_volume_source_errors", "VOL_70008_NB_dup_ts.txt",
        "Volume file where timestamp 09:00 appears twice",
        "post_error", "Duplicate timestamp",
        _hdr("70008") + rows_str + _vol_footer(200, 200),
    ))

    # 4i. Negative counts
    rows_str = f"* {dt.strftime('%A, %B %d, %Y')}\n"
    for h in range(24):
        c = -20 if h == 15 else random.randint(5, 50)
        rows_str += f"{date_iso},{h:02d}:00,{c:8d},       0\n"
    ALL.append(TC(
        "04_volume_source_errors", "VOL_70009_NB_negative.txt",
        "Volume file with a negative count (-20) at hour 15:00",
        "post_error", "Negative counts",
        _hdr("70009") + rows_str + _vol_footer(200, 200),
    ))

    # 4j. Rows outside Survey Duration  (survey only 06:00-18:00, rows cover full day)
    narrow_survey_hdr = _vol_meta_block(
        "70010", "TEST RD", 1, "North bound",
        f"06:00 {dt.strftime('%A, %B %d, %Y')}",   # survey starts 06:00
        f"18:00 {dt.strftime('%A, %B %d, %Y')}",    # survey ends 18:00
        fs, fe,
    )
    rows, t = _fresh_rows()   # rows span 00:00-23:00
    ALL.append(TC(
        "04_volume_source_errors", "VOL_70010_NB_outside_survey.txt",
        "Volume file with rows 00:00-23:00 but Survey Duration only spans 06:00-18:00",
        "post_error", "Rows outside Survey Duration when survey/filter range exists",
        narrow_survey_hdr + rows + _vol_footer(t, t),
    ))

    # 4k. Two-tube invalid direction code (code 99 is not 1/2/3/4)
    rows, t = _fresh_rows()
    ALL.append(TC(
        "04_volume_source_errors", "VOL_70011_NB_bad_dir_code.txt",
        "Volume file with direction code 99 in Input A (valid codes: 1 NB, 2 EB, 3 SB, 4 WB)",
        "post_error", "Two-tube invalid direction code",
        _vol_meta_block(
            "70011", "TEST RD", 99, "Unknown bound",
            f"14:00 {prev}", f"9:00 {nxt}", fs, fe,
        ) + rows + _vol_footer(t, t),
    ))

    # 4l. Non-numeric count cell
    rows_str = f"* {dt.strftime('%A, %B %d, %Y')}\n"
    for h in range(24):
        count = "    XXXX" if h == 7 else f"{random.randint(5,50):8d}"
        rows_str += f"{date_iso},{h:02d}:00,{count},       0\n"
    ALL.append(TC(
        "04_volume_source_errors", "VOL_70012_NB_nonnumeric.txt",
        "Volume file with non-numeric count 'XXXX' at hour 07:00",
        "post_error", "Non-numeric, symbol, null-like, or malformed volume count rows",
        _hdr("70012") + rows_str + _vol_footer(200, 200),
    ))

    # 4m. Two-tube duplicate timestamps (both A and B channels have same time)
    rows_str = f"* {dt.strftime('%A, %B %d, %Y')}\n"
    for h in range(24):
        rows_str += f"{date_iso},{h:02d}:00,{random.randint(5,50):8d},{random.randint(0,30):8d}\n"
    rows_str += f"{date_iso},14:00,      22,      10\n"   # second 14:00 for two-tube
    ALL.append(TC(
        "04_volume_source_errors", "VOL_70013_NB_twotube_dup_ts.txt",
        "Two-tube volume file where 14:00 row appears twice (A and B channels)",
        "post_error", "Two-tube duplicate timestamps",
        _hdr("70013") + rows_str + _vol_footer(200, 200),
    ))


# ══════════════════════════════════════════════════════════════════════════════
#  CATEGORY 5 — VOLUME SOURCE WARNINGS  (post-upload)
# ══════════════════════════════════════════════════════════════════════════════

def gen_volume_warnings():
    date_iso = "2025-11-18"
    dt = datetime.strptime(date_iso, "%Y-%m-%d")
    prev = (dt - timedelta(days=1)).strftime("%A, %B %d, %Y")
    nxt  = (dt + timedelta(days=1)).strftime("%A, %B %d, %Y")
    fs   = f"0:00 {dt.strftime('%A, %B %d, %Y')}"
    fe   = f"0:00 {nxt}"

    def _hdr(site, **kw):
        return _vol_meta_block(
            site, "TEST RD", 1, "North bound",
            f"14:00 {prev}", f"9:00 {nxt}", fs, fe, **kw
        )

    # 5a. Missing Survey Duration header
    rows, t = _vol_data_rows(date_iso)
    ALL.append(TC(
        "05_volume_source_warnings", "VOL_80001_NB_no_survey_dur.txt",
        "Volume file with the Survey Duration: line removed entirely",
        "post_warning", "Missing parseable Survey Duration header warning",
        _hdr("80001", include_survey=False) + rows + _vol_footer(t, t),
    ))

    # 5b. Not chronological rows
    day_lines = []
    for h in range(24):
        day_lines.append(f"{date_iso},{h:02d}:00,{random.randint(5,60):8d},       0")
    random.shuffle(day_lines)
    rows_str = f"* {dt.strftime('%A, %B %d, %Y')}\n" + "\n".join(day_lines) + "\n"
    ALL.append(TC(
        "05_volume_source_warnings", "VOL_80002_NB_not_chronological.txt",
        "Volume file with hourly rows written in a randomised / non-chronological order",
        "post_warning", "Not chronological rows warning",
        _hdr("80002") + rows_str + _vol_footer(300, 300),
    ))

    # 5c. Unexpected interval gap (skip 11:00-14:00)
    rows_str = f"* {dt.strftime('%A, %B %d, %Y')}\n"
    for h in range(24):
        if 11 <= h <= 14:
            continue   # 4-hour gap
        rows_str += f"{date_iso},{h:02d}:00,{random.randint(5,60):8d},       0\n"
    ALL.append(TC(
        "05_volume_source_warnings", "VOL_80003_NB_interval_gap.txt",
        "Volume file missing hours 11:00-14:00 (4-hour gap in the hourly series)",
        "post_warning", "Unexpected interval gap warning with start/end and minute gap",
        _hdr("80003") + rows_str + _vol_footer(200, 200),
    ))

    # 5d. Hourly count above threshold (extremely high single-hour value)
    rows_str = f"* {dt.strftime('%A, %B %d, %Y')}\n"
    for h in range(24):
        c = 9999 if h == 16 else random.randint(5, 60)
        rows_str += f"{date_iso},{h:02d}:00,{c:8d},       0\n"
    ALL.append(TC(
        "05_volume_source_warnings", "VOL_80004_NB_high_count.txt",
        "Volume file with an unrealistically high count (9999) at hour 16:00",
        "post_warning", "Hourly count above threshold warning with values",
        _hdr("80004") + rows_str + _vol_footer(300, 300),
    ))

    # 5e. Footer Events total mismatch (claimed total ≠ sum of row counts)
    rows, true_total = _vol_data_rows(date_iso)
    wrong_total = true_total + 500   # deliberately inflate footer total
    ALL.append(TC(
        "05_volume_source_warnings", "VOL_80005_NB_footer_mismatch.txt",
        "Volume file where footer 'In profile: Events' total is 500 higher than actual row sum",
        "post_warning", "Footer events total mismatch warning",
        _hdr("80005") + rows + _vol_footer(wrong_total, wrong_total),
    ))

    # 5f. All-zero normalised counts (all hourly rows report 0)
    rows_str = f"* {dt.strftime('%A, %B %d, %Y')}\n"
    for h in range(24):
        rows_str += f"{date_iso},{h:02d}:00,       0,       0\n"
    ALL.append(TC(
        "05_volume_source_warnings", "VOL_80006_NB_all_zeros.txt",
        "Volume file where every hourly count is 0 — likely a sensor or upload error",
        "post_warning", "All-zero normalized counts reported as warning",
        _hdr("80006") + rows_str + _vol_footer(0, 0),
    ))


# ══════════════════════════════════════════════════════════════════════════════
#  WRITE ALL FILES + EMIT MANIFEST + README
# ══════════════════════════════════════════════════════════════════════════════

def write_all():
    for cat in CATEGORIES:
        (OUT / cat).mkdir(parents=True, exist_ok=True)

    written = 0
    for tc in ALL:
        path = OUT / tc.category / tc.filename
        try:
            if tc.binary:
                path.write_bytes(tc.content)
            else:
                path.write_text(tc.content, encoding="utf-8")
            written += 1
        except Exception as exc:
            print(f"  ⚠  Could not write {tc.filename}: {exc}")

    # --- manifest.json ---
    manifest = [
        {
            "category": tc.category,
            "filename": tc.filename,
            "path": f"{tc.category}/{tc.filename}",
            "file_type": (
                "volume" if tc.filename.startswith("VOL_")
                else "peek_prn" if tc.filename.endswith(".prn") and not tc.filename.startswith("VOL_") and "valid" in tc.filename
                else "class"
            ),
            "description": tc.description,
            "expected_outcome": tc.expected,
            "expected_outcome_label": OUTCOMES[tc.expected],
            "triggered_check": tc.check,
        }
        for tc in ALL
    ]
    (OUT / "manifest.json").write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8"
    )

    # --- README.txt ---
    readme = [
        "MetroCount Validation Test Suite",
        "=" * 60,
        "",
        "Generated by generate_mc_test_files.py",
        f"Total files: {len(ALL)}",
        "",
        "Outcome legend:",
    ]
    for k, v in OUTCOMES.items():
        readme.append(f"  {k:<20} {v}")
    readme += ["", "=" * 60, ""]

    by_cat = {}
    for tc in ALL:
        by_cat.setdefault(tc.category, []).append(tc)

    for cat in CATEGORIES:
        tcs = by_cat.get(cat, [])
        readme.append(f"\n{'─'*60}")
        readme.append(f"  {cat}/  ({len(tcs)} files)")
        readme.append(f"{'─'*60}")
        for tc in tcs:
            readme.append(f"\n  FILE     : {tc.filename}")
            readme.append(f"  EXPECTED : {OUTCOMES[tc.expected]}")
            readme.append(f"  CHECK    : {tc.check}")
            readme.append(f"  DESC     : {tc.description}")

    (OUT / "README.txt").write_text("\n".join(readme), encoding="utf-8")

    return written, manifest


# ══════════════════════════════════════════════════════════════════════════════
#  MAIN
# ══════════════════════════════════════════════════════════════════════════════

def main():
    print("\n🔧  Generating MetroCount test files …\n")

    gen_baselines()
    gen_pre_upload_blocking()
    gen_class_errors()
    gen_class_warnings()
    gen_volume_errors()
    gen_volume_warnings()

    written, manifest = write_all()

    # Print summary
    by_cat = {}
    for tc in ALL:
        by_cat.setdefault(tc.category, []).append(tc)

    totals_by_outcome = {}
    for tc in ALL:
        totals_by_outcome[tc.expected] = totals_by_outcome.get(tc.expected, 0) + 1

    print(f"✅  {written} files written to '{OUT}/'\n")
    for cat in CATEGORIES:
        tcs = by_cat.get(cat, [])
        print(f"  📁  {cat}/  ({len(tcs)} files)")
        for tc in tcs:
            icon = {"pass": "✅", "pre_upload_fail": "🔴",
                    "post_error": "🟠", "post_warning": "🟡"}.get(tc.expected, "❓")
            print(f"       {icon}  {tc.filename}")
        print()

    print("  Outcome summary:")
    for outcome, label in OUTCOMES.items():
        n = totals_by_outcome.get(outcome, 0)
        print(f"    {label}  →  {n} file(s)")

    print(f"\n  📄  {OUT}/manifest.json  —  full machine-readable test manifest")
    print(f"  📄  {OUT}/README.txt      —  human-readable file index\n")


if __name__ == "__main__":
    main()