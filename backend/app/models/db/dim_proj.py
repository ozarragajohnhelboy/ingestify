import uuid
from datetime import date, datetime

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    ForeignKey,
    Index,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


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
