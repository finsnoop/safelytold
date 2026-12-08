"""Shared case-service domain model.

The event consumer runs against the case database and materialises a
staff-facing :class:`CaseRecord` for every reported concern, so the report
model is shared here instead of being reachable only through the case service
application module.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import JSON, DateTime, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base, TenantMixin


class CaseTrackingRecord(TenantMixin, Base):
    """Case-scoped lifecycle record, read by the case service in its own database.

    The event consumer materialises these de-identified ``case`` entries in the
    same ``domain_records`` table the generic module maps onto. The case service
    uses this local mapping so its critical path never depends on the generic
    domain-record router.
    """
    __tablename__ = 'domain_records'
    kind: Mapped[str] = mapped_column(String(80), index=True)
    payload: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)


class CaseRecord(TenantMixin, Base):
    __tablename__ = 'cases'
    __table_args__ = (UniqueConstraint('tenant_id', 'public_reference', name='uq_case_reference'),)
    public_reference: Mapped[str] = mapped_column(String(32), index=True)
    jurisdiction_code: Mapped[str] = mapped_column(String(12))
    severity_band: Mapped[str] = mapped_column(String(20))
    workflow_id: Mapped[str] = mapped_column(String(80))
    policy_version_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True))
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Response milestones that satisfy the jurisdiction clocks in
    # :mod:`safelytold_common.deadlines`. Each is written once and never moved.
    risk_reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    acknowledged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decision_communicated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    feedback_provided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Recorded closure outcome (see CLOSURE_OUTCOMES); never a judgement of a person.
    outcome: Mapped[str | None] = mapped_column(String(40))

    def milestones(self) -> dict[str, datetime | None]:
        return {
            'risk_reviewed': self.risk_reviewed_at,
            'acknowledged': self.acknowledged_at,
            'decision_communicated': self.decision_communicated_at,
            'feedback_provided': self.feedback_provided_at,
        }


class CasePublication(TenantMixin, Base):
    """Staff-approved, de-identified public record of a case.

    Only the columns below are ever served on the public endpoint; the private
    case narrative is never copied here and never leaves the tenant realm. The
    summary is human-approved before publication and re-read as part of the
    approval flow to keep it free of identifying details.
    """
    __tablename__ = 'case_publications'
    __table_args__ = (UniqueConstraint('tenant_id', 'case_id', name='uq_case_publication_case'),)
    case_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), index=True)
    public_reference: Mapped[str] = mapped_column(String(32), index=True)
    jurisdiction_code: Mapped[str] = mapped_column(String(12))
    severity_band: Mapped[str] = mapped_column(String(20))
    taxonomy_codes: Mapped[list[str]] = mapped_column(JSON, default=list)
    classification: Mapped[str | None] = mapped_column(String(120))
    summary: Mapped[str] = mapped_column(Text)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    unpublished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))