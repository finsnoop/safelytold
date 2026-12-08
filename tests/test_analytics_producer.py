from datetime import UTC, datetime, timedelta

from workers.analytics_producer.metrics import (
    ack_band,
    observations_for,
    resolution_band,
)

NOW = datetime(2026, 1, 15, 12, 0, tzinfo=UTC)


def test_report_event_maps_to_cases_reported() -> None:
    output = observations_for('case.reported.v1', {
        'jurisdiction_code': 'ZA', 'mode': 'confidential', 'severity': 'high',
    })
    assert output == [{
        'metric': 'cases_reported',
        'dimensions': {'jurisdiction_code': 'ZA', 'mode': 'confidential', 'severity': 'high'},
        'value': 1,
    }]


def test_triage_transition_emits_acknowledgement_with_sla_band() -> None:
    created = (NOW - timedelta(hours=18)).isoformat()
    output = observations_for('case.status_changed.v1', {
        'previous_status': 'unverified', 'status': 'triage',
        'jurisdiction_code': 'ZA', 'severity_band': 'high', 'created_at': created,
    }, now=NOW)
    assert output == [
        {
            'metric': 'case_transitions',
            'dimensions': {'previous_status': 'unverified', 'status': 'triage'},
            'value': 1,
        },
        {
            'metric': 'cases_acknowledged',
            'dimensions': {'jurisdiction_code': 'ZA', 'severity_band': 'high',
                           'ack_band': 'within_1_day'},
            'value': 1,
        },
    ]


def test_close_transition_emits_closure_with_resolution_band() -> None:
    created = (NOW - timedelta(days=12)).isoformat()
    output = observations_for('case.status_changed.v1', {
        'previous_status': 'investigating', 'status': 'closed',
        'jurisdiction_code': 'ZA', 'severity_band': 'medium', 'created_at': created,
    }, now=NOW)
    metrics = [row['metric'] for row in output]
    assert metrics == ['case_transitions', 'cases_closed']
    closed = output[1]
    assert closed['dimensions'] == {
        'jurisdiction_code': 'ZA', 'severity_band': 'medium', 'resolution_band': 'within_30_days',
    }


def test_other_status_change_emits_transition_only() -> None:
    output = observations_for('case.status_changed.v1', {
        'previous_status': 'open', 'status': 'investigating', 'severity_band': 'low',
    })
    assert [row['metric'] for row in output] == ['case_transitions']


def test_missing_timestamp_keeps_count_without_band_dimension() -> None:
    output = observations_for('case.status_changed.v1', {
        'previous_status': 'unverified', 'status': 'triage',
        'jurisdiction_code': 'ZA', 'severity_band': 'medium',
    })
    acknowledged = [row for row in output if row['metric'] == 'cases_acknowledged'][0]
    assert acknowledged['dimensions'] == {'jurisdiction_code': 'ZA', 'severity_band': 'medium'}


def test_mailbox_and_retaliation_events() -> None:
    assert observations_for('mailbox.message.sent.v1', {'sender': 'reporter'}) == [
        {'metric': 'mailbox_messages', 'dimensions': {'sender': 'reporter'}, 'value': 1},
    ]
    assert observations_for('retaliation.concern_reported.v1', {'risk_band': 'critical'}) == [
        {'metric': 'retaliation_concerns', 'dimensions': {'risk_band': 'critical'}, 'value': 1},
    ]


def test_unknown_event_maps_to_nothing() -> None:
    assert observations_for('something.else.v1', {'x': 'y'}) == []


def test_ack_band_boundaries() -> None:
    assert ack_band(NOW - timedelta(hours=23), NOW) == 'within_1_day'
    assert ack_band(NOW - timedelta(hours=25), NOW) == 'within_2_days'
    assert ack_band(NOW - timedelta(days=3), NOW) == 'over_2_days'
    assert ack_band(None, NOW) is None


def test_resolution_band_boundaries() -> None:
    assert resolution_band(NOW - timedelta(days=7), NOW) == 'within_7_days'
    assert resolution_band(NOW - timedelta(days=30), NOW) == 'within_30_days'
    assert resolution_band(NOW - timedelta(days=90), NOW) == 'within_90_days'
    assert resolution_band(NOW - timedelta(days=120), NOW) == 'over_90_days'
    assert resolution_band(None, NOW) is None