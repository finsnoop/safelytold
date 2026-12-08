from pathlib import Path

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from services.case_service.app.main import PublicationCreate, require_role

ROOT = Path(__file__).resolve().parents[1]


class _Context:
    roles: set[str]


def test_publication_summary_rejects_contact_details() -> None:
    with pytest.raises(ValidationError, match='Remove contact details'):
        PublicationCreate(summary='Contact witness at a.person@example.com for details', taxonomy_codes=['fraud'])
    with pytest.raises(ValidationError, match='Remove phone numbers'):
        PublicationCreate(summary='Reach the office on +27 82 555 0147 to continue', taxonomy_codes=['fraud'])


def test_publication_summary_rejects_short_summary() -> None:
    with pytest.raises(ValidationError):
        PublicationCreate(summary='Too short', taxonomy_codes=['fraud'])


def test_publication_summary_strips_whitespace() -> None:
    created = PublicationCreate(
        summary='  A procurement concern was reported and investigated under the proposed policy framework.  ',
        taxonomy_codes=['fraud', 'corruption'],
    )
    assert created.summary == created.summary.strip()
    assert 'fraud' in created.taxonomy_codes


def test_publication_requires_valid_taxonomy() -> None:
    with pytest.raises(ValidationError):
        PublicationCreate(summary='A procurement concern was reported and investigated under the framework.', taxonomy_codes=['not_a_real_code'])


def test_publication_role_gate_denies_other_staff() -> None:
    denied = _Context()
    denied.roles = {'dashboard_viewer'}
    with pytest.raises(HTTPException) as error:
        require_role(denied, {'case_manager', 'decision_maker'})
    assert error.value.status_code == 403


def test_publication_role_gate_allows_controller_roles() -> None:
    for roles in ({'case_manager'}, {'decision_maker'}, {'platform_super_admin'}):
        granted = _Context()
        granted.roles = roles
        require_role(granted, {'case_manager', 'decision_maker'})


def test_publication_routes_present_in_case_service() -> None:
    source = (ROOT / 'services/case_service/app/main.py').read_text(encoding='utf-8')
    assert "/publications'" in source
    assert "get('/public'" in source


def test_public_session_endpoint_present_in_tenancy() -> None:
    source = (ROOT / 'services/tenancy_service/app/reporting.py').read_text(encoding='utf-8')
    assert 'public_interest' in source
    assert 'general_public' in source
    assert 'public_tenant_id' in source


def test_public_case_search_page_present_in_trust_center() -> None:
    source = (ROOT / 'apps/trust-center-web/app/cases/page.tsx').read_text(encoding='utf-8')
    assert 'searchPublicCases' in source
    assert 'Published cases' in (ROOT / 'apps/trust-center-web/app/TrustHeader.tsx').read_text(encoding='utf-8')


def test_staff_draft_does_not_read_generic_records() -> None:
    source = (ROOT / 'apps/staff-web/app/cases/[id]/page.tsx').read_text(encoding='utf-8')
    assert 'getRecord(' not in source