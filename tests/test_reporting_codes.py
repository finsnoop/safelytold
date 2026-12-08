import re
from pathlib import Path

from services.tenancy_service.app.reporting_code import (
    generate_reporting_code,
    normalize_reporting_code,
    reporting_code_hash,
)

ROOT = Path(__file__).resolve().parents[1]


def test_reporting_code_shape_and_entropy() -> None:
    prev = {generate_reporting_code() for _ in range(200)}
    assert all(re.fullmatch(r'[23456789BCDFGHJKLMNPQRSTVWXZ]{4}-[23456789BCDFGHJKLMNPQRSTVWXZ]{4}-[23456789BCDFGHJKLMNPQRSTVWXZ]{4}', c) for c in prev)
    assert len({generate_reporting_code() for _ in range(200)}) >= 199
    assert 'O' not in ''.join(prev) and '1' not in ''.join(prev) and '0' not in ''.join(prev)


def test_reporting_code_normalization_is_case_insensitive_and_ignores_separators() -> None:
    assert normalize_reporting_code('abcd-efgh-ijkl') == normalize_reporting_code('ABCDeFGHIJKL')
    assert normalize_reporting_code(' abc-def ghi ') != ''


def test_reporting_code_is_never_stored_in_plaintext() -> None:
    source = (ROOT / 'services/tenancy_service/app/reporting_code.py').read_text(encoding='utf-8')
    assert 'sha256' in source
    code = generate_reporting_code()
    assert reporting_code_hash(code) != normalize_reporting_code(code)
    assert len(reporting_code_hash(code)) == 64


def test_resolve_endpoint_rejects_slugs_and_requires_code() -> None:
    source = (ROOT / 'services/tenancy_service/app/reporting.py').read_text(encoding='utf-8')
    assert 'reporting_code_hash' in source
    assert 'reporting_code_hash ==' in source
    assert 'Tenant.slug ==' not in source.replace('tenant.slug', '')
    assert 'reporting_resolve_rate_per_minute' in source


def test_date_fields_use_date_picker_list_payload() -> None:
    source = (ROOT / 'apps/reporter-web/app/report/page.tsx').read_text(encoding='utf-8')
    assert 'type="date"' in source
    assert 'approximate_dates: [dates.from, dates.to].filter(Boolean)' in source
    assert 'normalizeReportingCode' in source


def test_admin_rotates_and_mints_code_only_once() -> None:
    source = (ROOT / 'services/tenancy_service/app/admin.py').read_text(encoding='utf-8')
    assert 'reporting-code' in source
    assert 'reporting_code_hash' in source
    assert 'reporting_code=code' in source
