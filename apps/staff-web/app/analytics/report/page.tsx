'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Alert } from '@safelytold/ui/components';
import { getAnalyticsDashboard, type AnalyticsDashboard } from '@safelytold/ui/api';
import { useSession } from '@safelytold/ui/context';

const PRINT_CSS = `
  .report-table { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 8px; }
  .report-table th, .report-table td { border: 1px solid var(--line, #ccc); padding: 6px 8px; text-align: left; vertical-align: top; }
  .report-table th { text-transform: uppercase; letter-spacing: 0.04em; font-size: 11px; }
  .report-metric { margin-bottom: 18px; break-inside: avoid; }
  .report-metric h2 { margin: 0 0 2px; font-size: 15px; }
  .report-metric p { margin: 0; color: var(--muted, #666); font-size: 12px; }
  .report-spikes { color: #b00; }
  @media print {
    .no-print { display: none !important; }
    .report-shell { padding: 0 !important; max-width: none !important; }
  }
`;

function fmtDate(value: string | undefined | null): string {
  if (!value) return '—';
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

function ReportInner() {
  const params = useSearchParams();
  const { session } = useSession();
  const end = params.get('end') ?? new Date().toISOString().slice(0, 10);
  const start = useMemo(
    () => params.get('start') ?? new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10),
    [params],
  );
  const [dashboard, setDashboard] = useState<AnalyticsDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getAnalyticsDashboard(start, end, session)
      .then((data) => {
        if (active) setDashboard(data);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : 'Could not load the report');
      });
    return () => {
      active = false;
    };
  }, [start, end, session]);

  const metrics = dashboard ? Object.values(dashboard.metrics) : [];

  return (
    <main className="shell report-shell">
      <style dangerouslySetInnerHTML={{ __html: PRINT_CSS }} />
      <div className="no-print row" style={{ justifyContent: 'space-between', marginBottom: 16 }}>
        <Link className="btn btn-ghost btn-md" href={`/analytics?`}>
          ← Back to analytics
        </Link>
        <button type="button" className="btn btn-primary btn-md" onClick={() => window.print()}>
          Print / Save as PDF
        </button>
      </div>

      <header style={{ marginBottom: 20 }}>
        <p className="eyebrow">Organisational analytics</p>
        <h1 style={{ margin: '4px 0' }}>Integrity board report</h1>
        <p className="muted" style={{ margin: 0 }}>
          Reporting window {fmtDate(start)} – {fmtDate(end)}
          {dashboard ? ` · generated ${new Date(dashboard.generated_at).toLocaleString()}` : ''}
        </p>
      </header>

      {error && <Alert tone="danger" title="Report unavailable">{error}</Alert>}

      {!dashboard && !error && <p className="muted">Preparing report…</p>}

      {dashboard && (
        <>
          <Alert tone="warn" title="De-identified, cohort-suppressed">
            Counts and trends only. Categories below the privacy threshold of {dashboard.privacy_threshold} are
            suppressed and excluded from totals, spikes and rankings. This report never contains narratives or
            direct identifiers.
          </Alert>

          <section style={{ marginTop: 20 }}>
            {metrics.map((metric) => (
              <div key={metric.metric} className="report-metric">
                <h2>{metric.label}</h2>
                <p>{metric.description}</p>
                <table className="report-table">
                  <tbody>
                    <tr>
                      <th scope="row">Total (window)</th>
                      <td>{metric.total ?? 'suppressed'}</td>
                      <th scope="row">Trend</th>
                      <td>{metric.trend ?? 'flat'}</td>
                    </tr>
                    <tr>
                      <th scope="row">Latest period</th>
                      <td>
                        {metric.latest && metric.latest.value != null
                          ? `${metric.latest.value} (${fmtDate(metric.latest.period)})`
                          : 'suppressed'}
                      </td>
                      <th scope="row">Change vs previous</th>
                      <td>
                        {metric.delta == null
                          ? '—'
                          : `${metric.delta > 0 ? '+' : ''}${metric.delta}${
                              metric.delta_pct != null
                                ? ` (${metric.delta_pct > 0 ? '+' : ''}${metric.delta_pct.toFixed(1)}%)`
                                : ''
                            }`}
                      </td>
                    </tr>
                    <tr>
                      <th scope="row">Spike periods</th>
                      <td className={metric.spikes.length ? 'report-spikes' : undefined}>
                        {metric.spikes.length
                          ? metric.spikes
                              .map((s) => `${fmtDate(s.period)} (${s.value}, ${s.reason})`)
                              .join('; ')
                          : 'None'}
                      </td>
                      <th scope="row">Top cohorts</th>
                      <td>
                        {metric.top_cohorts.length
                          ? metric.top_cohorts
                              .map((c) =>
                                c.suppressed
                                  ? 'suppressed'
                                  : `${Object.values(c.dimensions).join(' / ')}: ${c.value}`,
                              )
                              .join('; ')
                          : '—'}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            ))}
          </section>

          <p className="muted" style={{ marginTop: 16, fontSize: 12 }}>
            Prepared from the SafelyTold analytics service. Retain according to the management-reporting
            standard; ad-hoc exports should be logged by the requesting owner.
          </p>
        </>
      )}
    </main>
  );
}

export default function AnalyticsBoardReportPage() {
  return (
    <Suspense fallback={<main className="shell"><p className="muted">Preparing report…</p></main>}>
      <ReportInner />
    </Suspense>
  );
}