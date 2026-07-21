"""Centralized traffic-count star schema (tbl_ingest_log → dim_study → tbl_count_observation)."""

from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import BigInteger, ForeignKey, Integer, Numeric, SmallInteger, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class IngestLog(Base):
    __tablename__ = "tbl_ingest_log"

    ingest_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    file_name: Mapped[str] = mapped_column(String(255), nullable=False)
    file_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    file_size_bytes: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    storage_path: Mapped[str | None] = mapped_column(String(500), nullable=True)
    deliverable_type_detected: Mapped[str | None] = mapped_column(String(40), nullable=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False, server_default="PENDING")
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    row_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
    ingested_at: Mapped[datetime] = mapped_column(nullable=False, server_default=func.now())
    ingested_by: Mapped[str] = mapped_column(String(80), nullable=False, server_default=func.current_user())


class DimStudy(Base):
    __tablename__ = "dim_study"

    study_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    ingest_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("tbl_ingest_log.ingest_id"), nullable=False)
    deliverable_type: Mapped[str] = mapped_column(String(40), nullable=False)
    project_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    segment_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    node_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    station_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    intersection_int_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    location_on: Mapped[str | None] = mapped_column(String(120), nullable=True)
    location_from: Mapped[str | None] = mapped_column(String(120), nullable=True)
    location_to: Mapped[str | None] = mapped_column(String(120), nullable=True)
    city: Mapped[str | None] = mapped_column(String(80), nullable=True)
    borough_code: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    fhwa_code: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    control_type: Mapped[str | None] = mapped_column(String(30), nullable=True)
    latitude: Mapped[Decimal | None] = mapped_column(Numeric(9, 6), nullable=True)
    longitude: Mapped[Decimal | None] = mapped_column(Numeric(9, 6), nullable=True)
    interval_min: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    machine_number: Mapped[str | None] = mapped_column(String(40), nullable=True)
    # Traceability: which uploaded file + worksheet produced this study
    source_file: Mapped[str | None] = mapped_column(String(255), nullable=True)
    worksheet: Mapped[str | None] = mapped_column(String(120), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(nullable=False, server_default=func.now())
    created_by: Mapped[str] = mapped_column(String(80), nullable=False, server_default=func.current_user())
    updated_at: Mapped[datetime | None] = mapped_column(nullable=True)
    updated_by: Mapped[str | None] = mapped_column(String(80), nullable=True)


class DimDelivType(Base):
    __tablename__ = "dim_deliv_type"

    deliv_type_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    deliv_type_name: Mapped[str] = mapped_column(String(40), nullable=False, unique=True)
    description: Mapped[str | None] = mapped_column(String(200), nullable=True)


class DimMovement(Base):
    __tablename__ = "dim_movement"

    movement_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    movement_code: Mapped[str] = mapped_column(String(20), nullable=False, unique=True)
    description: Mapped[str | None] = mapped_column(String(120), nullable=True)
    created_at: Mapped[datetime] = mapped_column(nullable=False, server_default=func.now())
    created_by: Mapped[str] = mapped_column(String(80), nullable=False, server_default=func.current_user())


class DimClass(Base):
    __tablename__ = "dim_class"

    class_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    class_code: Mapped[str] = mapped_column(String(40), nullable=False, unique=True)
    fhwa_class_number: Mapped[int | None] = mapped_column(SmallInteger, nullable=True)
    created_at: Mapped[datetime] = mapped_column(nullable=False, server_default=func.now())
    created_by: Mapped[str] = mapped_column(String(80), nullable=False, server_default=func.current_user())


class DimMetric(Base):
    __tablename__ = "dim_metric"

    metric_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    metric_name: Mapped[str] = mapped_column(String(40), nullable=False, unique=True)
    unit: Mapped[str] = mapped_column(String(20), nullable=False)


class FactCountObservation(Base):
    __tablename__ = "tbl_count_observation"

    fact_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    study_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("dim_study.study_id"), nullable=False)
    ingest_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("tbl_ingest_log.ingest_id"), nullable=False)
    movement_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("dim_movement.movement_id"), nullable=True)
    class_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), ForeignKey("dim_class.class_id"), nullable=True)
    metric_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("dim_metric.metric_id"), nullable=False)
    obs_timestamp: Mapped[datetime] = mapped_column(nullable=False)
    value: Mapped[Decimal] = mapped_column(Numeric(12, 3), nullable=False)
    created_at: Mapped[datetime] = mapped_column(nullable=False, server_default=func.now())
    created_by: Mapped[str] = mapped_column(String(80), nullable=False, server_default=func.current_user())


class AuditLog(Base):
    __tablename__ = "tbl_audit_log"

    audit_id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    table_name: Mapped[str] = mapped_column(String(60), nullable=False)
    record_pk: Mapped[str] = mapped_column(String(40), nullable=False)
    action: Mapped[str] = mapped_column(String(10), nullable=False)
    changed_by: Mapped[str] = mapped_column(String(80), nullable=False, server_default=func.current_user())
    changed_at: Mapped[datetime] = mapped_column(nullable=False, server_default=func.now())
    old_data: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    new_data: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
