'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Button, DataTable, EmptyState, PageHeader, Panel, Segmented, StatusPill } from '@safelytold/ui/components';
import { listCases, type CaseView } from '@safelytold/ui/api';
import { useSession } from '@safelytold/ui/context';
import { useToast } from '@safelytold/ui/context';
import { formatDate } from '@safelytold/ui/hooks';

type Filter = 'all' | 'triage' | 'active' | 'closed';

const TRIAGE_STATUSES = ['unverified', 'triage'];

export default function CasesPage() {
  const { session } = useSession();
  const { push } = useToast();
  const [rows, setRows] = useState<CaseView[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Filter>('all');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await listCases(session));
    } catch (e) {
      push(e instanceof Error ? e.message : 'Could not load cases', 'danger');
    } finally {
      setLoading(false);
    }
  }, [session, push]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(
    () =>
      rows.filter((row) => {
        if (filter === 'triage') return TRIAGE_STATUSES.includes(row.status);
        if (filter === 'active') return row.status !== 'closed';
        if (filter === 'closed') return row.status === 'closed';
        return true;
      }),
    [rows, filter],
  );

  return (
    <main className="shell">
      <PageHeader
        eyebrow="Case management"
        title="Case queue"
        subtitle="Tenant-isolated cases returned by the case service using your verified Keycloak identity."
        actions={
          <Button variant="secondary" onClick={() => void load()} loading={loading}>
            Refresh
          </Button>
        }
      />

      <Panel padded={false}>
        <div className="panel-toolbar">
          <Segmented
            ariaLabel="Filter cases"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: `All (${rows.length})` },
              { value: 'triage', label: 'Triage' },
              { value: 'active', label: 'Active' },
              { value: 'closed', label: 'Closed' },
            ]}
          />
        </div>

        <DataTable
          keyField="id"
          loading={loading}
          empty={
            <EmptyState
              title="No cases"
              description="Cases assigned to this tenant appear here."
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