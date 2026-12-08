"""Differentially private board releases with per-tenant privacy-budget accounting.

Small-cell suppression (``thresholded``) stops a single small cohort being
shown, but repeated or overlapping reports can still be *differenced* to
learn about one person: compare this quarter's "harassment, critical, legal
department" with last quarter's and the one new report stands out. For reports
leaving the ethics function (boards, audit committees, regulators) SafelyTold
offers an ε-differentially private release instead:

* Counts are perturbed with the Laplace mechanism, scale = sensitivity / ε,
  sampled from the OS CSPRNG (``secrets``), never ``random``.
* Breakdowns are released only over **fixed, public category domains** declared
  below, with an ``other`` bucket. Releasing only the categories that occur
  would itself leak that someone reported in that category.
* Each released metric's breakdown partitions its contributors, so by parallel
  composition the breakdown costs ε once; the total is the sum of the noisy
  cells (post-processing, free). Metrics are not disjoint (one case is reported,
  acknowledged and closed), so a release costs ε × metrics (sequential composition).
* A tenant has a quarterly ε budget. A release that would exceed it is refused;
  that refusal is the point of the mechanism, not an error to retry around.
* Metrics where one person can contribute an unbounded number of rows
  (transitions, mailbox messages) are not offered.

Contribution bounds (``sensitivity``) are assumptions stated per metric and
must be reviewed with the privacy officer alongside the DPIA.
"""

from __future__ import annotations

import math
import secrets
from collections import defaultdict
from datetime import date
from typing import Any

DEFAULT_QUARTERLY_EPSILON = 4.0
MIN_EPSILON = 0.1
MAX_EPSILON = 2.0
CONFIDENCE = 0.95
OTHER = 'other'

SEVERITY_BANDS = ('low', 'medium', 'high', 'critical')
INTAKE_SEVERITY = ('standard', 'high', 'critical')
REPORTING_MODES = ('anonymous', 'confidential', 'identified')
OUTCOMES = (
    'substantiated', 'partially_substantiated', 'unsubstantiated', 'inconclusive', 'referred',
    'duplicate', 'withdrawn', 'out_of_scope', 'no_action_required',
)

# metric -> (dimension released, its fixed public domain, per-person contribution bound)
DP_METRICS: dict[str, dict[str, Any]] = {
    'cases_reported': {'dimension': 'severity', 'domain': INTAKE_SEVERITY, 'sensitivity': 1},
    'cases_acknowledged': {'dimension': 'severity_band', 'domain': SEVERITY_BANDS, 'sensitivity': 1},
    'cases_closed': {'dimension': 'outcome', 'domain': OUTCOMES, 'sensitivity': 1},
    # A reporter may raise more than one retaliation concern in a quarter; the
    # bound below is an explicit assumption, enforced upstream by the mailbox rate limit.
    'retaliation_concerns': {'dimension': 'risk_band', 'domain': SEVERITY_BANDS, 'sensitivity': 3},
}


def quarter_of(day: date) -> str:
    return f'{day.year}-Q{(day.month - 1) // 3 + 1}'


def _uniform_open() -> float:
    """Uniform on (0, 1) from the CSPRNG; 0 and 1 are excluded."""
    while True:
        value = secrets.randbits(53) / (1 << 53)
        if value > 0.0:
            return value


def laplace(scale: float) -> float:
    """One Laplace(0, scale) sample by inverse transform."""
    u = _uniform_open() - 0.5
    return -scale * math.copysign(1.0, u) * math.log(1 - 2 * abs(u))


def ci_half_width(scale: float, confidence: float = CONFIDENCE) -> float:
    """|noise| <= half-width with probability ``confidence`` for one cell."""
    return scale * math.log(1 / (1 - confidence))


def noisy_count(true_count: int, scale: float, noise: float | None = None) -> int:
    """Perturbed count, post-processed to a non-negative integer."""
    sample = laplace(scale) if noise is None else noise
    return max(0, round(true_count + sample))


def release_metric(
    name: str,
    rows: list[tuple[dict[str, str], int]],
    epsilon: float,
    noise_source=None,
) -> dict[str, Any]:
    """Release one metric's fixed-domain breakdown and derived total.

    ``noise_source`` (callable scale -> float) exists for deterministic tests.
    """
    spec = DP_METRICS[name]
    scale = spec['sensitivity'] / epsilon
    sample = noise_source or laplace
    cells: dict[str, int] = defaultdict(int)
    for dimensions, value in rows:
        key = str(dimensions.get(spec['dimension']) or OTHER)
        cells[key if key in spec['domain'] else OTHER] += value
    released = []
    for category in (*spec['domain'], OTHER):
        released.append({'category': category,
                         'value': noisy_count(cells.get(category, 0), scale, sample(scale))})
    half = ci_half_width(scale)
    return {
        'metric': name,
        'dimension': spec['dimension'],
        'sensitivity': spec['sensitivity'],
        'epsilon': epsilon,
        'noise_scale': round(scale, 4),
        'cell_ci95': round(half, 1),
        # Sum of independent Laplace cells: conservative bound via variance (normal approx).
        'total_ci95': round(1.96 * math.sqrt(2 * len(released)) * scale, 1),
        'cells': released,
        'total': sum(cell['value'] for cell in released),
    }


def release_cost(metrics: list[str], epsilon: float) -> float:
    return round(epsilon * len(metrics), 6)


def check_budget(spent: float, cost: float, budget: float) -> None:
    if cost <= 0:
        raise ValueError('Release cost must be positive')
    if spent + cost > budget + 1e-9:
        raise PermissionError(
            f'Privacy budget exhausted: {spent:.2f} of {budget:.2f} ε spent this quarter; '
            f'this release needs {cost:.2f}. Reuse an earlier release instead of re-querying.')
