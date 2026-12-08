'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Button, PageHeader, Panel, Stat, StatusPill } from '@safelytold/ui/components';
import { listCases, listSecurityAlerts, type CaseView } from '@safelytold/ui/api';
import { useSession } from '@safelytold/ui/context';
import { useGatewayHealth, useMailboxConcerns } from '@safelytold/ui/hooks';
import { formatDate } from '@safelytold/ui/hooks';

const SECURITY_ROLES = ['security_analyst', 'platform_super_admin'];

export default function DashboardPage() {
  const { session } = useSession();
  const { health } = useGatewayHealth();
  const { concerns } = useMailboxConcerns();
  const [cases, setCases] = useState<CaseView[]>([]);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await listCases(session);
      setCases(rows);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Case service unavailable');
    } finally {
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    void load();
  }, [load, version]);

  useEffect(() => {
    if (!session.roles.some((role) => SECURITY_ROLES.includes(role))) return;
    listSecurityAlerts(session, 'open')
      .then(setAlerts)
      .catch(() => setAlerts([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.accessToken, version]);

  const open = useMemo(() => cases.filter((c) => c.status !== 'closed'), [cases]);
  const triage = useMemo(
    () => cases.filter((c) => ['unverified', 'triage'].includes(c.status)),
    [cases],
  );
  const critical = useMemo(
    () => cases.filter((c) => c.severity_band === 'critical' && c.status !== 'closed'),
    [cases],
  );
  const recent = useMemo(
    () => [...open].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 6),
    [open],
  );

  const totalServices = health ? Object.keys(health).length : 0;
  const healthy = health
    ? Object.values(health).filter((h) => ['ok', 'healthy'].includes(h.status)).length
    : 0;

  return (
    <main className="shell">
      <PageHeader
        eyebrow="Dashboard"
        title="Integrity operations"
        subtitle={`Tenant ${session.tenantId} · purpose ${session.purpose}`}
        actions={
          <Button variant="secondary" onClick={() => setVersion((v) => v + 1)} loading={loading}>
            Refresh
          </Button>
        }
      />

      {error && <Alert tone="danger" title="Case data unavailable">{error}</Alert>}

      <div className="grid">
        <Stat label="Open cases" value={open.length} hint="Across all statuses" tone="accent" />
        <Stat label="Awaiting triage" value={triage.length} hint="Unverified / triage" tone="warn" />
        <Stat label="Critical cases" value={critical.length} hint="Still open" tone="danger" />
        <Stat label="Retaliation concerns" value={concerns.length} hint="Protection follow-up" tone="violet" />
      </div>

      {healthy < totalServices && (
        <Alert tone="danger" title="Service degradation">
          Gateway reports {healthy}/{totalServices} services healthy. Case, evidence and AI actions may
          fail until they recover.
        </Alert>
      )}

      <div className="split">
        <Panel title="Recent cases" subtitle={loading ? 'Loading…' : 'Open cases, newest first'} padded={false}>
          {recent.length === 0 ? (
            <div className="panel-body">
              <p className="muted">
                {loading ? 'Loading…' : 'No open cases. New reports from the public portal appear here for triage.'}
              </p>
            </div>
          ) : (
            <ul className="plain-list">
              {recent.map((c) => (
                <li key={c.id}>
                  <Link href={`/cases/${c.id}`} className="row" style={{ justifyContent: 'space-between', gap: 12 }}>
                    <span>
                      <span className="mono" style={{ fontSize: '0.82rem' }}>{c.public_reference}</span>
                      {c.severity_band === 'critical' && <Badge tone="danger">critical</Badge>}
                    </span>
                    <span className="row" style={{ gap: 8 }}>
                      <span className="muted">{formatDate(c.created_at)}</span>
                      <StatusPill status={c.status} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <div className="stack">
          <Panel title="Operational attention">
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <Badge tone={alerts.length ? 'danger' : 'ok'}>{alerts.length} open security alerts</Badge>
              <Badge tone={concerns.length ? 'warn' : 'ok'}>{concerns.length} retaliation concerns</Badge>
            </div>
            <div className="row" style={{ marginTop: 12 }}>
              <Link href="/cases" className="btn btn-primary btn-md">Open case queue</Link>
              <Link href="/analytics" className="btn btn-secondary btn-md">Analytics</Link>
            </div>
          </Panel>

          <Panel title="Gateway health" subtitle={health ? `${healthy}/${totalServices} services reporting` : 'Gateway unreachable'}>
            {health && (
              <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
                {Object.entries(health).map(([name, h]) => (
                  <Badge key={name} tone={['ok', 'healthy'].includes(h.status) ? 'ok' : 'danger'}>
                    {name}
                  </Badge>
                ))}
              </div>
            )}
          </Panel>
        </div>
      </div>
    </main>
  );
}