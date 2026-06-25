import base64
import uuid
from datetime import datetime

from sqlalchemy import (
    DateTime,
    ForeignKey,
    Index,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship, synonym

from app.db import Base


class DimJobTrans(Base):
    __tablename__ = "dim_job_trans"
    __table_args__ = (
        Index("idx_dim_job_trans_proj_source", "proj_id", "source"),
        Index("idx_dim_job_trans_parent", "parent_trans_id"),
        Index("idx_dim_job_trans_type", "trans_type"),
    )

    trans_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    id = synonym("trans_id")
    parent_trans_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    trans_type: Mapped[str] = mapped_column(nullable=False, default="source_file")
    proj_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_proj.proj_id", ondelete="SET NULL"),
        nullable=True,
    )
    source: Mapped[str] = mapped_column(nullable=False)
    capture_date: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    file_name: Mapped[str | None] = mapped_column(nullable=True)
    parsing_method: Mapped[str | None] = mapped_column(nullable=True)
    parse_date: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    payload: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    created_by: Mapped[str | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    modified_by: Mapped[str | None] = mapped_column(nullable=True)
    modified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    project: Mapped["DimProj | None"] = relationship(back_populates="job_dimensions")
    transactions: Mapped[list["JobTrans"]] = relationship(back_populates="job_dimension", cascade="all, delete-orphan")

    def _payload_get(self, key: str, default=None):
        import json
        payload = self.payload
        if isinstance(payload, str):  # ← Handle string
            try:
                payload = json.loads(payload)
            except:
                payload = {}
        return (payload or {}).get(key, default)

    def _payload_set(self, key: str, value) -> None:
        import json
        payload = self.payload
        if isinstance(payload, str):  # ← Handle string
            try:
                payload = json.loads(payload)
            except:
                payload = {}
        else:
            payload = dict(payload or {})

        if isinstance(value, datetime):
            payload[key] = value.isoformat()
        else:
            payload[key] = value
        self.payload = payload

    def _payload_datetime(self, key: str) -> datetime | None:
        value = self._payload_get(key)
        if isinstance(value, datetime):
            return value
        if isinstance(value, str):
            try:
                return datetime.fromisoformat(value)
            except ValueError:
                return None
        return None

    @property
    def project_id(self) -> str | None:
        return self.project_name

    @property
    def project_code(self) -> str | None:
        value = self._payload_get("project_code")
        if value:
            return value
        if self.project:
            return self.project.project_code
        return None

    @property
    def project_name(self) -> str | None:
        value = self._payload_get("project_name")
        if value:
            return value
        if self.project:
            return self.project.project_code
        return self._payload_get("project_code")

    @property
    def status(self) -> str:
        return self._payload_get("status", "pending")

    @status.setter
    def status(self, value: str | None) -> None:
        self._payload_set("status", value or "pending")

    @property
    def error_message(self) -> str | None:
        return self._payload_get("error_message")

    @error_message.setter
    def error_message(self, value: str | None) -> None:
        self._payload_set("error_message", value)

    @property
    def object_name(self) -> str | None:
        return self.file_name

    @object_name.setter
    def object_name(self, value: str | None) -> None:
        self.file_name = value

    @property
    def object_etag(self) -> str | None:
        return self._payload_get("object_etag")

    @object_etag.setter
    def object_etag(self, value: str | None) -> None:
        self._payload_set("object_etag", value)

    @property
    def file_size_bytes(self) -> int | None:
        return self._payload_get("file_size_bytes")

    @file_size_bytes.setter
    def file_size_bytes(self, value: int | None) -> None:
        self._payload_set("file_size_bytes", value)

    @property
    def deliverable_type(self) -> str | None:
        return self._payload_get("deliverable_type")

    @deliverable_type.setter
    def deliverable_type(self, value: str | None) -> None:
        self._payload_set("deliverable_type", value)

    @property
    def template_name(self) -> str | None:
        return self._payload_get("template_name")

    @template_name.setter
    def template_name(self, value: str | None) -> None:
        self._payload_set("template_name", value)

    @property
    def source_bucket(self) -> str | None:
        return self._payload_get("source_bucket")

    @source_bucket.setter
    def source_bucket(self, value: str | None) -> None:
        self._payload_set("source_bucket", value)

    @property
    def source_prefix(self) -> str | None:
        return self._payload_get("source_prefix")

    @source_prefix.setter
    def source_prefix(self, value: str | None) -> None:
        self._payload_set("source_prefix", value)

    @property
    def range_start(self) -> datetime | None:
        return self._payload_datetime("range_start")

    @range_start.setter
    def range_start(self, value: datetime | None) -> None:
        self._payload_set("range_start", value)

    @property
    def range_end(self) -> datetime | None:
        return self._payload_datetime("range_end")

    @range_end.setter
    def range_end(self, value: datetime | None) -> None:
        self._payload_set("range_end", value)

    @property
    def extra_params(self) -> dict | None:
        return self._payload_get("extra_params") or {}

    @extra_params.setter
    def extra_params(self, value: dict | None) -> None:
        self._payload_set("extra_params", value or {})

    @property
    def created_by_user_id(self) -> int | None:
        return self._payload_get("created_by_user_id")

    @created_by_user_id.setter
    def created_by_user_id(self, value: int | None) -> None:
        self._payload_set("created_by_user_id", value)

    @property
    def started_at(self) -> datetime | None:
        return self._payload_datetime("started_at")

    @started_at.setter
    def started_at(self, value: datetime | None) -> None:
        self._payload_set("started_at", value)

    @property
    def finished_at(self) -> datetime | None:
        return self._payload_datetime("finished_at")

    @finished_at.setter
    def finished_at(self, value: datetime | None) -> None:
        self._payload_set("finished_at", value)

    @property
    def output_type(self) -> str | None:
        return self._payload_get("output_type")

    @output_type.setter
    def output_type(self, value: str | None) -> None:
        self._payload_set("output_type", value)

    @property
    def output_name(self) -> str | None:
        return self._payload_get("output_name") or self.file_name

    @output_name.setter
    def output_name(self, value: str | None) -> None:
        self.file_name = value

    @property
    def content_type(self) -> str | None:
        return self._payload_get("content_type")

    @content_type.setter
    def content_type(self, value: str | None) -> None:
        self._payload_set("content_type", value)

    @property
    def content_hash(self) -> str | None:
        return self._payload_get("content_hash")

    @content_hash.setter
    def content_hash(self, value: str | None) -> None:
        self._payload_set("content_hash", value)

    @property
    def file_data(self) -> bytes | None:
        value = self._payload_get("file_data_b64")
        if not value:
            return None
        return base64.b64decode(value.encode("ascii"))

    @file_data.setter
    def file_data(self, value: bytes | None) -> None:
        encoded = base64.b64encode(value).decode("ascii") if value is not None else None
        self._payload_set("file_data_b64", encoded)

    @property
    def template_data(self) -> dict | None:
        return self._payload_get("template_data")

    @template_data.setter
    def template_data(self, value: dict | None) -> None:
        self._payload_set("template_data", value)

    @property
    def summary_data(self) -> dict | None:
        return self._payload_get("summary_data")

    @summary_data.setter
    def summary_data(self, value: dict | None) -> None:
        self._payload_set("summary_data", value)

    @property
    def row_count(self) -> int | None:
        return self._payload_get("row_count")

    @row_count.setter
    def row_count(self, value: int | None) -> None:
        self._payload_set("row_count", value)
