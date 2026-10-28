from datetime import datetime

from app.bt.bt_data_visual import _detect_sudden_drops
from app.bt.bt_validate import _interval_time_from_payload


def test_all_flow_series_uses_two_queries_for_every_file() -> None:
    from app.bt.bt_data_visual import load_all_flow_series_files

    class _Result:
        def __init__(self, rows):
            self._rows = rows

        def fetchall(self):
            return self._rows

    class _Conn:
        def __init__(self):
            self.statements: list[str] = []

        def execute(self, statement, _params=None):
            sql = str(statement)
            self.statements.append(sql)
            if "dim_job_trans" in sql:
                return _Result([
                    ("tid-1", {"header": {"interval_minutes": 15}}),
                    ("tid-2", {"interval_minutes": 60}),
                ])
            return _Result([
                ("tid-1", datetime(2026, 1, 21, 7, 0), {"time": "1/21/2026 7:00"}, "NB", 4),
                ("tid-1", datetime(2026, 1, 21, 7, 15), {"time": "1/21/2026 7:15"}, "NB", 9),
                ("tid-2", datetime(2026, 1, 21, 8, 0), {"time": "1/21/2026 8:00"}, "SB", 2),
            ])

    conn = _Conn()
    files = load_all_flow_series_files(conn, [
        {"object_name": "proj/Cars-001.csv", "trans_id": "tid-1", "created_at": None},
        {"object_name": "proj/Cars-002.csv", "trans_id": "tid-2", "created_at": None},
        {"object_name": "proj/empty.csv", "trans_id": "tid-3", "created_at": None},
    ])
    assert len(conn.statements) == 2
    assert len(files) == 2
    by_name = {row["file_name"]: row for row in files}
    assert by_name["Cars-001.csv"]["series"]["NB"]["values"] == [4, 9]
    assert by_name["Cars-001.csv"]["interval_minutes"] == 15
    assert by_name["Cars-002.csv"]["series"]["SB"]["values"] == [2]
    assert by_name["Cars-002.csv"]["interval_minutes"] == 60


def test_sudden_drop_flags_v_shaped_spike() -> None:
    # Sharp dip then bounce back to normal
    assert _detect_sudden_drops([102, 10, 105]) == [False, True, False]


def test_sudden_drop_not_flagged_when_next_stays_low() -> None:
    # Sustained drop (e.g. 18:15 high ΓåÆ 18:30 low ΓåÆ 18:45 still low)
    assert _detect_sudden_drops([90, 15, 15]) == [False, False, False]


def test_sudden_drop_ignores_mild_low_counts() -> None:
    assert _detect_sudden_drops([5, 3, 5]) == [False, False, False]
    assert _detect_sudden_drops([2, 1, 2]) == [False, False, False]


def test_sudden_drop_flags_large_percent_drop_even_when_small_absolute() -> None:
    assert _detect_sudden_drops([5, 2, 5]) == [False, True, False]


def test_sudden_drop_requires_at_least_sixty_percent_drop() -> None:
    assert _detect_sudden_drops([100, 50, 100]) == [False, False, False]
    assert _detect_sudden_drops([10, 4, 10]) == [False, True, False]


def test_sudden_drop_skips_null_values() -> None:
    assert _detect_sudden_drops([100, None, 100]) == [False, False, False]
    assert _detect_sudden_drops([None, 10, 105]) == [False, False, False]


def test_interval_time_from_payload_prefers_csv_time_over_db_shift() -> None:
    # DB interval_start may be timezone-shifted; payload.time is the CSV TIME cell.
    shifted = datetime(2026, 1, 21, 15, 0)
    payload = {"time": "1/21/2026 7:00"}
    assert _interval_time_from_payload(payload, shifted).strftime("%H:%M") == "07:00"

    afternoon_shifted = datetime(2026, 1, 22, 0, 0)
    afternoon_payload = {"time": "1/21/2026 16:00"}
    assert _interval_time_from_payload(afternoon_payload, afternoon_shifted).strftime("%H:%M") == "16:00"


