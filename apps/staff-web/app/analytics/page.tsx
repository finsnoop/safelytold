'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Alert, Badge, Button, EmptyState, Modal, PageHeader, Panel, Segmented } from '@safelytold/ui/components';
import { BreakdownList, Delta, LineChart, Sparkline, type LinePoint } from '@safelytold/ui/charts';
import {
  exportAnalyticsCsv,
  getAnalyticsDashboard,
  getAnalyticsMetrics,
  type AnalyticsDashboard,
  type AnalyticsMetricDashboard,
  type AnalyticsMetricMeta,
  type AnalyticsPeriodPoint,
} from '@safelytold/ui/api';
import { useSession, useToast } from '@safelytold/ui/context';

const RANGES = [
  { value: 30, label: '30 days' },
  { value: 90, label: '90 days' },
  { value: 180, label: '180 days' },
  { value: 365, label: '1 year' },
] as const;

function toLinePoints(metric: AnalyticsMetricDashboard): LinePoint[] {
  return (metric.periods ?? []).map((p) => ({
    period: p.period,
    value: p.value,
    suppressed: p.suppressed,
    spike: p.spike,
    spikeReasons: p.spike_reasons,
    deltaAbs: p.delta,
    deltaPct: p.delta_pct,
  }));
}

function cohortLabel(cohort: { dimensions: Record<string, string> }, labels: Record<string, string> | undefined): string {
  const entries = Object.entries(cohort.dimensions ?? {});
  if (!entries.length) return 'All';
  return entries.map(([k, v]) => `${labels?.[k] ?? k}: ${v}`).join(' · ');
}

