from __future__ import annotations

from collections import defaultdict
from datetime import UTC, date, datetime
from typing import Any

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, Field
from safelytold_common.analytics import MetricObservation
from safelytold_common.auth import ContextDep
from safelytold_common.db import session, set_tenant
from safelytold_common.service import create_app
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .dp_routes import ensure_dp_schema, router as dp_router
from .stats import (
    METRIC_ORDER,
    METRICS,
    build_dashboard,
    canonical_metric,
    export_csv,
    thresholded,
)

router = APIRouter(prefix='/v1/analytics', tags=['analytics'])


class ObservationCreate(BaseModel):
    metric: str = Field(pattern=r'^[a-z][a-z0-9_.-]{1,79}$')
    period: date
    dimensions: dict[str, str] = Field(default_factory=dict)
    value: int = Field(ge=0)


async def _observation_rows(database: AsyncSession, context: ContextDep, start: date, end: date) -> list[tuple[str, date, dict[str, str], int]]:
    rows = await database.scalars(
        select(MetricObservation).where(
            MetricObservation.tenant_id == context.tenant_id,
            MetricObservation.period >= start,
            MetricObservation.period <= end,
        )
    )
    return [
        (row.metric, row.period, dict(row.dimensions or {}), row.value)
        for row in rows
    ]


async def _materialise_dashboard(
    database: AsyncSession,
    context: ContextDep,
    start: date,
    end: date,
    threshold: int,
) -> tuple[date, date, dict[str, Any]]:
    """Read the window once and build one dashboard per canonical metric.

    The full catalogue is always materialised so neither the JSON dashboard
    nor the CSV export ever renders a misleading blank for a metric with zero
    rows; empty windows keep a safe, suppressed shape.
    """
    rows = await _observation_rows(database, context, start, end)
    by_canonical: dict[str, list[tuple[date, dict[str, str], int]]] = defaultdict(list)
    for metric, period, dimensions, value in rows:
        canonical = canonical_metric(metric)
        if canonical:
            by_canonical[canonical].append((period, dimensions, value))
    materialised = {
        name: build_dashboard(name, values, threshold, start, end)
        for name, values in sorted(
            by_canonical.items(), key=lambda item: METRIC_ORDER.get(item[0], 99)
        )
    }
    for name in METRICS:
        if name not in materialised:
            materialised[name] = build_dashboard(name, [], threshold, start, end)
    return start, end, materialised


@router.post('/observations', status_code=201)
async def record_observation(body: ObservationCreate, context: ContextDep, database: AsyncSession = Depends(session)):
    await set_tenant(database, context.tenant_id)
    row = MetricObservation(tenant_id=context.tenant_id, **body.model_dump())
    database.add(row); await database.commit(); await database.refresh(row)
    return {'id': row.id, **body.model_dump()}


@router.get('/trends')
async def trends(metric: str, start: date, end: date, context: ContextDep, database: AsyncSession = Depends(session), privacy_threshold: int = Query(5, ge=5, le=100)):
    await set_tenant(database, context.tenant_id)
    rows = list(await database.scalars(select(MetricObservation).where(MetricObservation.tenant_id == context.tenant_id, MetricObservation.metric == metric, MetricObservation.period >= start, MetricObservation.period <= end)))
    by_period: dict[date, list[tuple[dict[str, str], int]]] = defaultdict(list)
    for row in rows: by_period[row.period].append((row.dimensions, row.value))
    return {'metric': metric, 'privacy_threshold': privacy_threshold, 'periods': [{'period': period, 'cohorts': thresholded(values, privacy_threshold)} for period, values in sorted(by_period.items())]}


@router.get('/metrics')
async def metrics_catalogue(context: ContextDep):
    """Canonical metric catalogue with human labels for the dashboard UI."""
    catalogue = [
        {
            'name': name,
            'label': meta['label'],
            'description': meta.get('description'),
            'dimension_labels': meta.get('dimension_labels', {}),
            'aliases': meta.get('aliases', []),
        }
        for name, meta in sorted(METRICS.items(), key=lambda item: (METRIC_ORDER.get(item[0], 99), item[0]))
    ]
    return {'metrics': catalogue, 'privacy_threshold_min': 5}


@router.get('/dashboard')
async def dashboard(start: date, end: date, context: ContextDep, database: AsyncSession = Depends(session), privacy_threshold: int = Query(5, ge=5, le=100)):
    """Time-series, period-over-period deltas, spike detection and top cohorts.

    All observations in the window are read once, then materialised per
    canonical metric. Period totals surface only when at least one cohort is
    above the privacy floor; anything below the floor is suppressed everywhere
    (series points, spikes, totals and rankings).
    """
    await set_tenant(database, context.tenant_id)
    period_start, period_end, metrics = await _materialise_dashboard(database, context, start, end, privacy_threshold)
    return {
        'period_start': period_start,
        'period_end': period_end,
        'generated_at': datetime.now(UTC),
        'privacy_threshold': privacy_threshold,
        'contains_narratives': False,
        'metrics': metrics,
    }


@router.get('/export/csv')
async def export_csv_report(start: date, end: date, context: ContextDep, database: AsyncSession = Depends(session), privacy_threshold: int = Query(5, ge=5, le=100)):
    """Machine-readable export of the same dashboard window, one row per period.

    Suppression flags and deltas travel with the counts so a downstream pivot
    tool respects the same privacy floor the dashboard applies. The filename
    bakes the reporting window in so exports stay distinguishable in mailbox
    and DLP triage.
    """
    await set_tenant(database, context.tenant_id)
    _period_start, _period_end, metrics = await _materialise_dashboard(
        database, context, start, end, privacy_threshold
    )
    payload = {
        'period_start': _period_start,
        'period_end': _period_end,
        'generated_at': datetime.now(UTC),
        'privacy_threshold': privacy_threshold,
        'contains_narratives': False,
        'metrics': metrics,
    }
    filename = f'safelytold-analytics-{start.isoformat()}-{end.isoformat()}.csv'
    return Response(
        content=export_csv(payload),
        media_type='text/csv; charset=utf-8',
        headers={'Content-Disposition': f'attachment; filename="{filename}"'},
    )


@router.get('/management-report')
async def management_report(start: date, end: date, context: ContextDep, database: AsyncSession = Depends(session), privacy_threshold: int = Query(5, ge=5, le=100)):
    await set_tenant(database, context.tenant_id)
    rows = list(await database.scalars(select(MetricObservation).where(MetricObservation.tenant_id == context.tenant_id, MetricObservation.period >= start, MetricObservation.period <= end)))
    metrics: dict[str, list[tuple[dict[str, str], int]]] = defaultdict(list)
    for row in rows: metrics[row.metric].append((row.dimensions, row.value))
    return {'period_start': start, 'period_end': end, 'generated_at': datetime.now(UTC), 'privacy_threshold': privacy_threshold, 'metrics': {name: thresholded(values, privacy_threshold) for name, values in sorted(metrics.items())}, 'contains_narratives': False}


app = create_app('Analytics Service', 'Cohort-thresholded de-identified trends, spikes, management reports and differentially private board releases.', [router, dp_router], on_ready=ensure_dp_schema)