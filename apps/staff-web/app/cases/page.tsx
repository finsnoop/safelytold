'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Button, DataTable, EmptyState, Input, PageHeader, Panel, Segmented, StatusPill } from '@safelytold/ui/components';
import { listCases, type CaseView } from '@safelytold/ui/api';
import { useSession } from '@safelytold/ui/context';
import { formatDate } from '@safelytold/ui/hooks';

type Filter = 'all' | 'triage' | 'active' | 'closed';

const TRIAGE_STATUSES = ['unverified', 'triage'];

export default function CasesPage() {
  const { session } = useSession();
  const [rows, setRows] = useState<CaseView[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await listCases(session));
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

  const queues = useMemo(() => ({
    all: rows,
    triage: rows.filter((row) => TRIAGE_STATUSES.includes(row.status)),
    active: rows.filter((row) => row.status !== 'closed'),
    closed: rows.filter((row) => row.status === 'closed'),
  }), [rows]);
  const reference = query.trim().toLowerCase();
  const filtered = queues[filter].filter((row) => row.public_reference.toLowerCase().includes(reference));
  const isFiltered = filter !== 'all' || Boolean(reference);

  function clearFilters() {
    setFilter('all');
    setQuery('');
  }

  return (
    <main className="shell">
      <PageHeader
        title="Case queue"
        actions={
          <Button variant="secondary" onClick={() => void load()} loading={loading}>
            Refresh
          </Button>
        }
      />

      {error && <Alert tone="danger" title="Could not refresh the case queue">{error}</Alert>}
      <Panel padded={false}>
        <div className="panel-toolbar case-queue-toolbar">
          <Segmented
            ariaLabel="Filter cases"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: `All (${rows.length})` },
              { value: 'triage', label: `Triage (${queues.triage.length})` },
              { value: 'active', label: `Active (${queues.active.length})` },
              { value: 'closed', label: `Closed (${queues.closed.length})` },
            ]}
          />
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
              title={error ? 'Case data unavailable' : isFiltered ? 'No matching cases' : 'No cases yet'}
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
              key: 'jurisdiction_code',
              label: 'Jurisdiction',
              render: (row) => <Badge>{row.jurisdiction_code}</Badge>,
            },
            {
              key: 'severity_band',
              label: 'Severity',
              render: (row) => (
                <Badge tone={row.severity_band === 'critical' ? 'danger' : 'neutral'}>
                  {row.severity_band}
                </Badge>
              ),
            },
            {
              key: 'status',
              label: 'Status',
              render: (row) => <StatusPill status={row.status} />,
            },
            {
              key: 'created_at',
              label: 'Created',
              render: (row) => <span className="muted">{formatDate(row.created_at)}</span>,
            },
          ]}
          rows={filtered}
        />
      </Panel>
    </main>
  );
}
