from sqlalchemy import Integer, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class DimDelivBinType(Base):
    __tablename__ = "dim_deliv_bin_type"
    __table_args__ = (UniqueConstraint("bin_category", "bin_name", name="dim_deliv_bin_type_bin_category_bin_name_key"),)

    bin_type_id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    bin_category: Mapped[str] = mapped_column(Text, nullable=False)
    bin_name: Mapped[str] = mapped_column(Text, nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
