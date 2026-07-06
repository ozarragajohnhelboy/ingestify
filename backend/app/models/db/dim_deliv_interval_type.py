from sqlalchemy import SmallInteger, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class DimDelivIntervalType(Base):
    __tablename__ = "dim_deliv_interval_type"

    interval_type_id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, autoincrement=True)
    interval_type_name: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
