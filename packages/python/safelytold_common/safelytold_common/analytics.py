"""Shared analytics domain model.

The analytics producer worker and the analytics service both write to the
same metric_observations table (in the analytics database), so the model is
shared instead of being defined twice against the same schema.
"""

from __future__ import annotations

from datetime import UTC, date, datetime
from uuid import UUID, uuid4

from sqlalchemy import Date, DateTime, Integer, JSON, String
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base


class MetricObservation(Base):
    __tablename__ = 'metric_observations'
    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=uuid4)
    tenant_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), index=True)
    metric: Mapped[str] = mapped_column(String(80), index=True)
    period: Mapped[date] = mapped_column(Date, index=True)
    dimensions: Mapped[dict[str, str]] = mapped_column(JSON, default=dict)
    value: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(UTC))