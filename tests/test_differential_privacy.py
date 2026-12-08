import math
import statistics
from datetime import date

import pytest

from services.analytics_service.app.dp import (
    DP_METRICS,
    OTHER,
    check_budget,
    ci_half_width,
    laplace,
    noisy_count,
    quarter_of,
    release_cost,
    release_metric,
)


def test_laplace_has_expected_scale():
    scale = 2.0
    samples = [laplace(scale) for _ in range(20000)]
    assert abs(statistics.mean(samples)) < 0.1
    # Mean absolute deviation of Laplace(0, b) is b.
    assert statistics.mean(abs(s) for s in samples) == pytest.approx(scale, rel=0.06)


def test_ci_half_width_matches_laplace_tail():
    scale = 1.5
    half = ci_half_width(scale)
    # P(|X| > t) = exp(-t / b) for Laplace(0, b)
    assert math.exp(-half / scale) == pytest.approx(0.05)


def test_noisy_count_is_non_negative_integer():
    assert noisy_count(1, 1.0, noise=-5.2) == 0
    assert noisy_count(10, 1.0, noise=0.6) == 11


def test_release_uses_fixed_domain_so_absent_categories_still_appear():
    rows = [({'outcome': 'substantiated'}, 3), ({'outcome': 'made_up'}, 2), ({}, 1)]
    result = release_metric('cases_closed', rows, epsilon=1.0, noise_source=lambda scale: 0.0)
    categories = [cell['category'] for cell in result['cells']]
    assert categories == [*DP_METRICS['cases_closed']['domain'], OTHER]
    values = {cell['category']: cell['value'] for cell in result['cells']}
    assert values['substantiated'] == 3
    assert values[OTHER] == 3  # unknown and missing outcomes fold into 'other'
    assert values['withdrawn'] == 0
    assert result['total'] == 6


def test_release_scale_reflects_sensitivity():
    result = release_metric('retaliation_concerns', [], epsilon=0.5, noise_source=lambda scale: 0.0)
    assert result['noise_scale'] == pytest.approx(DP_METRICS['retaliation_concerns']['sensitivity'] / 0.5)


def test_unbounded_contribution_metrics_are_not_offered():
    assert 'case_transitions' not in DP_METRICS
    assert 'mailbox_messages' not in DP_METRICS


def test_budget_uses_sequential_composition():
    assert release_cost(['cases_reported', 'cases_closed'], 0.5) == pytest.approx(1.0)
    check_budget(spent=3.0, cost=1.0, budget=4.0)
    with pytest.raises(PermissionError, match='budget exhausted'):
        check_budget(spent=3.5, cost=1.0, budget=4.0)


@pytest.mark.parametrize(('day', 'quarter'), [
    (date(2026, 1, 1), '2026-Q1'), (date(2026, 3, 31), '2026-Q1'),
    (date(2026, 4, 1), '2026-Q2'), (date(2026, 12, 8), '2026-Q4'),
])
def test_quarter_of(day, quarter):
    assert quarter_of(day) == quarter
