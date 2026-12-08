from uuid import uuid4

import pytest

from services.case_service.app.governance import (
    GovernanceError,
    check_closure,
    check_conflict_independence,
    check_link,
    check_milestone,
    check_remediation_transition,
)


def test_closure_requires_outcome():
    with pytest.raises(GovernanceError) as error:
        check_closure(None, [])
    assert error.value.status_code == 422


def test_closure_rejects_unknown_outcome():
    with pytest.raises(GovernanceError):
        check_closure('guilty', [])


def test_closure_blocked_by_unsettled_remediation():
    with pytest.raises(GovernanceError, match='1 remediation'):
        check_closure('unsubstantiated', ['verified', 'done'])
    check_closure('unsubstantiated', ['verified', 'cancelled'])


def test_substantiated_outcome_needs_verified_remediation():
    with pytest.raises(GovernanceError, match='verified remediation'):
        check_closure('substantiated', [])
    with pytest.raises(GovernanceError):
        check_closure('partially_substantiated', ['cancelled'])
    check_closure('substantiated', ['verified'])


def test_out_of_scope_closure_needs_no_remediation():
    check_closure('out_of_scope', [])


def test_milestones_are_write_once_and_ordered():
    with pytest.raises(GovernanceError, match='acknowledged'):
        check_milestone('feedback_provided', {'acknowledged': None}, 'open')
    check_milestone('acknowledged', {}, 'triage')
    with pytest.raises(GovernanceError, match='already recorded'):
        check_milestone('acknowledged', {'acknowledged': 'x'}, 'triage')


def test_closed_case_accepts_only_final_feedback():
    check_milestone('feedback_provided', {'acknowledged': 'x'}, 'closed')
    with pytest.raises(GovernanceError):
        check_milestone('decision_communicated', {'acknowledged': 'x'}, 'closed')


def test_remediation_verification_must_be_independent():
    with pytest.raises(GovernanceError, match='someone other'):
        check_remediation_transition('done', 'verified', actor='alice', completed_by='alice', note='Checked')
    check_remediation_transition('done', 'verified', actor='bob', completed_by='alice', note='Checked')


def test_remediation_cancel_and_verify_need_note():
    with pytest.raises(GovernanceError):
        check_remediation_transition('open', 'cancelled', actor='a', completed_by=None, note='  ')
    with pytest.raises(GovernanceError):
        check_remediation_transition('done', 'verified', actor='b', completed_by='a', note=None)


def test_remediation_cannot_skip_to_verified():
    with pytest.raises(GovernanceError, match='Invalid remediation transition'):
        check_remediation_transition('open', 'verified', actor='b', completed_by=None, note='x')
    with pytest.raises(GovernanceError):
        check_remediation_transition('verified', 'in_progress', actor='b', completed_by='a', note=None)


def test_case_cannot_link_to_itself():
    case = uuid4()
    with pytest.raises(GovernanceError):
        check_link(case, case, 'related')
    with pytest.raises(GovernanceError):
        check_link(case, uuid4(), 'sibling')
    check_link(case, uuid4(), 'duplicate_of')


def test_nobody_clears_their_own_conflict():
    with pytest.raises(GovernanceError):
        check_conflict_independence('Alice@Example.org', 'alice@example.org', 'clear')
    check_conflict_independence('alice', 'alice', 'conflicted')  # self-declaring a conflict is fine
    check_conflict_independence('alice', 'bob', 'clear')
