from __future__ import annotations

from app.services.async_contracts import AsyncJobStatus, AsyncJobType


def test_async_job_types_cover_three_upload_flows() -> None:
    values = {t.value for t in AsyncJobType}
    assert values == {"metrocount_process", "trj_ingest", "upload_plot", "upload_plot_bulk"}


def test_terminal_async_statuses() -> None:
    assert AsyncJobStatus.COMPLETED.value == "completed"
    assert AsyncJobStatus.FAILED.value == "failed"
