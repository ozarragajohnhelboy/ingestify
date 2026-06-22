from __future__ import annotations

from app.services import metrocount_jobs


def test_load_mc_dim_looks_up_by_trans_id(monkeypatch) -> None:
    expected = object()
    calls: list[str] = []

    def fake_get_dim(db, trans_id):
        calls.append(str(trans_id))
        return expected

    monkeypatch.setattr(
        metrocount_jobs.job_trans_store,
        "get_dim_job_trans_by_trans_id",
        fake_get_dim,
    )

    job_id = "11111111-1111-1111-1111-111111111111"
    loaded = metrocount_jobs._load_mc_dim(object(), job_id)

    assert loaded is expected
    assert calls == [job_id]


def test_load_mc_dim_returns_none_without_job_id() -> None:
    assert metrocount_jobs._load_mc_dim(object(), None) is None
