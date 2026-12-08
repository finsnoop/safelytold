from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
import yaml
from safelytold_common.deadlines import (
    REGIMES,
    evaluate_clocks,
    next_due,
    overall_state,
    priority_score,
    regime_for,
    workflow_targets,
)

ROOT = Path(__file__).parents[1]
T0 = datetime(2026, 1, 5, 9, 0, tzinfo=UTC)


def clocks_by_key(clocks):
    return {clock['key']: clock for clock in clocks}


@pytest.mark.parametrize(('code', 'pack'), [
    ('DE', 'eu'), ('fr', 'eu'), ('EU', 'eu'), ('ZA', 'za'), ('GB', 'uk'), ('UK', 'uk'),
    ('US', 'us'), ('KE', 'global'), ('', 'global'), (None, 'global'),
])
def test_jurisdiction_maps_to_regime(code, pack):
    assert regime_for(code).pack == pack


def test_eu_acknowledgement_is_statutory_seven_days():
    clocks = clocks_by_key(evaluate_clocks('DE', T0, {}, now=T0 + timedelta(days=1)))
    ack = clocks['acknowledgement']
    assert ack['basis'] == 'statutory'
    assert ack['due_at'] == T0 + timedelta(days=7)
    assert ack['state'] == 'running'


def test_eu_feedback_runs_from_acknowledgement():
    acked = T0 + timedelta(days=2)
    clocks = clocks_by_key(evaluate_clocks('EU', T0, {'acknowledged': acked}, now=T0 + timedelta(days=3)))
    assert clocks['acknowledgement']['state'] == 'met'
    assert clocks['feedback']['due_at'] == acked + timedelta(days=90)


def test_eu_feedback_falls_back_to_receipt_plus_seven_days_without_acknowledgement():
    clocks = clocks_by_key(evaluate_clocks('EU', T0, {}, now=T0 + timedelta(days=100)))
    assert clocks['acknowledgement']['state'] == 'breached'
    assert clocks['feedback']['due_at'] == T0 + timedelta(days=97)
    assert clocks['feedback']['state'] == 'breached'


def test_za_has_statutory_21_day_decision_notice():
    clocks = clocks_by_key(evaluate_clocks('ZA', T0, {}, now=T0 + timedelta(days=17)))
    decision = clocks['decision_notice']
    assert decision['basis'] == 'statutory'
    assert decision['due_at'] == T0 + timedelta(days=21)
    assert decision['state'] == 'at_risk'  # 17/21 days elapsed > 75%


def test_late_milestone_is_recorded_as_met_late():
    clocks = clocks_by_key(evaluate_clocks('EU', T0, {'acknowledged': T0 + timedelta(days=9)}))
    assert clocks['acknowledgement']['state'] == 'met_late'


def test_closed_case_stops_clocks_without_hiding_breaches():
    # Closed on day 3 with no feedback: feedback not yet due, so closed_unmet, not breached.
    early = clocks_by_key(evaluate_clocks('EU', T0, {'acknowledged': T0 + timedelta(days=1)},
                                          closed_at=T0 + timedelta(days=3), now=T0 + timedelta(days=400)))
    assert early['feedback']['state'] == 'closed_unmet'
    # Closed on day 10 without ever acknowledging: acknowledgement breach stands.
    late = clocks_by_key(evaluate_clocks('EU', T0, {}, closed_at=T0 + timedelta(days=10)))
    assert late['acknowledgement']['state'] == 'breached'


def test_naive_datetimes_are_treated_as_utc():
    clocks = evaluate_clocks('EU', T0.replace(tzinfo=None), {}, now=T0 + timedelta(hours=1))
    assert clocks_by_key(clocks)['acknowledgement']['due_at'].tzinfo is not None


def test_overall_state_and_next_due():
    clocks = evaluate_clocks('EU', T0, {}, now=T0 + timedelta(hours=30))
    assert overall_state(clocks) == 'breached'  # 24h risk review missed
    assert next_due(clocks) == T0 + timedelta(hours=24)


def test_priority_puts_breaches_ahead_of_severity():
    now = T0 + timedelta(days=8)
    breached_low = priority_score('low', evaluate_clocks('EU', T0, {}, now=now))
    fresh_critical = priority_score('critical', evaluate_clocks('EU', now, {}, now=now))
    assert breached_low > fresh_critical
    assert priority_score('low', [], immediate_risk=True) > priority_score('critical', [])


def test_workflow_targets_follow_regime():
    ack_due, resolution_due = workflow_targets('ZA', T0)
    assert ack_due == T0 + timedelta(days=7)
    assert resolution_due == T0 + timedelta(days=90)  # ZA feedback runs from receipt
    ack_due, resolution_due = workflow_targets('DE', T0)
    assert resolution_due == T0 + timedelta(days=97)


@pytest.mark.parametrize('pack', sorted(REGIMES))
def test_regimes_match_legal_pack_yaml(pack):
    """The Python clock table and the reviewed legal packs must never drift."""
    sla = yaml.safe_load((ROOT / 'legal-packs' / f'{pack}.yaml').read_text(encoding='utf-8'))['sla']
    rules = {rule.key: rule for rule in REGIMES[pack].rules}
    assert rules['acknowledgement'].hours == sla['acknowledgement_hours']
    assert rules['risk_review'].hours == sla['initial_risk_review_hours']
    assert rules['feedback'].hours == sla['feedback_days'] * 24
    expected_start = 'acknowledged' if sla['feedback_starts_from'] == 'acknowledgement' else 'received'
    assert rules['feedback'].starts_from == expected_start
    if 'decision_notice_days' in sla:
        assert rules['decision_notice'].hours == sla['decision_notice_days'] * 24
    else:
        assert 'decision_notice' not in rules
    assert list(REGIMES[pack].retaliation_followup_days) == sla['retaliation_followup_days']
