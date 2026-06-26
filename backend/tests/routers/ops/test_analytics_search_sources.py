from app.routers.ops import (
    _ANALYTICS_EXPLORER_FILE_LIMIT,
    _ANALYTICS_EXPLORER_RECENT_FILE_LIMIT,
    _available_upload_sources,
    _available_upload_types_from_sources,
    _bt_plottable_object_names,
)


class _Result:
    def __init__(self, rows):
        self._rows = rows

    def fetchall(self):
        return self._rows


class _Conn:
    def __init__(self, rows):
        self.rows = rows
        self.sql = ""
        self.params = {}

    def execute(self, statement, params):
        self.sql = str(statement)
        self.params = params
        return _Result(self.rows)


def test_available_upload_sources_checks_trj_ingest_runs() -> None:
    conn = _Conn([("trj",)])

    sources = _available_upload_sources(
        conn,
        proj_id="proj-uuid",
        project_code="25-360104",
        loc_id="loc-uuid",
        loc_index="160208",
    )

    assert sources == ["trj"]
    assert "trj_ingest_run" in conn.sql
    assert "trj_upload_app" in conn.sql
    assert "source_prefix" in conn.sql
    assert conn.params["path_fragment"] == "25-360104/160208/"


def test_available_upload_types_cover_bt_trj_and_prn_txt_sources() -> None:
    assert _available_upload_types_from_sources(["csv", "trj", "mc_txt"]) == [
        "metrocount",
        "trj",
        "bt",
    ]


def test_bt_plottable_object_names_use_flowed_csv_scope_and_dedupe_latest() -> None:
    rows = [
        ("26-430064/Flowed/csv/site-a.csv", "newest-flowed"),
        ("26-430064/Manual-counts/Cars/site-a.csv", "manual-count"),
        ("26-430064/Flowed/csv/site-a.csv", "older-flowed"),
        ("26-430064/Flowed/raw/site-b.csv", "raw-csv"),
        ("26-430064/Flowed/csv/site-c.xlsx", "not-csv"),
    ]

    assert _bt_plottable_object_names(rows) == ["26-430064/Flowed/csv/site-a.csv"]


def test_explorer_file_limits_support_latest_bt_and_prn_txt_batches() -> None:
    assert _ANALYTICS_EXPLORER_FILE_LIMIT > _ANALYTICS_EXPLORER_RECENT_FILE_LIMIT
    assert _ANALYTICS_EXPLORER_FILE_LIMIT >= 5000
