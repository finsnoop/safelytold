"""Differentially private board-release endpoints and the ε ledger."""

from __future__ import annotations

import os
from collections import defaultdict
from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, model_validator
from safelytold_common.analytics import MetricObservation
from safelytold_common.auth import ContextDep
from safelytold_common.db import Base, TenantMixin, engine, session, set_tenant
from sqlalchemy import JSON, Date, Float, String, func, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped, mapped_column

from .dp import (
    DEFAULT_QUARTERLY_EPSILON,
    DP_METRICS,
    MAX_EPSILON,
    MIN_EPSILON,
    check_budget,
    quarter_of,
    release_cost,
    release_metric,
)
from .stats import metric_aliases

router = APIRouter(prefix='/v1/analytics/dp', tags=['analytics-dp'])
RELEASE_ROLES = {'tenant_owner', 'tenant_admin', 'ethics_admin', 'privacy_officer', 'platform_super_admin'}
READ_ROLES = RELEASE_ROLES | {'auditor'}


class DpRelease(TenantMixin, Base):
    __tablename__ = 'dp_releases'
    quarter: Mapped[str] = mapped_column(String(8), index=True)
    period_start: Mapped[date] = mapped_column(Date)
    period_end: Mapped[date] = mapped_column(Date)
    epsilon_per_metric: Mapped[float] = mapped_column(Float)
    cost: Mapped[float] = mapped_column(Float)
    metrics: Mapped[list[str]] = mapped_column(JSON)
    result: Mapped[dict[str, Any]] = mapped_column(JSON)
    created_by: Mapped[str] = mapped_column(String(160))
    purpose: Mapped[str] = mapped_column(String(240))


class ReleaseCreate(BaseModel):
    start: date
    end: date
    epsilon: float = Field(ge=MIN_EPSILON, le=MAX_EPSILON)
    metrics: list[str] = Field(default_factory=lambda: list(DP_METRICS), min_length=1, max_length=len(DP_METRICS))
    purpose: str = Field(min_length=3, max_length=240)

    @model_validator(mode='after')
    def valid(self) -> ReleaseCreate:
        if self.end < self.start:
            raise ValueError('end must not precede start')
        unknown = set(self.metrics) - set(DP_METRICS)
        if unknown:
            raise ValueError(f'Metrics not available for private release: {sorted(unknown)}')
        self.metrics = list(dict.fromkeys(self.metrics))
        return self


def quarterly_budget() -> float:
    return float(os.getenv('DP_QUARTERLY_EPSILON', DEFAULT_QUARTERLY_EPSILON))


def require(context, roles: set[str]) -> None:
    if not context.roles.intersection(roles):
        raise HTTPException(403, 'Insufficient role for private analytics releases')


async def spent(database: AsyncSession, tenant_id: UUID, quarter: str) -> float:
    total = await database.scalar(select(func.coalesce(func.sum(DpRelease.cost), 0.0)).where(
        DpRelease.tenant_id == tenant_id, DpRelease.quarter == quarter))
    return float(total or 0.0)


def view(row: DpRelease) -> dict[str, Any]:
    return {'id': row.id, 'quarter': row.quarter, 'period_start': row.period_start,
            'period_end': row.period_end, 'epsilon_per_metric': row.epsilon_per_metric,
            'cost': row.cost, 'metrics': row.metrics, 'purpose': row.purpose,
            'created_by': row.created_by, 'created_at': row.created_at, 'result': row.result}


@router.get('/budget')
async def budget(context: ContextDep, database: AsyncSession = Depends(session)):
    require(context, READ_ROLES)
    await set_tenant(database, context.tenant_id)
    quarter = quarter_of(datetime.now(UTC).date())
    used = await spent(database, context.tenant_id, quarter)
    limit = quarterly_budget()
    return {'quarter': quarter, 'budget': limit, 'spent': round(used, 4),
            'remaining': round(max(0.0, limit - used), 4),
            'metrics': {name: {'dimension': spec['dimension'], 'sensitivity': spec['sensitivity']}
                        for name, spec in DP_METRICS.items()}}


@router.post('/releases', status_code=201)
async def create_release(body: ReleaseCreate, context: ContextDep, database: AsyncSession = Depends(session)):
    require(context, RELEASE_ROLES)
    await set_tenant(database, context.tenant_id)
    # Serialise releases per tenant so two concurrent requests cannot both pass the budget check.
    await database.execute(text('SELECT pg_advisory_xact_lock(hashtext(:key))'),
                           {'key': f'dp-budget:{context.tenant_id}'})
    quarter = quarter_of(datetime.now(UTC).date())
    cost = release_cost(body.metrics, body.epsilon)
    try:
        check_budget(await spent(database, context.tenant_id, quarter), cost, quarterly_budget())
    except PermissionError as error:
        raise HTTPException(409, str(error)) from error
    names = {alias: metric for metric in body.metrics for alias in metric_aliases(metric)}
    rows = await database.scalars(select(MetricObservation).where(
        MetricObservation.tenant_id == context.tenant_id,
        MetricObservation.metric.in_(names),
        MetricObservation.period >= body.start, MetricObservation.period <= body.end))
    grouped: dict[str, list[tuple[dict[str, str], int]]] = defaultdict(list)
    for row in rows:
        grouped[names[row.metric]].append((dict(row.dimensions or {}), row.value))
    result = {
        'mechanism': 'laplace', 'confidence': 0.95, 'contains_narratives': False,
        'metrics': {name: release_metric(name, grouped.get(name, []), body.epsilon) for name in body.metrics},
    }
    row = DpRelease(tenant_id=context.tenant_id, status='released', quarter=quarter,
                    period_start=body.start, period_end=body.end, epsilon_per_metric=body.epsilon,
                    cost=cost, metrics=body.metrics, result=result, created_by=context.subject_id,
                    purpose=body.purpose.strip())
    database.add(row)
    await database.commit()
    await database.refresh(row)
    return view(row)


@router.get('/releases')
async def list_releases(context: ContextDep, database: AsyncSession = Depends(session)):
    """Earlier releases are re-readable at no privacy cost; prefer them to re-querying."""
    require(context, READ_ROLES)
    await set_tenant(database, context.tenant_id)
    rows = await database.scalars(select(DpRelease).where(DpRelease.tenant_id == context.tenant_id)
                                  .order_by(DpRelease.created_at.desc()).limit(100))
    return [view(row) for row in rows]


async def ensure_dp_schema() -> None:
    async with engine().begin() as connection:
        await connection.run_sync(lambda sync: Base.metadata.create_all(
            sync, tables=[DpRelease.__table__], checkfirst=True))