def test_is_nonstandard_time_format_marks_extended_only() -> None:
    from app.bt.bt_parse import is_nonstandard_time_format

    assert is_nonstandard_time_format("04/13/2025 7:30") is False
    assert is_nonstandard_time_format("03-18-2026 06:00") is False
    assert is_nonstandard_time_format("4/13/2025 7:30:00 AM") is False
    assert is_nonstandard_time_format("13/4/2025 7:30:00 AM") is True


def test_order_intervals_clock_aligns_rare_outlier_date() -> None:
    from app.bt.bt_data_visual import _order_intervals_for_display

    # Dominant day 4/12; one day-first row parsed as 4/13 — should sit by clock, not at end.
    intervals = [
        datetime(2025, 4, 12, 7, 0),
        datetime(2025, 4, 12, 7, 15),
        datetime(2025, 4, 12, 8, 0),
        datetime(2025, 4, 12, 16, 0),
        datetime(2025, 4, 13, 7, 30),  # outlier (nonstandard parse)
    ]
    ordered = _order_intervals_for_display(intervals)
    assert [iv.strftime("%H:%M") for iv in ordered] == [
        "07:00",
        "07:15",
        "07:30",
        "08:00",
        "16:00",
    ]


def test_order_intervals_keeps_real_multi_day_absolute_order() -> None:
    from app.bt.bt_data_visual import _order_intervals_for_display

    intervals = [
        datetime(2025, 4, 12, 16, 0),
        datetime(2025, 4, 12, 16, 15),
        datetime(2025, 4, 13, 7, 0),
        datetime(2025, 4, 13, 7, 15),
        datetime(2025, 4, 13, 7, 30),
        datetime(2025, 4, 13, 7, 45),
    ]
    ordered = _order_intervals_for_display(intervals)
    assert ordered == sorted(intervals)


def test_catalog_interval_labels_reads_one_file() -> None:
    from app.bt.bt_data_visual import catalog_interval_labels

    class _Result:
        def __init__(self, rows):
            self._rows = rows

        def fetchall(self):
            return self._rows

    class _Conn:
        def __init__(self):
            self.statements: list[str] = []

        def begin(self):
            return self

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def execute(self, statement, _params=None):
            sql = str(statement)
            self.statements.append(sql)
            if sql.startswith("SET"):
                return _Result([])
            return _Result([
                (datetime(2026, 1, 21, 6, 0),),
                (datetime(2026, 1, 21, 6, 15),),
            ])

    conn = _Conn()
    assert catalog_interval_labels(conn, "tid-1") == ["01/21/2026 06:00", "01/21/2026 06:15"]
    assert any("DISTINCT t.interval_start" in sql for sql in conn.statements)
    assert catalog_interval_labels(conn, "") == []


def test_catalog_project_count_dates_reads_one_row_per_file() -> None:
    from datetime import datetime, timezone

    from app.bt.bt_data_visual import catalog_project_count_dates

    class _Result:
        def __init__(self, rows):
            self._rows = rows

        def fetchall(self):
            return self._rows

    class _Conn:
        def __init__(self, edges):
            self.calls = []
            self.edges = edges

        def begin(self):
            return self

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def execute(self, statement, params=None):
            sql = str(statement)
            if sql.startswith("SET"):
                return _Result([])
            self.calls.append((sql, params))
            if "DESC" in sql:
                return _Result(self.edges["last"])
            return _Result(self.edges["first"])

    utc = timezone.utc
    conn = _Conn({
        "first": [
            ("tid-1", datetime(2026, 3, 17, 7, 0, tzinfo=utc)),
            ("tid-2", datetime(2026, 4, 9, 8, 0, tzinfo=utc)),
        ],
        "last": [
            ("tid-1", datetime(2026, 3, 17, 18, 0, tzinfo=utc)),
            ("tid-2", datetime(2026, 4, 9, 19, 0, tzinfo=utc)),
        ],
    })
    assert catalog_project_count_dates(conn, ["tid-1", "tid-2"]) == [
        "3/17/2026 12:00",
        "4/9/2026 12:00",
    ]
    assert len(conn.calls) == 2
    assert conn.calls[0][1]["tids"] == "tid-1,tid-2"
    assert "LIMIT" not in conn.calls[0][0]
    assert "DISTINCT ON (t.trans_id)" in conn.calls[0][0]
    assert "::text" not in conn.calls[0][0]
    assert "date_trunc" not in conn.calls[0][0].lower() and "AT TIME ZONE" not in conn.calls[0][0]
    assert catalog_project_count_dates(_Conn({"first": [], "last": []}), []) == []


