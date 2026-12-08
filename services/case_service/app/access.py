"""Shared route helpers for the case service (tenant ownership, roles, outbox)."""

from __future__ import annotations

from uuid import UUID

from fastapi import HTTPException
from safelytold_common.cases import CaseRecord
from safelytold_common.db import OutboxEvent
from sqlalchemy.ext.asyncio import AsyncSession

ADMIN_ROLES = {'platform_super_admin', 'tenant_admin', 'tenant_owner'}


def require_role(context, allowed: set[str]) -> None:
    if not context.roles.intersection(allowed | ADMIN_ROLES):
        raise HTTPException(403, 'Insufficient case-management role')


async def owned(database: AsyncSession, model, record_id: UUID, tenant_id: UUID):
    row = await database.get(model, record_id)
    if row is None or row.tenant_id != tenant_id:
        raise HTTPException(404, 'Not found')
    return row


def emit(database: AsyncSession, row: CaseRecord, event_type: str, **payload) -> None:
    database.add(OutboxEvent(tenant_id=row.tenant_id, event_type=event_type,
        subject=f'case/{row.id}', payload={'case_id': str(row.id), **payload}))


def case_meta(row: CaseRecord) -> dict[str, str]:
    """SLA-relevant, de-identified metadata carried on lifecycle events.

    ``jurisdiction_code``/``severity_band`` are categorical dimensions and
    ``created_at`` is system metadata, none of which can identify a reporter;
    the producer uses them to bucket acknowledgement/resolution SLA bands.
    """
    return {
        'jurisdiction_code': row.jurisdiction_code,
        'severity_band': row.severity_band,
        'created_at': row.created_at.isoformat(),
    }
