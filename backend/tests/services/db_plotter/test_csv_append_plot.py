"""CSV GCS append: each re-upload gets a new trans_id with all parsed rows."""

from datetime import datetime
from unittest.mock import MagicMock

from app.bt.bt_persist import persist_csv_plot
from app.models.upload.records import UploadJobTrans, UploadTransObject


def _row(time_text: str, movement: str = "NL") -> UploadJobTrans:
    parsed = datetime(2026, 1, 21, int(time_text.split(":")[0].split()[-1]), int(time_text.split(":")[1]))
    return UploadJobTrans(
        interval_start=parsed,
        payload={"time": time_text},
        trans_objects=[UploadTransObject(movement=movement, count_value=1)],
    )


def test_persist_csv_plot_gcs_append_creates_new_trans_with_all_rows(monkeypatch) -> None:
    prior_trans_id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
    captured: dict = {}

    monkeypatch.setattr("app.bt.bt_persist._ensure_project", lambda *_a, **_k: "proj-id")
    monkeypatch.setattr("app.bt.bt_persist._ensure_loc_id_for_csv", lambda *_a, **_k: "loc-id")
    monkeypatch.setattr(
        "app.bt.bt_persist._find_existing_trans_id_by_object",
        lambda *_a, **_k: prior_trans_id,
    )
    monkeypatch.setattr(
        "app.bt.bt_persist._insert_dim_job_trans_source",
        lambda *_a, **kwargs: captured.update({"inserted": True, "dim_payload": kwargs["dim_payload"]}),
    )
    monkeypatch.setattr(
        "app.bt.bt_persist._build_csv_tbl_batch",
        lambda *_a, **kwargs: captured.update({"batch_rows": len(kwargs["data_rows"])}) or [],
    )
    monkeypatch.setattr(
        "app.bt.bt_persist._update_dim_job_trans_source",
        lambda *_a, **_k: (_ for _ in ()).throw(AssertionError("append must not update prior trans")),
    )
    monkeypatch.setattr(
        "app.bt.bt_persist._delete_tbl_job_trans_for_trans",
        lambda *_a, **_k: (_ for _ in ()).throw(AssertionError("append must not delete prior rows")),
    )

    rows = [_row("1/21/2026 7:00"), _row("1/21/2026 8:00"), _row("1/21/2026 8:15")]
    outcome, batch = persist_csv_plot(
        MagicMock(),
        header_meta={},
        data_rows=rows,
        project_code="26-450017",
        file_name="26-450017 Cars-001(1).csv",
        object_name="Manual-counts/Cars/26-450017 Cars-001(1).csv",
    )

    assert outcome["trans_id"] != prior_trans_id
    assert outcome["prior_trans_id"] == prior_trans_id
    assert outcome["rows_inserted"] == 3
    assert outcome["appended_new_source"] is True
    assert outcome["replaced_existing"] is False
    assert captured["batch_rows"] == 3
    assert captured["dim_payload"]["appended"] is True
    assert captured["dim_payload"]["prior_trans_id"] == prior_trans_id
    assert batch == []


def test_persist_csv_plot_same_path_appends_new_rows(monkeypatch) -> None:
    prior_trans_id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
    captured: dict = {}

    monkeypatch.setattr("app.bt.bt_persist._ensure_project", lambda *_a, **_k: "proj-id")
    monkeypatch.setattr("app.bt.bt_persist._ensure_loc_id_for_csv", lambda *_a, **_k: "loc-id")
    monkeypatch.setattr(
        "app.bt.bt_persist._find_existing_trans_id_by_object",
        lambda *_a, **_k: prior_trans_id,
    )
    monkeypatch.setattr(
        "app.bt.bt_persist._insert_dim_job_trans_source",
        lambda *_a, **kwargs: captured.update({"inserted": True, "dim_payload": kwargs["dim_payload"]}),
    )
    monkeypatch.setattr(
        "app.bt.bt_persist._build_csv_tbl_batch",
        lambda *_a, **kwargs: captured.update({"batch_rows": len(kwargs["data_rows"])}) or [],
    )
    monkeypatch.setattr(
        "app.bt.bt_persist._update_dim_job_trans_source",
        lambda *_a, **_k: (_ for _ in ()).throw(AssertionError("re-upload must not replace prior trans")),
    )
    monkeypatch.setattr(
        "app.bt.bt_persist._delete_tbl_job_trans_for_trans",
        lambda *_a, **_k: (_ for _ in ()).throw(AssertionError("re-upload must not delete prior rows")),
    )

    rows = [_row("1/21/2026 7:00"), _row("1/21/2026 8:00")]
    outcome, _batch = persist_csv_plot(
        MagicMock(),
        header_meta={},
        data_rows=rows,
        project_code="26-450017",
        file_name="26-450017 Cars-001.csv",
        object_name="Manual-counts/Cars/26-450017 Cars-001.csv",
    )

    assert outcome["trans_id"] != prior_trans_id
    assert outcome["prior_trans_id"] == prior_trans_id
    assert outcome["rows_inserted"] == 2
    assert outcome["appended_new_source"] is True
    assert outcome["replaced_existing"] is False
    assert captured["batch_rows"] == 2
    assert captured["dim_payload"]["appended"] is True
    assert captured["dim_payload"]["prior_trans_id"] == prior_trans_id
