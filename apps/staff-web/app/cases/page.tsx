'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Button, DataTable, EmptyState, Input, PageHeader, Panel, Segmented, Select, Stat, StatusPill } from '@safelytold/ui/components';
import { getCaseQueue, type CaseQueue, type QueueEntry } from '@safelytold/ui/api';
import { useSession } from '@safelytold/ui/context';
import { formatDate } from '@safelytold/ui/hooks';
import { CLOCK_LABEL, CLOCK_TONE, remainingLabel } from '../../lib/clocks';

type Filter = 'open' | 'breached' | 'at_risk' | 'triage' | 'closed';

const TRIAGE_STATUSES = ['unverified', 'triage'];

function nextClock(row: QueueEntry) {
  return row.clocks
    .filter((clock) => ['breached', 'at_risk', 'running'].includes(clock.state) && clock.due_at)
    .sort((a, b) => (a.due_at ?? '').localeCompare(b.due_at ?? ''))[0];
}

export default function CasesPage() {
  const { session } = useSession();
  const [queue, setQueue] = useState<CaseQueue | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Filter>('open');
  const [severity, setSeverity] = useState('');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setQueue(await getCaseQueue(session, { include_closed: true }));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load cases');
    } finally {
      setLoading(false);
    }
  }, [session]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo(() => queue?.items ?? [], [queue]);
  const buckets = useMemo(() => ({
    open: rows.filter((row) => row.status !== 'closed'),
    breached: rows.filter((row) => row.deadline_state === 'breached'),
    at_risk: rows.filter((row) => row.deadline_state === 'at_risk'),
    triage: rows.filter((row) => TRIAGE_STATUSES.includes(row.status)),
    closed: rows.filter((row) => row.status === 'closed'),
  }), [rows]);
  const reference = query.trim().toLowerCase();
  const filtered = buckets[filter].filter((row) =>
    row.public_reference.toLowerCase().includes(reference) && (!severity || row.severity_band === severity));
  const isFiltered = filter !== 'open' || Boolean(reference) || Boolean(severity);

  function clearFilters() {
    setFilter('open');
    setQuery('');
    setSeverity('');
  }

  return (
    <main className="shell">
      <PageHeader
        title="Case queue"
        subtitle="Ranked by response-deadline risk, then severity. Deadlines follow each case's jurisdiction pack."
        actions={
          <Button variant="secondary" onClick={() => void load()} loading={loading}>
            Refresh
          </Button>
        }
      />

      {error && <Alert tone="danger" title="Could not refresh the case queue">{error}</Alert>}
      {queue && (
        <div className="grid">
          <Stat label="Overdue" value={queue.summary.breached ?? 0} tone={queue.summary.breached ? 'danger' : 'neutral'} hint="A response owed to a reporter is past due" />
          <Stat label="At risk" value={queue.summary.at_risk ?? 0} tone={queue.summary.at_risk ? 'warn' : 'neutral'} hint="Over 75% of a deadline window used" />
          <Stat label="On track" value={queue.summary.running ?? 0} tone="ok" />
          <Stat label="Open cases" value={buckets.open.length} />
        </div>
      )}
      <Panel padded={false}>
        <div className="panel-toolbar case-queue-toolbar">
          <Segmented
            ariaLabel="Filter cases"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'open', label: `Open (${buckets.open.length})` },
              { value: 'breached', label: `Overdue (${buckets.breached.length})` },
              { value: 'at_risk', label: `At risk (${buckets.at_risk.length})` },
              { value: 'triage', label: `Triage (${buckets.triage.length})` },
              { value: 'closed', label: `Closed (${buckets.closed.length})` },
            ]}
          />
          <Select aria-label="Filter by severity" value={severity} onChange={(event) => setSeverity(event.target.value)}>
            <option value="">All severities</option>
            {['critical', 'high', 'medium', 'low'].map((value) => <option key={value} value={value}>{value}</option>)}
          </Select>
          <Input
            type="search"
            aria-label="Find a case by reference"
            placeholder="Find a case by reference"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        {!loading && !error && isFiltered && (
          <div className="case-queue-results">
            <span role="status">{filtered.length} of {rows.length} cases</span>
            <Button variant="ghost" size="sm" onClick={clearFilters}>Clear filters</Button>
          </div>
        )}

        <DataTable
          keyField="id"
          loading={loading}
          empty={
            <EmptyState
              title={error ? 'Case data unavailable' : isFiltered ? 'No matching cases' : 'No open cases'}
              description={error ? 'Refresh to try again.' : isFiltered ? 'Clear the filters or try another case reference.' : 'New cases will appear here when they are available.'}
            />
          }
          columns={[
            {
              key: 'public_reference',
              label: 'Reference',
              render: (row) => (
                <Link className="mono" href={`/cases/${row.id}`}>{row.public_reference}</Link>
              ),
            },
            {
              key: 'deadline_state',
              label: 'Deadline',
              render: (row) => {
                const clock = nextClock(row);
                return (
                  <div>
                    <Badge tone={CLOCK_TONE[row.deadline_state]}>{CLOCK_LABEL[row.deadline_state]}</Badge>
                    {clock && <div className="muted" style={{ fontSize: 12 }}>{clock.label}: {remainingLabel(clock.remaining_hours)}</div>}
                  </div>
                );
              },
            },
            {
              key: 'severity_band',
              label: 'Severity',
              render: (row) => (
                <Badge tone={row.severity_band === 'critical' ? 'danger' : row.severity_band === 'high' ? 'warn' : 'neutral'}>
                  {row.severity_band}
                </Badge>
              ),
            },
            {
              key: 'jurisdiction_code',
              label: 'Jurisdiction',
              render: (row) => <Badge>{row.jurisdiction_code}</Badge>,
            },
            {
              key: 'status',
              label: 'Status',
              render: (row) => <StatusPill status={row.status} />,
            },
            {
              key: 'created_at',
              label: 'Received',
              render: (row) => <span className="muted">{formatDate(row.created_at)}</span>,
            },
          ]}
          rows={filtered}
        />
      </Panel>
    </main>
  );
}
