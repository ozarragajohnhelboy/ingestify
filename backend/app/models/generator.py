import base64
import uuid
from datetime import date, datetime

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


class DimLoc(Base):
    __tablename__ = "dim_loc"
    __table_args__ = (
        Index("idx_dim_loc_proj_id", "proj_id"),
        Index("idx_dim_loc_zone_id", "zone_id"),
        Index("idx_dim_loc_loc_index", "loc_index"),
    )

    loc_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    proj_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_proj.proj_id", ondelete="SET NULL"),
        nullable=True,
    )
    zone_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_zone.zone_id", ondelete="SET NULL"),
        nullable=True,
    )
    loc_index: Mapped[str | None] = mapped_column(nullable=True)
    loc_city: Mapped[str | None] = mapped_column(nullable=True)
    loc_county: Mapped[str | None] = mapped_column(nullable=True)
    loc_street_ns: Mapped[str | None] = mapped_column(nullable=True)
    loc_street_ew: Mapped[str | None] = mapped_column(nullable=True)
    payload: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    modified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    project: Mapped["DimProj | None"] = relationship(back_populates="locations")
    zone: Mapped["DimZone | None"] = relationship(back_populates="locations")
    transactions: Mapped[list["JobTrans"]] = relationship(back_populates="location")


class DimClientInfo(Base):
    __tablename__ = "dim_client_info"
    __table_args__ = (
        Index("idx_dim_client_info_client_id", "client_id"),
    )

    client_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    client_name: Mapped[str | None] = mapped_column(nullable=True)
    client_contact_name: Mapped[str | None] = mapped_column(nullable=True)
    client_contact_number: Mapped[str | None] = mapped_column(nullable=True)
    client_email: Mapped[str | None] = mapped_column(nullable=True)
    client_email_to: Mapped[str | None] = mapped_column(nullable=True)
    client_email_cc: Mapped[str | None] = mapped_column(nullable=True)
    client_email_bcc: Mapped[str | None] = mapped_column(nullable=True)
    client_map: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    client_locations_list: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    client_template_provided: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    created_by: Mapped[str | None] = mapped_column(nullable=True)
    modified_by: Mapped[str | None] = mapped_column(nullable=True)
    modified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    projects: Mapped[list["DimProj"]] = relationship(back_populates="client")


class DimProj(Base):
    __tablename__ = "dim_proj"
    __table_args__ = (
        Index("idx_dim_proj_proj_id", "proj_id"),
        UniqueConstraint("project_code", name="uq_dim_proj_project_code"),
        Index("idx_dim_proj_project_code", "project_code"),
        Index("idx_dim_proj_client_id", "client_id"),
    )

    proj_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    project_code: Mapped[str] = mapped_column(nullable=False)
    client_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_client_info.client_id", ondelete="SET NULL"),
        nullable=True,
    )
    psu: Mapped[str | None] = mapped_column(nullable=True)
    proj_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    status: Mapped[str | None] = mapped_column(nullable=True)
    active_flag: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default="true")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    created_by: Mapped[str | None] = mapped_column(nullable=True)
    modified_by: Mapped[str | None] = mapped_column(nullable=True)
    modified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    client: Mapped["DimClientInfo | None"] = relationship(back_populates="projects")
    details: Mapped[list["ProjDetails"]] = relationship(back_populates="project", cascade="all, delete-orphan")
    dates: Mapped[list["DimProjDate"]] = relationship(back_populates="project", cascade="all, delete-orphan")
    job_dimensions: Mapped[list["DimJobTrans"]] = relationship(back_populates="project")
    locations: Mapped[list["DimLoc"]] = relationship(back_populates="project")


class DimProjDate(Base):
    __tablename__ = "dim_proj_date"
    __table_args__ = (
        Index("idx_dim_proj_date_proj_id", "proj_id"),
        Index("idx_dim_proj_date_date_type", "date_type"),
    )

    proj_date_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    proj_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_proj.proj_id", ondelete="CASCADE"),
        nullable=True,
    )
    date_type: Mapped[str] = mapped_column(nullable=False)
    date_value: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    project: Mapped["DimProj | None"] = relationship(back_populates="dates")


class ProjDetails(Base):
    __tablename__ = "tbl_proj_details"
    __table_args__ = (
        Index("idx_tbl_proj_details_proj_id", "proj_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    proj_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_proj.proj_id", ondelete="CASCADE"),
        nullable=True,
    )
    detail_type: Mapped[str | None] = mapped_column(nullable=True)
    detail_desc: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    modified_by: Mapped[str | None] = mapped_column(nullable=True)
    modified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    project: Mapped["DimProj | None"] = relationship(back_populates="details")


