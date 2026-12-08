"""Pure event-to-metric mapping for the analytics producer.

Kept dependency-free (stdlib only) so the mapping and the SLA-band rules can
be unit-tested without importing the worker's messaging stack or the shared
event envelope.

SLA banding follows the management-reporting standard: acknowledgement is the
moment a triage case manager first picks a report up (the ``unverified ->
triage`` transition), and resolution is the moment a case closes. Ages are
computed from ``created_at`` carried on the status-change event by the case
service; a missing timestamp simply omits the band dimension so the count
still lands in the metric total.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

# Acknowledgement targets: <= 1 calendar day desired, <= 2 days tolerated.
ACK_BANDS: tuple[tuple[str, timedelta], ...] = (
    ('within_1_day', timedelta(days=1)),
    ('within_2_days', timedelta(days=2)),
)

# Resolution targets by escalating window; anything beyond is an SLA breach.
RESOLUTION_BANDS: tuple[tuple[str, timedelta], ...] = (
    ('within_7_days', timedelta(days=7)),
    ('within_30_days', timedelta(days=30)),
    ('within_90_days', timedelta(days=90)),
)


def _dims(mapping: dict[str, Any]) -> dict[str, str]:
    return {key: str(value) for key, value in mapping.items() if value not in (None, '')}


def _parse_iso(value: Any) -> datetime | None:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(str(value))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed


def ack_band(created_at: datetime | None, now: datetime | None = None) -> str | None:
    """Bucketed time from reporting to first triage acknowledgement."""
    if created_at is None:
        return None
    elapsed = (now or datetime.now(UTC)) - created_at
    for name, window in ACK_BANDS:
        if elapsed <= window:
            return name
    return 'over_2_days'


def resolution_band(created_at: datetime | None, now: datetime | None = None) -> str | None:
    """Bucketed time from reporting to case closure."""
    if created_at is None:
        return None
    elapsed = (now or datetime.now(UTC)) - created_at
    for name, window in RESOLUTION_BANDS:
        if elapsed <= window:
            return name
    return 'over_90_days'


def _observation(metric: str, value: int = 1, **dimensions: Any) -> dict[str, Any]:
    return {'metric': metric, 'dimensions': _dims(dimensions), 'value': value}


def _status_changed(data: dict[str, Any], now: datetime | None = None) -> list[dict[str, Any]]:
    status = data.get('status')
    jobs = [
        _observation(
            'case_transitions',
            status=status,
            previous_status=data.get('previous_status'),
        )
    ]
    created = _parse_iso(data.get('created_at'))
    if status == 'triage':
        jobs.append(
            _observation(
                'cases_acknowledged',
                jurisdiction_code=data.get('jurisdiction_code'),
                severity_band=data.get('severity_band'),
                ack_band=ack_band(created, now),
            )
        )
    elif status == 'closed':
        jobs.append(
            _observation(
                'cases_closed',
                jurisdiction_code=data.get('jurisdiction_code'),
                severity_band=data.get('severity_band'),
                outcome=data.get('outcome'),
                resolution_band=resolution_band(created, now),
            )
        )
    return jobs


def observations_for(
    event_type: str,
    data: dict[str, Any],
    now: datetime | None = None,
) -> list[dict[str, Any]]:
    if event_type == 'case.reported.v1':
        return [
            _observation(
                'cases_reported',
                jurisdiction_code=data.get('jurisdiction_code'),
                mode=data.get('mode'),
                severity=data.get('severity'),
            )
        ]
    if event_type == 'case.status_changed.v1':
        return _status_changed(data, now)
    if event_type == 'mailbox.message.sent.v1':
        return [_observation('mailbox_messages', sender=data.get('sender'))]
    if event_type == 'retaliation.concern_reported.v1':
        return [
            _observation(
                'retaliation_concerns',
                risk_band=data.get('risk_band'),
            )
        ]
    return []