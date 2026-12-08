'use client';

import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Checkbox, EmptyState, Field, Input, PageHeader, Panel, Stat } from '@safelytold/ui/components';
import { createDpRelease, getDpBudget, listDpReleases, type DpBudget, type DpReleaseView } from '@safelytold/ui/api';
import { useSession, useToast } from '@safelytold/ui/context';

const METRIC_LABEL: Record<string, string> = {
  cases_reported: 'Reports received',
  cases_acknowledged: 'Reports acknowledged',
  cases_closed: 'Cases closed',
  retaliation_concerns: 'Retaliation concerns',
};
const RELEASE_ROLES = ['tenant_owner', 'tenant_admin', 'ethics_admin', 'privacy_officer', 'platform_super_admin'];

function pretty(value: string): string {
  return value.replaceAll('_', ' ');
}

function ReleaseCard({ release }: { release: DpReleaseView }) {
  return (
    <Panel
      title={`${release.period_start} to ${release.period_end}`}
      subtitle={`${release.purpose} · ε ${release.epsilon_per_metric} per metric · cost ${release.cost} · ${new Date(release.created_at).toLocaleString()} by ${release.created_by}`}
      actions={<Button size="sm" variant="ghost" onClick={() => window.print()}>Print</Button>}
    >
      <div className="grid">
        {Object.values(release.result.metrics).map((metric) => (
          <div key={metric.metric} className="card" style={{ padding: 14 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <strong>{METRIC_LABEL[metric.metric] ?? pretty(metric.metric)}</strong>
              <Badge tone="violet">≈ {metric.total} ± {metric.total_ci95}</Badge>
            </div>
            <table className="report-table" style={{ width: '100%', marginTop: 8, fontSize: 13 }}>
              <thead><tr><th style={{ textAlign: 'left' }}>{pretty(metric.dimension)}</th><th style={{ textAlign: 'right' }}>Count</th></tr></thead>
              <tbody>
                {metric.cells.map((cell) => (
                  <tr key={cell.category}><td>{pretty(cell.category)}</td><td style={{ textAlign: 'right' }} className="mono">{cell.value}</td></tr>
                ))}
              </tbody>
            </table>
            <p className="muted" style={{ fontSize: 12, margin: '6px 0 0' }}>Each count is within ±{metric.cell_ci95} of the true value 95% of the time.</p>
          </div>
        ))}
      </div>
    </Panel>
  );
}

export default function BoardReleasesPage() {
  const { session } = useSession();
  const { push } = useToast();
  const [budget, setBudget] = useState<DpBudget | null>(null);
  const [releases, setReleases] = useState<DpReleaseView[]>([]);
  const [error, setError] = useState('');
  const [start, setStart] = useState(() => new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10));
  const [end, setEnd] = useState(() => new Date().toISOString().slice(0, 10));
  const [epsilon, setEpsilon] = useState(0.5);
  const [metrics, setMetrics] = useState<string[]>(Object.keys(METRIC_LABEL));
  const [purpose, setPurpose] = useState('Quarterly audit committee report');
  const [busy, setBusy] = useState(false);
  const canRelease = session.roles.some((role) => RELEASE_ROLES.includes(role));

  const load = useCallback(async () => {
    try {
      const [b, r] = await Promise.all([getDpBudget(session), listDpReleases(session)]);
      setBudget(b); setReleases(r); setError('');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load private releases'); }
  }, [session]);

  useEffect(() => { void load(); }, [load]);

  const cost = Math.round(epsilon * metrics.length * 100) / 100;
  const affordable = budget ? cost <= budget.remaining + 1e-9 : false;

  async function release() {
    setBusy(true);
    try {
      await createDpRelease({ start, end, epsilon, metrics, purpose }, session);
      push('Private release created. Share this release; do not re-run it to get new numbers.', 'ok');
      await load();
    } catch (e) { push(e instanceof Error ? e.message : 'Release refused', 'danger'); }
    finally { setBusy(false); }
  }

  return (
    <main className="shell">
      <PageHeader
        eyebrow="Analytics"
        title="Board releases"
        subtitle="Differentially private figures for boards, audit committees and regulators. Calibrated noise stops anyone from working out one person's report by comparing releases."
      />
      {error && <Alert tone="danger" title="Private releases unavailable">{error}</Alert>}
      {budget && (
        <div className="grid">
          <Stat label={`Privacy budget ${budget.quarter}`} value={`${budget.remaining} ε left`} hint={`${budget.spent} of ${budget.budget} spent`} tone={budget.remaining <= 0 ? 'danger' : budget.remaining < 1 ? 'warn' : 'ok'} />
          <Stat label="Releases this quarter" value={releases.filter((r) => r.quarter === budget.quarter).length} hint="Re-reading an existing release is free" />
        </div>
      )}

      {canRelease && (
        <Panel title="New release" subtitle="Lower ε means more noise and stronger privacy. Each selected metric spends ε from the quarter's budget.">
          <div className="grid">
            <Field label="From"><Input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
            <Field label="To"><Input type="date" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
            <Field label={`ε per metric: ${epsilon}`} hint="0.1 (most private) to 2.0 (most precise)">
              <input type="range" min={0.1} max={2} step={0.1} value={epsilon} onChange={(e) => setEpsilon(Number(e.target.value))} style={{ width: '100%' }} aria-label="Epsilon per metric" />
            </Field>
          </div>
          <Field label="Metrics">
            <div className="row" style={{ gap: 16, flexWrap: 'wrap' }}>
              {Object.entries(METRIC_LABEL).map(([key, text]) => (
                <Checkbox key={key} label={text} checked={metrics.includes(key)} onChange={(e) => setMetrics((current) => e.target.checked ? [...current, key] : current.filter((m) => m !== key))} />
              ))}
            </div>
          </Field>
          <Field label="Purpose" required hint="Recorded in the release ledger."><Input value={purpose} onChange={(e) => setPurpose(e.target.value)} /></Field>
          <div className="row" style={{ gap: 12, alignItems: 'center' }}>
            <Button onClick={() => void release()} loading={busy} disabled={!metrics.length || purpose.trim().length < 3 || !affordable || end < start}>Create release (cost {cost} ε)</Button>
            {!affordable && budget && <span className="muted">Not enough budget left this quarter. Reuse an earlier release.</span>}
          </div>
        </Panel>
      )}

      {releases.length === 0 ? (
        <EmptyState title="No private releases yet" description="Releases are kept here and can be re-shared without spending more budget." />
      ) : releases.map((r) => <ReleaseCard key={r.id} release={r} />)}
    </main>
  );
}
