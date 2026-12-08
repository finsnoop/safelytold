from datetime import date, timedelta

from services.analytics_service.app.stats import (
    build_dashboard,
    canonical_metric,
    detect_spikes,
    export_csv,
    metric_aliases,
    metric_points,
    thresholded,
    top_cohorts,
)

DAY = timedelta(days=1)


def _rows(spec: dict[date, list[tuple[dict[str, str], int]]]):
    return [
        (period, dimensions, value)
        for period, values in spec.items()
        for dimensions, value in values
    ]


def test_thresholded_aggregates_and_suppresses_small_cohorts() -> None:
    result = thresholded(
        [({'category': 'fraud'}, 2), ({'category': 'fraud'}, 4), ({'category': 'safety'}, 3)],
        5,
    )
    assert result == [
        {'dimensions': {'category': 'fraud'}, 'value': 6, 'suppressed': False},
        {'dimensions': {'category': 'safety'}, 'value': None, 'suppressed': True},
    ]


def test_canonical_metric_resolves_aliases() -> None:
    assert canonical_metric('cases_reported') == 'cases_reported'
    assert canonical_metric('case.volume') == 'cases_reported'
    assert canonical_metric('case.closed') == 'cases_closed'
    assert canonical_metric('not.a.metric') is None


def test_metric_aliases_expand_both_spellings() -> None:
    assert metric_aliases('cases_reported') == {'cases_reported', 'case.volume'}


def test_detect_spikes_no_flags_on_stable_series() -> None:
    start = date(2026, 1, 1)
    values = [11, 12, 11, 12, 11, 12, 11, 12]
    points = [{'period': start + i * DAY, 'value': v} for i, v in enumerate(values)]
    assert detect_spikes(points, 5) == []


def test_detect_spikes_single_obvious_jump() -> None:
    start = date(2026, 1, 1)
    values = [10, 11, 10, 12, 11, 11]
    points = [{'period': start + i * DAY, 'value': v} for i, v in enumerate(values)]
    points.append({'period': start + 6 * DAY, 'value': 55})  # sharp jump week
    spikes = detect_spikes(points, 5)
    assert len(spikes) == 1
    assert spikes[0]['value'] == 55
    assert spikes[0]['period'] == date(2026, 1, 1) + 6 * DAY
    assert spikes[0]['reason'] in {
        'Sharp increase vs previous period',
        'Statistically elevated',
        'Above running baseline',
    }


def test_detect_spikes_needs_three_points() -> None:
    points = [
        {'period': date(2026, 1, 1), 'value': 3},
        {'period': date(2026, 1, 2), 'value': 80},
    ]
    assert detect_spikes(points, 5) == []


def test_metric_points_delta_and_suppression() -> None:
    start, end = date(2026, 1, 1), date(2026, 1, 6)
    rows = _rows({
        start: [({'channel': 'web'}, 9)],
        start + DAY: [({'channel': 'web'}, 4)],  # below floor -> suppressed
        end: [({'channel': 'web'}, 18)],
    })
    points = metric_points(rows, 5, start, end)
    by_period = {p['period']: p for p in points}
    assert by_period[start]['value'] == 9
    assert by_period[start]['delta_pct'] is None
    assert by_period[start + DAY]['value'] is None
    assert by_period[start + DAY]['suppressed'] is True
    assert by_period[end]['value'] == 18
    assert by_period[end]['delta'] == 9      # vs the last published value
    assert by_period[end]['delta_pct'] == 100.0


def test_top_cohorts_ranks_and_suppresses_below_floor() -> None:
    start = date(2026, 1, 1)
    rows = _rows({
        start: [({'channel': 'web'}, 7), ({'channel': 'hotline'}, 9), ({'channel': 'fax'}, 2)],
    })
    cohorts = top_cohorts(rows, 5)
    assert cohorts[0]['dimensions'] == {'channel': 'hotline'}
    assert cohorts[0]['value'] == 9
    assert cohorts[0]['share'] == 50.0
    assert any(c['suppressed'] and c['value'] is None for c in cohorts)


def test_build_dashboard_shape_and_trend() -> None:
    start, end = date(2026, 1, 1), date(2026, 1, 5)
    rows = _rows({
        start: [({'channel': 'web'}, 10)],
        start + DAY: [({'channel': 'web'}, 12)],
        start + 2 * DAY: [({'channel': 'web'}, 40)],  # spike
        start + 3 * DAY: [({'channel': 'web'}, 11)],
        end: [({'channel': 'web'}, 13)],
    })
    dash = build_dashboard('cases_reported', rows, 5, start, end)
    assert dash['metric'] == 'cases_reported'
    assert dash['label'] == 'Cases reported'
    assert dash['total'] == 86
    assert dash['trend'] == 'up'
    assert len(dash['periods']) == 5
    assert len(dash['spikes']) == 1
    assert dash['spikes'][0]['value'] == 40
    assert dash['top_cohorts'][0]['value'] == 86
    # drill-down cohorts are attached to each period point
    assert all(isinstance(p['cohorts'], list) for p in dash['periods'])

def test_build_dashboard_empty_window_has_safe_shape() -> None:
    start, end = date(2026, 1, 1), date(2026, 1, 3)
    dash = build_dashboard('retaliation_concerns', [], 5, start, end)
    assert dash['total'] is None
    assert dash['spikes'] == []
    assert all(p['value'] is None and p['suppressed'] for p in dash['periods'])


def test_export_csv_one_row_per_period_with_suppression_and_spike() -> None:
    start, end = date(2026, 1, 1), date(2026, 1, 4)
    rows = _rows({
        start: [({'channel': 'web'}, 10)],
        start + DAY: [({'channel': 'web'}, 4)],  # below floor -> suppressed
        start + 2 * DAY: [({'channel': 'web'}, 40)],  # spike
        end: [({'channel': 'web'}, 12)],
    })
    dashboard = {
        'period_start': start.isoformat(),
        'period_end': end.isoformat(),
        'metrics': {'cases_reported': build_dashboard('cases_reported', rows, 5, start, end)},
    }
    lines = export_csv(dashboard).splitlines()
    assert lines[0].startswith('period_start,period_end,metric,metric_label,period,total')
    assert len(lines) == 5  # header + four periods
    suppressed = lines[2].split(',')
    assert suppressed[2:6] == ['cases_reported', 'Cases reported', (start + DAY).isoformat(), '']
    assert 'yes' in lines[2]
    spike = lines[3].split(',')
    assert spike[5] == '40'
    assert 'yes' in lines[3]
    assert 'Sharp increase vs previous period' in lines[3]