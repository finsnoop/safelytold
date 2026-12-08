"""Pure analytics computations for the dashboard surface.

Everything in this module is I/O-free and takes plain rows of
``(period, dimensions, value)`` so the spike detector, period-over-period
deltas and cohort rankings can be unit-tested without a database.

Privacy model: cohort suppression is applied per observation row before any
aggregation, exactly as the thresholded() rows already do. A period total is
only published when it rests on at least one cohort above the floor; otherwise
it is returned as ``value=None, suppressed=True``. Spike detection runs over
published totals only, so anomalies below the privacy floor are never exposed.
"""

from __future__ import annotations

import csv
import io
import statistics
from collections import defaultdict
from datetime import date, timedelta
from typing import Any

# Canonical metric catalogue. Aliases let older seeds spellings (case.volume,
# case.closed) map onto the names the analytics producer emits today so a
# tenant's history stays coherent after a naming migration.
METRICS: dict[str, dict[str, Any]] = {
    'cases_reported': {
        'label': 'Cases reported',
        'description': 'Reports and concerns received through any channel.',
        'dimension_labels': {
            'channel': 'Channel',
            'jurisdiction_code': 'Jurisdiction',
            'mode': 'Mode',
            'severity': 'Severity',
        },
        'aliases': ['case.volume'],
    },
    'cases_acknowledged': {
        'label': 'Cases acknowledged',
        'description': 'Reports first picked up by a triage case manager, '
                        'by acknowledgement SLA band.',
        'dimension_labels': {
            'jurisdiction_code': 'Jurisdiction',
            'severity_band': 'Severity',
            'ack_band': 'Acknowledgement band',
        },
        'aliases': [],
    },
    'cases_closed': {
        'label': 'Cases closed',
        'description': 'Cases resolved to a decision and closed, by resolution SLA band.',
        'dimension_labels': {
            'outcome': 'Outcome',
            'jurisdiction_code': 'Jurisdiction',
            'severity_band': 'Severity',
            'resolution_band': 'Resolution band',
        },
        'aliases': ['case.closed'],
    },
    'case_transitions': {
        'label': 'Case transitions',
        'description': 'Lifecycle status movements through triage and review.',
        'dimension_labels': {'status': 'Status', 'previous_status': 'Previous status'},
        'aliases': [],
    },
    'mailbox_messages': {
        'label': 'Mailbox messages',
        'description': 'Pseudonymous reporter–platform messages.',
        'dimension_labels': {'sender': 'Sender'},
        'aliases': [],
    },
    'retaliation_concerns': {
        'label': 'Retaliation concerns',
        'description': 'Anti-retaliation concerns logged against risk bands.',
        'dimension_labels': {'risk_band': 'Risk band'},
        'aliases': [],
    },
}

METRIC_ORDER: dict[str, int] = {name: index for index, name in enumerate(METRICS)}

DEFAULT_SPIKE_Z = 1.5
DEFAULT_SPIKE_RATIO = 1.5
DEFAULT_MAX_SPIKE_COHORTS = 8


def canonical_metric(name: str) -> str | None:
    """Resolve a raw metric name to its canonical form (alias-aware)."""
    if name in METRICS:
        return name
    for canonical, meta in METRICS.items():
        if name in meta['aliases']:
            return canonical
    return None


def metric_aliases(canonical: str) -> set[str]:
    """Names that must be read together to materialise one canonical metric."""
    meta = METRICS.get(canonical)
    return {canonical, *((meta or {}).get('aliases') or [])}


def thresholded(rows: list[tuple[dict[str, str], int]], threshold: int) -> list[dict[str, Any]]:
    """Aggregate equal dimensions and suppress cohorts below the privacy floor."""
    totals: dict[tuple[tuple[str, str], ...], int] = defaultdict(int)
    for dimensions, value in rows:
        totals[tuple(sorted(dimensions.items()))] += value
    return [
        {
            'dimensions': dict(key),
            'value': value if value >= threshold else None,
            'suppressed': value < threshold,
        }
        for key, value in sorted(totals.items())
    ]


