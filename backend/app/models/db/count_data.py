"""Deliverable star schema — parallel to raw upload tables, without TRJ/modified columns."""

from __future__ import annotations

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
from sqlalchemy.orm import Mapped, mapped_column, synonym

from app.db import Base


class DimDelivClientInfo(Base):
    """Mirrors dim_client_info (no modified columns on deliverable tables)."""

    __tablename__ = "dim_deliv_client_info"
    __table_args__ = (Index("idx_dim_deliv_client_info_client_id", "client_id"),)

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
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    created_by: Mapped[str | None] = mapped_column(nullable=True)


class DimDelivVehicleType(Base):
    """Mirrors dim_vehicle_type — isolated from raw upload vehicle types."""

    __tablename__ = "dim_deliv_vehicle_type"
    __table_args__ = (
        Index("idx_dim_deliv_vehicle_type_source_system", "source_system"),
        Index("idx_dim_deliv_vehicle_type_manual_count_folder", "manual_count_folder"),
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
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class DimDelivType(Base):
    __tablename__ = "dim_deliv_type"

    deliv_type_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    deliv_type_name: Mapped[str] = mapped_column(nullable=False, unique=True)


class DimDelivZone(Base):
    """Mirrors dim_zone (no modified columns on deliverable tables)."""

    __tablename__ = "dim_deliv_zone"
    __table_args__ = (
        UniqueConstraint("zone_type", "zone_code", name="uq_dim_deliv_zone_type_code"),
        Index("idx_dim_deliv_zone_zone_id", "zone_id"),
        Index("idx_dim_deliv_zone_zone_code", "zone_code"),
    )

    zone_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    zone_code: Mapped[str | None] = mapped_column(nullable=True)
    zone_name: Mapped[str | None] = mapped_column(nullable=True)
    zone_type: Mapped[str | None] = mapped_column(nullable=True)
    created_by: Mapped[str | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class DimDelivProj(Base):
    """Mirrors dim_proj (no modified columns on deliverable tables)."""

    __tablename__ = "dim_deliv_proj"
    __table_args__ = (
        Index("idx_dim_deliv_proj_proj_id", "proj_id"),
        UniqueConstraint("project_code", name="uq_dim_deliv_proj_project_code"),
        Index("idx_dim_deliv_proj_project_code", "project_code"),
        Index("idx_dim_deliv_proj_client_id", "client_id"),
    )

    proj_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    project_code: Mapped[str] = mapped_column(nullable=False)
    client_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_deliv_client_info.client_id", ondelete="SET NULL"),
        nullable=True,
    )
    psu: Mapped[str | None] = mapped_column(nullable=True)
    proj_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    status: Mapped[str | None] = mapped_column(nullable=True)
    active_flag: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default="true")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    created_by: Mapped[str | None] = mapped_column(nullable=True)


class DimDelivLoc(Base):
    """Mirrors dim_loc (no modified columns on deliverable tables)."""

    __tablename__ = "dim_deliv_loc"
    __table_args__ = (
        Index("idx_dim_deliv_loc_proj_id", "proj_id"),
        Index("idx_dim_deliv_loc_zone_id", "zone_id"),
        Index("idx_dim_deliv_loc_loc_index", "loc_index"),
    )

    loc_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    proj_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_deliv_proj.proj_id", ondelete="SET NULL"),
        nullable=True,
    )
    zone_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_deliv_zone.zone_id", ondelete="SET NULL"),
        nullable=True,
    )
    loc_index: Mapped[str | None] = mapped_column(nullable=True)
    loc_city: Mapped[str | None] = mapped_column(nullable=True)
    loc_county: Mapped[str | None] = mapped_column(nullable=True)
    loc_street_ns: Mapped[str | None] = mapped_column(nullable=True)
    loc_street_ew: Mapped[str | None] = mapped_column(nullable=True)
    payload: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class DimDelivJobTrans(Base):
    """Uploaded deliverable file header."""

    __tablename__ = "dim_deliv_job_trans"
    __table_args__ = (
        Index("idx_dim_deliv_job_trans_proj_id", "proj_id"),
        Index("idx_dim_deliv_job_trans_file_hash", "file_hash"),
    )

    trans_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    ingest_id = synonym("trans_id")

    proj_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_deliv_proj.proj_id", ondelete="SET NULL"),
        nullable=True,
    )
    deliv_type_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("dim_deliv_type.deliv_type_id"), nullable=True
    )
    file_name: Mapped[str | None] = mapped_column(nullable=True)
    file_hash: Mapped[str | None] = mapped_column(nullable=True)
    status: Mapped[str] = mapped_column(nullable=False, default="LOADED")
    row_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    payload: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    created_by: Mapped[str | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class DelivJobTrans(Base):
    """One interval row at a location (no TRJ trajectory columns)."""

    __tablename__ = "tbl_deliv_job_trans"
    __table_args__ = (
        Index("idx_tbl_deliv_job_trans_trans_id", "trans_id"),
        Index("idx_tbl_deliv_job_trans_loc_id", "loc_id"),
        Index("idx_tbl_deliv_job_trans_interval", "interval_start"),
    )

    job_txn_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    study_id = synonym("job_txn_id")

    trans_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_deliv_job_trans.trans_id", ondelete="CASCADE"),
        nullable=False,
    )
    ingest_id = synonym("trans_id")

    loc_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_deliv_loc.loc_id", ondelete="SET NULL"),
        nullable=True,
    )
    interval_start: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    payload: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class DelivTransObject(Base):
    """Count/speed fact — mirrors tbl_trans_object without TRJ-only fields."""

    __tablename__ = "tbl_deliv_object"
    __table_args__ = (
        Index("idx_tbl_deliv_object_job_txn_id", "job_txn_id"),
        Index("idx_tbl_deliv_object_movement", "movement"),
        Index("idx_tbl_deliv_object_vehicle_type_id", "vehicle_type_id"),
    )

    trans_obj_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    fact_id = synonym("trans_obj_id")

    job_txn_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("tbl_deliv_job_trans.job_txn_id", ondelete="CASCADE"),
        nullable=False,
    )
    study_id = synonym("job_txn_id")

    entry_name: Mapped[str | None] = mapped_column(nullable=True)
    exit_name: Mapped[str | None] = mapped_column(nullable=True)
    movement: Mapped[str | None] = mapped_column(nullable=True)
    vehicle_type_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_deliv_vehicle_type.vehicle_type_id", ondelete="SET NULL"),
        nullable=True,
    )
    count_value: Mapped[int | None] = mapped_column(Integer, nullable=True)
    speed: Mapped[float | None] = mapped_column(Float, nullable=True)


IngestLog = DimDelivJobTrans
DimStudy = DelivJobTrans
FactCountObservation = DelivTransObject