export default function AnalyticsPage() {
  const { session } = useSession();
  const { push } = useToast();
  const [meta, setMeta] = useState<AnalyticsMetricMeta[]>([]);
  const [dashboard, setDashboard] = useState<AnalyticsDashboard | null>(null);
  const [range, setRange] = useState<(typeof RANGES)[number]['value']>(90);
  const [selected, setSelected] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<AnalyticsPeriodPoint | null>(null);
  const [exporting, setExporting] = useState(false);

  const end = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const start = useMemo(
    () => new Date(Date.now() - range * 86400000).toISOString().slice(0, 10),
    [range],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [catalogue, data] = await Promise.all([
        getAnalyticsMetrics(session),
        getAnalyticsDashboard(start, end, session),
      ]);
      setMeta(catalogue.metrics);
      setDashboard(data);
      setSelected((current) =>
        current && data.metrics[current] ? current : Object.keys(data.metrics)[0] ?? '',
      );
    } catch (e) {
      push(e instanceof Error ? e.message : 'Could not load analytics', 'danger');
    } finally {
      setLoading(false);
    }
  }, [session.accessToken, session.tenantId, start, end, push]);

  useEffect(() => {
    void load();
  }, [load]);

  const downloadCsv = useCallback(async () => {
    setExporting(true);
    try {
      const blob = await exportAnalyticsCsv(start, end, session);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `safelytold-analytics-${start}-${end}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      push('CSV export downloaded', 'ok');
    } catch (e) {
      push(e instanceof Error ? e.message : 'Export failed', 'danger');
    } finally {
      setExporting(false);
    }
  }, [start, end, session, push]);

  const metrics: Record<string, AnalyticsMetricDashboard> = dashboard?.metrics ?? {};
  const active = selected ? metrics[selected] : undefined;
  const activeMeta = meta.find((m) => m.name === selected);
  const dimLabels = active?.dimension_labels ?? activeMeta?.dimension_labels ?? {};

  const sparklineFor = (metric: AnalyticsMetricDashboard) =>
    metric.periods.map((p) => p.value);

  const detailCohorts = detail?.cohorts ?? [];

  return (
    <main className="shell">
      <PageHeader
        eyebrow="Organisational analytics"
        title="Integrity pulse"
        subtitle="De-identified, cohort-suppressed metrics with spike detection and period-over-period comparison."
        actions={
          <div className="row" style={{ gap: 10 }}>
            <Segmented
              ariaLabel="Reporting window"
              options={RANGES.map((r) => ({ value: String(r.value), label: r.label }))}
              value={String(range)}
              onChange={(v) => setRange(Number(v) as typeof range)}
            />
            <Link
              className="btn btn-secondary btn-md"
              href={`/analytics/report?start=${start}&end=${end}`}
            >
              Board report
            </Link>
            <Button variant="secondary" onClick={() => void downloadCsv()} loading={exporting}>
              Export CSV
            </Button>
            <Button variant="secondary" onClick={() => void load()} loading={loading}>
              Refresh
            </Button>
          </div>
        }
      />

      <Alert tone="warn" title="Small cohorts are suppressed">
        The analytics service enforces a minimum privacy threshold of {dashboard?.privacy_threshold ?? 5}
        {' '}and never returns narratives. Suppressed periods and categories are excluded from totals,
        spikes and drill-downs.
      </Alert>

      {loading && !dashboard ? (
        <Panel>
          <p className="muted">Loading metrics…</p>
        </Panel>
      ) : (
        <>
          <div className="metric-grid">
            {Object.entries(metrics).map(([name, metric]) => (
              <button
                key={name}
                type="button"
                className={`metric-card${active?.metric === name ? ' metric-card-active' : ''}`}
                onClick={() => setSelected(name)}
              >
                <span className="metric-card-head">
                  <span className="metric-card-name">{metric.label}</span>
                  {metric.spikes.length > 0 && (
                    <Badge tone="danger">{metric.spikes.length} spike{metric.spikes.length > 1 ? 's' : ''}</Badge>
                  )}
                </span>
                <span className="metric-card-total">
                  {metric.total ?? '—'}
                </span>
                <span className="metric-card-foot">
                  <span className="metric-card-delta">
                    <Delta value={metric.delta} pct={metric.delta_pct} />
                  </span>
                  <Sparkline
                    points={sparklineFor(metric)}
                    tone={(metric.spikes.length > 0 ? 'warn' : 'accent')}
                  />
                </span>
              </button>
            ))}
          </div>

          {active && (
            <>
              <Panel
                title={active.label}
                subtitle={active.description ?? undefined}
                actions={<Badge tone="neutral">trend {String(active.trend ?? 'flat')}</Badge>}
              >
                <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
                  <span className="muted">
                    {new Date(active.period_start + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}
                    {' – '}
                    {new Date(active.period_end + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}
                  </span>
                  {active.spikes.length > 0 && (
                    <span className="muted">{active.spikes.length} period{active.spikes.length > 1 ? 's' : ''} flagged by spike detection</span>
                  )}
                </div>
                <LineChart
                  points={toLinePoints(active)}
                  ariaLabel={`${active.label} trend`}
                  onSelect={(p) => {
                    const match = active.periods.find((x) => x.period === p.period);
                    if (match) setDetail(match);
                  }}
                />
                <p className="field-hint">
                  Click a point to inspect the cohorts behind that period. Red markers are periods
                  flagged by spike detection.
                </p>
              </Panel>

              <div className="split">
                <Panel title="Top cohorts" subtitle="Highest-contribution categories in this window">
                  <BreakdownList
                    items={active.top_cohorts.map((c) => ({
                      label: cohortLabel(c, dimLabels),
                      value: c.value,
                      suppressed: c.suppressed,
                      share: c.share,
                    }))}
                    note={`Categories below ${dashboard?.privacy_threshold ?? 5} are suppressed and excluded from shares.`}
                  />
                </Panel>

                <Panel title="Spike detection" subtitle="Periods statistically or relatively elevated">
                  {active.spikes.length ? (
                    <div className="stack">
                      {active.spikes.map((spike) => (
                        <button
                          key={spike.period}
                          type="button"
                          className="row"
                          style={{ justifyContent: 'space-between', width: '100%', borderRadius: 8, border: '1px solid var(--line)', background: 'transparent', padding: '10px 12px' }}
                          onClick={() => {
                            const match = active.periods.find((x) => x.period === spike.period);
                            if (match) setDetail(match);
                          }}
                        >
                          <span>
                            <strong>{new Date(spike.period + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</strong>
                            <span className="muted" style={{ display: 'block' }}>{spike.reason}</span>
                          </span>
                          <span className="row" style={{ gap: 8 }}>
                            <strong className="tone-danger">{spike.value}</strong>
                            {spike.deviation != null && <Badge tone="danger">+{spike.deviation}σ</Badge>}
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="muted">No periods exceeded the spike threshold in this window.</p>
                  )}
                </Panel>
              </div>
            </>
          )}

          {!active && (
            <EmptyState title="Nothing to report for this window" description="Metrics appear once enough cases exist to publish them above the privacy threshold. Try a longer window." />
          )}
        </>
      )}

      <Modal
        open={detail != null}
        onClose={() => setDetail(null)}
        title={detail ? new Date(detail.period + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'long', day: 'numeric', year: 'numeric' }) : ''}
        size="sm"
      >
        {detail && (
          <div className="stack">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <StatInline label="Total" value={detail.suppressed && detail.value == null ? 'suppressed' : String(detail.value ?? '—')} tone={detail.spike ? 'danger' : 'accent'} />
              <StatInline label="vs previous" value={
                detail.delta == null ? '—' : `${detail.delta > 0 ? '+' : ''}${detail.delta} (${detail.delta_pct != null ? `${detail.delta_pct > 0 ? '+' : ''}${detail.delta_pct.toFixed(1)}%` : '—'})`
              } tone="neutral" />
            </div>
            {detail.spike && (
              <Alert tone="danger" title={detail.spike_reasons[0] ?? 'Spike detected'}>
                This period was flagged by spike detection. Clicking through to the case list can
                establish whether it reflects a real event.
              </Alert>
            )}
            {detailCohorts.length ? (
              <BreakdownList
                items={detailCohorts.map((c) => ({
                  label: cohortLabel(c, dimLabels),
                  value: c.value,
                  suppressed: c.suppressed,
                }))}
                note="Cohorts below the privacy floor are suppressed."
              />
            ) : (
              <p className="muted">No cohorts reached the privacy floor in this period.</p>
            )}
          </div>
        )}
      </Modal>
    </main>
  );
}

function StatInline({ label, value, tone }: { label: string; value: string; tone: 'accent' | 'danger' | 'neutral' }) {
  return (
    <div className="stat">
      <div className={`stat-value ${tone === 'neutral' ? 'muted' : tone === 'danger' ? 'tone-danger' : 'tone-accent'}`}>{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}