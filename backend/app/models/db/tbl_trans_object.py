import uuid

from sqlalchemy import (
    Float,
    ForeignKey,
    Index,
    Integer,
    Text,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


class TransObject(Base):
    __tablename__ = "tbl_trans_object"
    __table_args__ = (
        Index("idx_tbl_trans_object_job_txn_id", "job_txn_id"),
        Index("idx_tbl_trans_object_movement", "movement"),
        Index("idx_tbl_trans_object_vehicle_type_id", "vehicle_type_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        "trans_obj_id",
        UUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    job_txn_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("tbl_job_trans.job_txn_id", ondelete="CASCADE"),
        nullable=False,
    )
    entry_name: Mapped[str | None] = mapped_column(nullable=True)
    exit_name: Mapped[str | None] = mapped_column(nullable=True)
    movement: Mapped[str | None] = mapped_column(nullable=True)
    confidence_value: Mapped[float | None] = mapped_column(Float, nullable=True)
    types: Mapped[str | None] = mapped_column(Text, nullable=True)
    vehicle_type_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("dim_vehicle_type.vehicle_type_id", ondelete="SET NULL"),
        nullable=True,
    )
    count_value: Mapped[int | None] = mapped_column(Integer, nullable=True)
    speed: Mapped[float | None] = mapped_column(Float, nullable=True)

    job_trans: Mapped["JobTrans"] = relationship(back_populates="trans_objects")
    vehicle_type: Mapped["DimVehicleType | None"] = relationship(back_populates="trans_objects")