def test_catalog_project_count_dates_reads_middle_days_only_for_a_spanning_file() -> None:
    from datetime import datetime, timezone

    from app.bt.bt_data_visual import catalog_project_count_dates

    class _Result:
        def __init__(self, rows):
            self._rows = rows

        def fetchall(self):
            return self._rows

    class _Conn:
        def __init__(self):
            self.calls = []

        def begin(self):
            return self

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def execute(self, statement, params=None):
            sql = str(statement)
            if sql.startswith("SET"):
                return _Result([])
            self.calls.append((sql, params))
            utc = timezone.utc
            if "DISTINCT ON" not in sql:
                return _Result([
                    (datetime(2026, 5, 13, 7, 0, tzinfo=utc),),
                    (datetime(2026, 5, 14, 12, 0, tzinfo=utc),),
                    (datetime(2026, 5, 15, 18, 0, tzinfo=utc),),
                ])
            if "DESC" in sql:
                return _Result([("span", datetime(2026, 5, 15, 18, 0, tzinfo=utc))])
            return _Result([("span", datetime(2026, 5, 13, 7, 0, tzinfo=utc))])

    conn = _Conn()
    assert catalog_project_count_dates(conn, ["span"]) == [
        "5/13/2026 12:00",
        "5/14/2026 12:00",
        "5/15/2026 12:00",
    ]
    assert len(conn.calls) == 3
    assert conn.calls[2][1]["tids"] == "span"
    assert "AT TIME ZONE" not in conn.calls[2][0]


def test_catalog_project_count_dates_samples_one_file_per_location_and_day_folder() -> None:
    from datetime import datetime, timezone

    from app.bt.bt_data_visual import catalog_project_count_dates

    class _Result:
        def __init__(self, rows):
            self._rows = rows

        def fetchall(self):
            return self._rows

    class _Conn:
        def __init__(self):
            self.calls = []

        def begin(self):
            return self

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def execute(self, statement, params=None):
            sql = str(statement)
            if sql.startswith("SET"):
                return _Result([])
            self.calls.append((sql, params))
            utc = timezone.utc
            stamp = datetime(2026, 5, 13, 7, 0, tzinfo=utc)
            tids = (params or {}).get("tids", "").split(",")
            return _Result([(tid, stamp) for tid in tids if tid])

    conn = _Conn()
    catalog_project_count_dates(conn, [
        {"trans_id": "cars-001", "object_name": "Flowed/CSV/26-010051 Cars-001.csv"},
        {"trans_id": "bikes-001", "object_name": "Flowed/CSV/26-010051 Bikes-001.csv"},
        {"trans_id": "cars-002", "object_name": "Flowed/CSV/26-010051 Cars-002.csv"},
        {"trans_id": "day3a", "object_name": "batchA/Day 3/26-010051 Cars-001.csv"},
        {"trans_id": "day3b", "object_name": "batchB/Day 3/26-010051 Cars-001.csv"},
    ])
    assert conn.calls[0][1]["tids"] == "cars-001,cars-002,day3a,day3b"


def test_catalog_project_count_dates_keeps_wall_clock_date() -> None:
    from datetime import datetime, timedelta, timezone

    from app.bt.bt_data_visual import catalog_project_count_dates

    pht = timezone(timedelta(hours=8))

    class _Result:
        def __init__(self, rows):
            self._rows = rows

        def fetchall(self):
            return self._rows

    class _Conn:
        def begin(self):
            return self

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def execute(self, statement, params=None):
            sql = str(statement)
            if sql.startswith("SET"):
                return _Result([])
            return _Result([("tid-1", datetime(2026, 3, 17, 6, 0, tzinfo=pht))])

    assert catalog_project_count_dates(_Conn(), ["tid-1"]) == ["3/17/2026 12:00"]