def _round1(value: float) -> float:
    return round(value, 1)


def detect_spikes(
    points: list[dict[str, Any]],
    threshold: int,
    z_floor: float = DEFAULT_SPIKE_Z,
    ratio_floor: float = DEFAULT_SPIKE_RATIO,
) -> list[dict[str, Any]]:
    """Flag periods whose published total is statistically or relatively elevated.

    ``points`` must be sorted by period and contain published (non-suppressed)
    values. Requires at least three published periods to establish a baseline,
    otherwise no spike is reported.
    """
    values = [p['value'] for p in points if p.get('value') is not None]
    if len(values) < 3:
        return []
    mean = statistics.mean(values)
    std = statistics.stdev(values) if len(values) > 1 else 0.0
    spikes: list[dict[str, Any]] = []
    prev_value: int | None = None
    for point in points:
        value = point.get('value')
        if value is None:
            continue
        z = (value - mean) / std if std else 0.0
        jumps_above_threshold = False
        ratio: float | None = None
        if prev_value is not None and prev_value > 0:
            ratio = value / prev_value
            jumps_above_threshold = (value - prev_value) >= threshold
        reasons: list[str] = []
        if std and z >= z_floor and ratio is not None and ratio >= ratio_floor:
            reasons.append('Above running baseline')
        if ratio is not None and ratio >= 2.0 and jumps_above_threshold:
            reasons.append('Sharp increase vs previous period')
        if std and z >= 2.0:
            reasons.append('Statistically elevated')
        if reasons:
            spikes.append({
                'period': point['period'],
                'value': value,
                'deviation': round(z, 2) if std else None,
                'reason': reasons[0],
            })
        prev_value = value
    return spikes


def _delta(previous: int | None, current: int) -> tuple[int | None, float | None]:
    if previous is None:
        return None, None
    step = current - previous
    pct = _round1(step / previous * 100) if previous else None
    return step, pct


def _trend(pct: float | None) -> str:
    if pct is None or abs(pct) < 5:
        return 'flat'
    return 'up' if pct > 0 else 'down'


def metric_points(
    rows: list[tuple[date, dict[str, str], int]],
    threshold: int,
    period_start: date,
    period_end: date,
) -> list[dict[str, Any]]:
    """Build one point per period inside [period_start, period_end].

    Empty periods become zero-value points so charts render a continuous
    timeline; zero is always above the floor (0 < threshold is suppressed by
    thresholded, so we publish 0 explicitly).
    """
    by_period: dict[date, list[tuple[dict[str, str], int]]] = defaultdict(list)
    for period, dimensions, value in rows:
        by_period[period].append((dimensions, value))
    points: list[dict[str, Any]] = []
    cursor = period_start
    while cursor <= period_end:
        raw = by_period.pop(cursor, [])
        cohorts = thresholded(raw, threshold) if raw else []
        published = [c for c in cohorts if not c['suppressed']]
        total = sum(c['value'] for c in published) if published else None
        points.append({
            'period': cursor,
            'value': total,
            'suppressed': not published,
            'cohort_count': len(cohorts),
            'delta': None,
            'delta_pct': None,
            'spike': False,
            'spike_reasons': [],
            'cohorts': cohorts,
        })
        cursor += timedelta(days=1)
    _apply_deltas(points)
    return points


def _apply_deltas(points: list[dict[str, Any]]) -> None:
    previous_value: int | None = None
    for point in points:
        if point['value'] is None:
            continue
        step, pct = _delta(previous_value, point['value'])
        point['delta'] = step
        point['delta_pct'] = pct
        previous_value = point['value']


