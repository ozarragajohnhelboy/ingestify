import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    DateTime,
    Index,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class GeneratorTemplateAsset(Base):
    __tablename__ = "cfg_template_asset"
    __table_args__ = (
        UniqueConstraint("asset_key", name="uq_cfg_template_asset_key"),
        Index("idx_cfg_template_asset_key", "asset_key"),
        Index("idx_cfg_template_asset_active", "is_active"),
    )

    id: Mapped[uuid.UUID] = mapped_column("temp_asset_id", UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    asset_key: Mapped[str] = mapped_column(nullable=False)
    asset_b64: Mapped[str] = mapped_column(Text, nullable=False)
    content_type: Mapped[str] = mapped_column(nullable=False, default="image/png")
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default="true")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
