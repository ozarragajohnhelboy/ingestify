from __future__ import annotations

from unittest.mock import MagicMock

from app.services.rabbitmq_client import ensure_topology


def test_ensure_topology_declares_three_queues(monkeypatch) -> None:
    channel = MagicMock()
    settings = MagicMock()
    settings.queue_transaction = "ingest.txn"
    settings.queue_db = "ingest.db"
    settings.queue_status = "ingest.status"
    monkeypatch.setattr("app.services.rabbitmq_client.get_settings", lambda: settings)

    ensure_topology(channel)

    assert channel.queue_declare.call_count == 3
    names = [call.kwargs.get("queue") or call.args[0] for call in channel.queue_declare.call_args_list]
    assert names == ["ingest.txn", "ingest.db", "ingest.status"]
    for call in channel.queue_declare.call_args_list:
        assert call.kwargs.get("durable") is True