def annotate_spikes(points: list[dict[str, Any]], spikes: list[dict[str, Any]]) -> None:
    by_period: dict[Any, dict[str, Any]] = {s['period']: s for s in spikes}
    for point in points:
        marker = by_period.get(point['period'])
        if marker:
            point['spike'] = True
            point['spike_reasons'] = [marker['reason']]


def top_cohorts(
    rows: list[tuple[date, dict[str, str], int]],
    threshold: int,
    limit: int = DEFAULT_MAX_SPIKE_COHORTS,
) -> list[dict[str, Any]]:
    """Rank dimension combinations across the whole window by total value."""
    totals: dict[tuple[tuple[str, str], ...], int] = defaultdict(int)
    for _period, dimensions, value in rows:
        totals[tuple(sorted(dimensions.items()))] += value
    ranked = sorted(totals.items(), key=lambda item: item[1], reverse=True)
    grand = sum(value for _key, value in ranked)
    return [
        {
            'dimensions': dict(key),
            'value': value if value >= threshold else None,
            'suppressed': value < threshold,
            'share': _round1(value / grand * 100) if grand else None,
        }
        for key, value in ranked[:limit]
    ]


def build_dashboard(
    canonical: str,
    rows: list[tuple[date, dict[str, str], int]],
    threshold: int,
    period_start: date,
    period_end: date,
    cohort_limit: int = DEFAULT_MAX_SPIKE_COHORTS,
) -> dict[str, Any]:
    """Assemble the full dashboard shape for one canonical metric."""
    meta = METRICS[canonical]
    points = metric_points(rows, threshold, period_start, period_end)
    published = [p for p in points if p['value'] is not None]
    spikes = detect_spikes(published or points, threshold)
    annotate_spikes(points, spikes)

    latest = points[-1] if points else None
    previous = None
    if published:
        previous = published[-2] if len(published) >= 2 else None

    total = sum(p['value'] for p in published) if published else None
    delta = latest['delta'] if latest else None
    delta_pct = latest['delta_pct'] if latest else None

    return {
        'metric': canonical,
        'label': meta['label'],
        'description': meta.get('description'),
        'dimension_labels': meta['dimension_labels'],
        'total': total,
        'latest': latest,
        'previous': previous,
        'delta': delta,
        'delta_pct': delta_pct,
        'trend': _trend(delta_pct),
        'period_start': period_start,
        'period_end': period_end,
        'periods': [
            {'period': p['period'].isoformat(), 'cohorts': p['cohorts'],
             **{k: v for k, v in p.items() if k not in ('cohorts', 'period')}}
            for p in points
        ],
        'spikes': spikes,
        'top_cohorts': top_cohorts(rows, threshold, cohort_limit),
    }


CSV_COLUMNS = [
    'period_start', 'period_end', 'metric', 'metric_label', 'period',
    'total', 'delta', 'delta_pct', 'trend', 'spike', 'spike_reason',
    'suppressed', 'cohort_count',
]


def export_csv(dashboard: dict[str, Any]) -> str:
    """Flatten a dashboard window into one CSV row per metric per period.

    Keeps the management-reporting contract: counts and trends only, with a
    period, a comparison (delta vs the previous published period), a
    suppression flag and no narratives or identifiers. A suppressed period
    carries an empty total so downstream tools never mistake it for zero.
    """
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(CSV_COLUMNS)
    for canonical, metric in dashboard['metrics'].items():
        for point in metric['periods']:
            writer.writerow([
                dashboard['period_start'],
                dashboard['period_end'],
                canonical,
                metric['label'],
                point['period'],
                point.get('value') if point.get('value') is not None else '',
                point.get('delta') if point.get('delta') is not None else '',
                point.get('delta_pct') if point.get('delta_pct') is not None else '',
                point.get('trend') if 'trend' in point else metric.get('trend', ''),
                'yes' if point.get('spike') else 'no',
                '; '.join(point.get('spike_reasons') or []),
                'yes' if point.get('suppressed') else 'no',
                point.get('cohort_count', 0),
            ])
    return buffer.getvalue()