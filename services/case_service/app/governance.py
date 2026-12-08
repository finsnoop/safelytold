"""Pure case-governance rules: milestones, closure, remediation and links.

Kept free of I/O so every rule that protects reporters and subjects of a
report is unit-tested directly. Routes in ``workbench.py`` and ``main.py``
translate a :class:`GovernanceError` into an HTTP 409/422.
"""

from __future__ import annotations

CLOSURE_OUTCOMES = frozenset({
    'substantiated', 'partially_substantiated', 'unsubstantiated', 'inconclusive',
    'referred', 'duplicate', 'withdrawn', 'out_of_scope', 'no_action_required',
})
# Outcomes that say something was found to be wrong: these require at least one
# remediation action, so a substantiated concern can never close with no response.
REMEDIATION_REQUIRED_OUTCOMES = frozenset({'substantiated', 'partially_substantiated'})

MILESTONE_PREREQUISITES = {
    'risk_reviewed': (),
    'acknowledged': (),
    'decision_communicated': ('acknowledged',),
    'feedback_provided': ('acknowledged',),
}
MILESTONE_COLUMNS = {
    'risk_reviewed': 'risk_reviewed_at',
    'acknowledged': 'acknowledged_at',
    'decision_communicated': 'decision_communicated_at',
    'feedback_provided': 'feedback_provided_at',
}

REMEDIATION_TRANSITIONS = {
    'open': {'in_progress', 'done', 'cancelled'},
    'in_progress': {'done', 'cancelled'},
    'done': {'verified', 'in_progress'},
    'verified': set(),
    'cancelled': set(),
}
REMEDIATION_TERMINAL = frozenset({'verified', 'cancelled'})

LINK_RELATIONS = frozenset({'related', 'duplicate_of', 'parent_of'})


class GovernanceError(ValueError):
    def __init__(self, message: str, status_code: int = 409) -> None:
        super().__init__(message)
        self.status_code = status_code


def check_milestone(milestone: str, recorded: dict[str, object | None], case_status: str) -> None:
    if milestone not in MILESTONE_PREREQUISITES:
        raise GovernanceError(f'Unknown milestone: {milestone}', 422)
    if case_status == 'closed' and milestone != 'feedback_provided':
        raise GovernanceError('Closed cases only accept a final feedback milestone')
    if recorded.get(milestone) is not None:
        raise GovernanceError(f'Milestone already recorded: {milestone}')
    missing = [name for name in MILESTONE_PREREQUISITES[milestone] if recorded.get(name) is None]
    if missing:
        raise GovernanceError(f'Record {", ".join(missing)} before {milestone}')


def check_closure(outcome: str | None, remediation_statuses: list[str]) -> None:
    """A case closes only with a recorded outcome and every remediation settled.

    Settled means independently verified as effective, or cancelled with a
    recorded reason. Substantiated outcomes must carry at least one verified
    remediation action.
    """
    if not outcome:
        raise GovernanceError('Record a closure outcome before closing the case', 422)
    if outcome not in CLOSURE_OUTCOMES:
        raise GovernanceError(f'Unknown closure outcome: {outcome}', 422)
    unsettled = [s for s in remediation_statuses if s not in REMEDIATION_TERMINAL]
    if unsettled:
        raise GovernanceError(
            f'{len(unsettled)} remediation action(s) are not yet verified or cancelled')
    if outcome in REMEDIATION_REQUIRED_OUTCOMES and 'verified' not in remediation_statuses:
        raise GovernanceError('A substantiated outcome needs at least one verified remediation action')


def check_remediation_transition(
    current: str, target: str, *, actor: str, completed_by: str | None, note: str | None,
) -> None:
    if target not in REMEDIATION_TRANSITIONS.get(current, set()):
        raise GovernanceError(f'Invalid remediation transition: {current} -> {target}')
    if target == 'verified' and completed_by and actor == completed_by:
        raise GovernanceError('Effectiveness must be verified by someone other than the person who completed the action')
    if target in {'cancelled', 'verified'} and not (note and note.strip()):
        raise GovernanceError(f'A note is required to mark an action {target}', 422)


def check_link(case_id: object, linked_case_id: object, relation: str) -> None:
    if relation not in LINK_RELATIONS:
        raise GovernanceError(f'Unknown link relation: {relation}', 422)
    if case_id == linked_case_id:
        raise GovernanceError('A case cannot be linked to itself', 422)


def check_conflict_independence(candidate: str, reviewer: str, decision: str) -> None:
    """Nobody may clear their own conflict of interest.

    Self-declaring a conflict is always allowed (it can only make routing
    safer); clearing one needs a second person.
    """
    if decision == 'clear' and candidate.strip().lower() == reviewer.strip().lower():
        raise GovernanceError('A conflict check must be cleared by someone other than the candidate')