class DimZone(Base):
    __tablename__ = "dim_zone"
    __table_args__ = (
        UniqueConstraint("zone_type", "zone_code", name="uq_dim_zone_type_code"),
        Index("idx_dim_zone_zone_id", "zone_id"),
        Index("idx_dim_zone_zone_code", "zone_code"),
    )

    zone_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    zone_code: Mapped[str | None] = mapped_column(nullable=True)
    zone_name: Mapped[str | None] = mapped_column(nullable=True)
    zone_type: Mapped[str | None] = mapped_column(nullable=True)
    created_by: Mapped[str | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    modified_by: Mapped[str | None] = mapped_column(nullable=True)
    modified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    locations: Mapped[list["DimLoc"]] = relationship(back_populates="zone")


class DimJobTrans(Base):
    __tablename__ = "dim_job_trans"
    __table_args__ = (
        UniqueConstraint("trans_id", name="uq_dim_job_trans_trans_id"),
        Index("idx_dim_job_trans_proj_source", "proj_id", "source"),
        Index("idx_dim_job_trans_parent", "parent_trans_id"),
        Index("idx_dim_job_trans_type", "trans_type"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    trans_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, default=uuid.uuid4)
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


class DimVehicleType(Base):
    __tablename__ = "dim_vehicle_type"
    __table_args__ = (
        Index("idx_dim_vehicle_type_source_system", "source_system"),
        Index("idx_dim_vehicle_type_manual_count_folder", "manual_count_folder"),
    )

    vehicle_type_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    type_code: Mapped[str] = mapped_column(nullable=False, unique=True)
    display_name: Mapped[str] = mapped_column(Text, nullable=False)
    source_system: Mapped[str] = mapped_column(nullable=False)
    category: Mapped[str | None] = mapped_column(nullable=True)
    fhwa_number: Mapped[int | None] = mapped_column(Integer, nullable=True)
    manual_count_folder: Mapped[str | None] = mapped_column(nullable=True)
    legacy_codes: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, server_default="0")
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="true")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())

    trans_objects: Mapped[list["TransObject"]] = relationship(back_populates="vehicle_type")


class TransObject(Base):
    __tablename__ = "tbl_trans_object"
    __table_args__ = (
        Index("idx_tbl_trans_object_trans_id", "trans_id"),
        Index("idx_tbl_trans_object_movement", "movement"),
        Index("idx_tbl_trans_object_vehicle_type_id", "vehicle_type_id"),
    )

    trans_object_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    trans_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    entry_name: Mapped[str | None] = mapped_column(nullable=True)
    exit_name: Mapped[str | None] = mapped_column(nullable=True)
    movement: Mapped[str | None] = mapped_column(nullable=True)
    types: Mapped[str | None] = mapped_column(Text, nullable=True)
    vehicle_type_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_vehicle_type.vehicle_type_id", ondelete="SET NULL"),
        nullable=True,
    )
    count_value: Mapped[int | None] = mapped_column(Integer, nullable=True)
    speed: Mapped[float | None] = mapped_column(Float, nullable=True)

    vehicle_type: Mapped["DimVehicleType | None"] = relationship(back_populates="trans_objects")
    transactions: Mapped[list["JobTrans"]] = relationship(back_populates="trans_object")


class JobTrans(Base):
    __tablename__ = "tbl_job_trans"
    __table_args__ = (
        Index("idx_tbl_job_trans_trans_id", "trans_id"),
        Index("idx_tbl_job_trans_loc_id", "loc_id"),
        Index("idx_tbl_job_trans_interval", "interval_start"),
        Index("idx_tbl_job_trans_trans_object_id", "trans_object_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    trans_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_job_trans.trans_id", ondelete="CASCADE"),
        nullable=False,
    )
    loc_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_loc.loc_id", ondelete="SET NULL"),
        nullable=True,
    )
    zone_index: Mapped[int | None] = mapped_column(Integer, nullable=True)
    trajectory_index: Mapped[int | None] = mapped_column(Integer, nullable=True)
    sequence_index: Mapped[int | None] = mapped_column(Integer, nullable=True)
    start_frame: Mapped[int | None] = mapped_column(Integer, nullable=True)
    end_frame: Mapped[int | None] = mapped_column(Integer, nullable=True)
    lane: Mapped[int | None] = mapped_column(Integer, nullable=True)
    track_points_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    wheel_records_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    confidence_values: Mapped[str | None] = mapped_column(Text, nullable=True)
    interval_start: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    trans_object_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("tbl_trans_object.trans_object_id", ondelete="SET NULL"),
        nullable=True,
    )
    payload: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    modified_by: Mapped[str | None] = mapped_column(nullable=True)
    modified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    job_dimension: Mapped["DimJobTrans"] = relationship(back_populates="transactions")
    location: Mapped["DimLoc | None"] = relationship(back_populates="transactions")
    trans_object: Mapped["TransObject | None"] = relationship(back_populates="transactions")


class GeneratorTemplateAsset(Base):
    __tablename__ = "cfg_template_asset"
    __table_args__ = (
        UniqueConstraint("asset_key", name="uq_cfg_template_asset_key"),
        Index("idx_cfg_template_asset_key", "asset_key"),
        Index("idx_cfg_template_asset_active", "is_active"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    asset_key: Mapped[str] = mapped_column(nullable=False)
    asset_b64: Mapped[str] = mapped_column(Text, nullable=False)
    content_type: Mapped[str] = mapped_column(nullable=False, default="image/png")
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default="true")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
