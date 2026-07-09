import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class JsonExportChunkSession(Base):
    """Tracks multi-message JSON export assembly across Pub/Sub chunks."""

    __tablename__ = "json_export_chunk_session"
    __table_args__ = (
        Index("idx_json_export_chunk_session_status", "status"),
    )

    session_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    external_transaction_id: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    trans_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    total_chunks: Mapped[int] = mapped_column(Integer, nullable=False)
    trajectories_received: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    chunks_received: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    header_created: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="open")
    project_code: Mapped[str | None] = mapped_column(String(128), nullable=True)
    location_index: Mapped[str | None] = mapped_column(String(128), nullable=True)
    proj_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_proj.proj_id", ondelete="SET NULL"),
        nullable=True,
    )
    loc_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_loc.loc_id", ondelete="SET NULL"),
        nullable=True,
    )
    object_name: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(String(128), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    modified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class JsonExportChunkReceipt(Base):
    """Per-chunk idempotency receipt for multi-message JSON export ingest."""

    __tablename__ = "json_export_chunk_receipt"
    __table_args__ = (
        UniqueConstraint("external_transaction_id", "chunk_index", name="uq_json_export_chunk_receipt"),
        Index("idx_json_export_chunk_receipt_session", "session_id"),
    )

    receipt_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    session_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("json_export_chunk_session.session_id", ondelete="CASCADE"),
        nullable=False,
    )
    external_transaction_id: Mapped[str] = mapped_column(String(64), nullable=False)
    chunk_index: Mapped[int] = mapped_column(Integer, nullable=False)
    trajectories_ingested: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
