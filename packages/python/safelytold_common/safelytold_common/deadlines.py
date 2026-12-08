"""Jurisdiction-aware statutory and policy clocks for case handling.

Each case carries a small set of response clocks derived from the legal pack
for its jurisdiction: an initial risk review, an acknowledgement to the
reporter, (where the law sets one) a decision notice, and feedback on the
action taken. Clocks are *computed*, never stored, from the case's receipt
time and the milestone timestamps recorded on the case, so changing a pack
re-evaluates every open case consistently and nothing drifts.

Every clock states its ``basis``: ``statutory`` when the duration comes from
legislation in the pack's jurisdiction, ``policy`` when it is a SafelyTold
default the tenant may tighten. Packs remain ``legal-review-required``: the
durations below mirror ``legal-packs/*.yaml`` (a test keeps them in step) and
must be confirmed by local counsel before go-live. Nothing here is legal advice.

This module is pure (no I/O) so it can run inside services, Temporal workers
and tests alike.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

EU_MEMBER_STATES = frozenset({
    'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'EL', 'GR', 'HU', 'IE',
    'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
})

# Fraction of a clock's duration after which an unmet clock is "at risk".
AT_RISK_FRACTION = 0.75


@dataclass(frozen=True)
class ClockRule:
    key: str
    label: str
    hours: int
    basis: str  # 'statutory' | 'policy'
    reference: str
    # Milestone that satisfies the clock, and the milestone the clock starts
    # from ('received' = case creation). ``fallback_start_hours`` lets a clock
    # start from receipt + N hours when its start milestone is never recorded
    # (EU feedback runs from acknowledgement, or receipt + 7 days without one).
    satisfied_by: str
    starts_from: str = 'received'
    fallback_start_hours: int | None = None


@dataclass(frozen=True)
class Regime:
    pack: str
    name: str
    rules: tuple[ClockRule, ...]
    retaliation_followup_days: tuple[int, ...] = (7, 30, 90)


def _risk_review(basis_ref: str) -> ClockRule:
    return ClockRule('risk_review', 'Initial risk review', 24, 'policy', basis_ref, 'risk_reviewed')


REGIMES: dict[str, Regime] = {
    'eu': Regime('eu', 'EU Whistleblowing Directive baseline', (
        _risk_review('SafelyTold safety standard'),
        ClockRule('acknowledgement', 'Acknowledge receipt to reporter', 7 * 24, 'statutory',
                  'Directive (EU) 2019/1937 art. 9(1)(b)', 'acknowledged'),
        ClockRule('feedback', 'Feedback on action taken', 90 * 24, 'statutory',
                  'Directive (EU) 2019/1937 art. 9(1)(f)', 'feedback_provided',
                  starts_from='acknowledged', fallback_start_hours=7 * 24),
    )),
    'za': Regime('za', 'South Africa (PDA / POPIA)', (
        _risk_review('SafelyTold safety standard'),
        ClockRule('acknowledgement', 'Acknowledge receipt to reporter', 7 * 24, 'policy',
                  'SafelyTold default; legal pack acknowledgement_hours', 'acknowledged'),
        ClockRule('decision_notice', 'Decide to investigate or refer, and inform reporter', 21 * 24,
                  'statutory', 'Protected Disclosures Act 26 of 2000 s 3B(1)', 'decision_communicated'),
        ClockRule('feedback', 'Feedback on outcome', 90 * 24, 'policy',
                  'SafelyTold default; PDA s 3B(3) requires outcome notice', 'feedback_provided'),
    )),
    'uk': Regime('uk', 'United Kingdom (PIDA) good practice', (
        _risk_review('SafelyTold safety standard'),
        ClockRule('acknowledgement', 'Acknowledge receipt to reporter', 7 * 24, 'policy',
                  'BSI PAS/ISO 37002 good practice', 'acknowledged'),
        ClockRule('feedback', 'Feedback on action taken', 90 * 24, 'policy',
                  'ISO 37002 good practice', 'feedback_provided', starts_from='acknowledged',
                  fallback_start_hours=7 * 24),
    )),
    'us': Regime('us', 'United States (SOX / Dodd-Frank) good practice', (
        _risk_review('SafelyTold safety standard'),
        ClockRule('acknowledgement', 'Acknowledge receipt to reporter', 7 * 24, 'policy',
                  'SOX s 301 audit-committee procedures; good practice', 'acknowledged'),
        ClockRule('feedback', 'Feedback on action taken', 90 * 24, 'policy',
                  'Good practice', 'feedback_provided', starts_from='acknowledged',
                  fallback_start_hours=7 * 24),
    )),
    'global': Regime('global', 'Global baseline (ISO 37002)', (
        _risk_review('SafelyTold safety standard'),
        ClockRule('acknowledgement', 'Acknowledge receipt to reporter', 7 * 24, 'policy',
                  'ISO 37002 good practice', 'acknowledged'),
        ClockRule('feedback', 'Feedback on action taken', 90 * 24, 'policy',
                  'ISO 37002 good practice', 'feedback_provided', starts_from='acknowledged',
                  fallback_start_hours=7 * 24),
    )),
}

MILESTONES = ('risk_reviewed', 'acknowledged', 'decision_communicated', 'feedback_provided')
SEVERITY_WEIGHT = {'critical': 400, 'high': 250, 'medium': 120, 'low': 60}
STATE_WEIGHT = {'breached': 1000, 'at_risk': 500, 'running': 0, 'met': 0, 'met_late': 0,
                'closed_unmet': 0, 'not_started': 0}


def regime_for(jurisdiction_code: str | None) -> Regime:
    """Map a case jurisdiction (ISO country, pack id or 'EU') to its regime."""
    code = (jurisdiction_code or '').strip().upper()
    if code in {'EU', 'EEA'} or code in EU_MEMBER_STATES:
        return REGIMES['eu']
    if code in {'ZA', 'RSA'}:
        return REGIMES['za']
    if code in {'UK', 'GB'}:
        return REGIMES['uk']
    if code in {'US', 'USA'}:
        return REGIMES['us']
    return REGIMES['global']


def _aware(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def evaluate_clocks(
    jurisdiction_code: str | None,
    received_at: datetime,
    milestones: dict[str, datetime | None],
    *,
    closed_at: datetime | None = None,
    now: datetime | None = None,
) -> list[dict[str, Any]]:
    """Evaluate each clock for one case.

    States: ``met`` (satisfied before due), ``met_late`` (satisfied after due),
    ``breached`` (unsatisfied and overdue), ``at_risk`` (unsatisfied, past
    :data:`AT_RISK_FRACTION` of its window), ``running``, ``not_started`` (its
    start milestone has not happened and it has no fallback) or
    ``closed_unmet`` (the case closed before the clock fell due without the
    milestone). A closed case stops every unmet clock at ``closed_at``: closure
    after the due date without the milestone is still reported as breached.
    """
    current = _aware(now) or datetime.now(UTC)
    received = _aware(received_at)
    assert received is not None
    stop = _aware(closed_at)
    marks = {name: _aware(value) for name, value in milestones.items()}
    marks['received'] = received
    clocks: list[dict[str, Any]] = []
    for rule in regime_for(jurisdiction_code).rules:
        start = marks.get(rule.starts_from)
        if start is None and rule.fallback_start_hours is not None:
            start = received + timedelta(hours=rule.fallback_start_hours)
        satisfied = marks.get(rule.satisfied_by)
        clock: dict[str, Any] = {
            'key': rule.key, 'label': rule.label, 'basis': rule.basis, 'reference': rule.reference,
            'hours': rule.hours, 'satisfied_by': rule.satisfied_by, 'started_at': start,
            'due_at': None, 'satisfied_at': satisfied, 'state': 'not_started',
            'remaining_hours': None,
        }
        if start is None:
            clocks.append(clock)
            continue
        due = start + timedelta(hours=rule.hours)
        clock['due_at'] = due
        if satisfied is not None:
            clock['state'] = 'met' if satisfied <= due else 'met_late'
            clock['remaining_hours'] = 0.0
        else:
            reference = min(current, stop) if stop else current
            remaining = (due - reference).total_seconds() / 3600
            clock['remaining_hours'] = round(remaining, 1)
            elapsed_fraction = 1 - remaining / rule.hours
            if remaining < 0:
                clock['state'] = 'breached'
            elif stop is not None:
                # Closed before the clock fell due without its milestone: not a
                # breach, but surfaced so a reviewer can see feedback was skipped.
                clock['state'] = 'closed_unmet'
                clock['remaining_hours'] = None
            elif elapsed_fraction >= AT_RISK_FRACTION:
                clock['state'] = 'at_risk'
            else:
                clock['state'] = 'running'
        clocks.append(clock)
    return clocks


def overall_state(clocks: list[dict[str, Any]]) -> str:
    states = {clock['state'] for clock in clocks}
    for state in ('breached', 'at_risk', 'running'):
        if state in states:
            return state
    return 'met'


def next_due(clocks: list[dict[str, Any]]) -> datetime | None:
    pending = [c['due_at'] for c in clocks if c['state'] in {'running', 'at_risk', 'breached'} and c['due_at']]
    return min(pending) if pending else None


def priority_score(severity_band: str, clocks: list[dict[str, Any]], immediate_risk: bool = False) -> int:
    """Rank open work: breached and at-risk clocks first, then severity, then urgency.

    The score orders a queue; it is never shown as a judgement about a person
    or about whether a report is true.
    """
    score = SEVERITY_WEIGHT.get(severity_band, 100)
    score += max((STATE_WEIGHT[c['state']] for c in clocks), default=0)
    pending = [c['remaining_hours'] for c in clocks if c['state'] in {'running', 'at_risk'}]
    if pending:
        score += max(0, 200 - int(min(pending)))  # sooner deadline, higher rank
    if immediate_risk:
        score += 600
    return score


def workflow_targets(jurisdiction_code: str | None, received_at: datetime) -> tuple[datetime, datetime]:
    """Acknowledgement and resolution due dates to seed the Temporal workflow."""
    received = _aware(received_at) or datetime.now(UTC)
    rules = {rule.key: rule for rule in regime_for(jurisdiction_code).rules}
    ack = rules['acknowledgement']
    feedback = rules['feedback']
    ack_due = received + timedelta(hours=ack.hours)
    start = ack_due if feedback.starts_from == 'acknowledged' else received
    return ack_due, start + timedelta(hours=feedback.hours)
