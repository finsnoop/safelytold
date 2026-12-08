'use client';

import { useEffect, useState } from 'react';
import { Alert, Badge, Button, Field, Input, Panel, Select, Stat } from '@safelytold/ui/components';
import { searchPublicCases, type PublicCaseSearchResult } from '@safelytold/ui/api';

const JURISDICTIONS = [
  { value: '', label: 'All jurisdictions' },
  { value: 'ZA', label: 'South Africa (ZA)' },
  { value: 'GB', label: 'United Kingdom (GB)' },
  { value: 'EU', label: 'European Union (EU)' },
  { value: 'US', label: 'United States (US)' },
  { value: 'GLOBAL', label: 'Global / other' },
];

const TAXONOMY_OPTIONS: Array<[string, string]> = [
  ['corruption', 'Corruption'],
  ['fraud', 'Fraud'],
  ['theft', 'Theft'],
  ['bribery', 'Bribery'],
  ['procurement_irregularity', 'Procurement irregularity'],
  ['money_laundering', 'Money laundering'],
  ['conflict_of_interest', 'Conflict of interest'],
  ['abuse_of_authority', 'Abuse of authority'],
  ['unethical_business_practice', 'Unethical business practice'],
  ['harassment', 'Harassment'],
  ['discrimination', 'Discrimination'],
  ['retaliation', 'Retaliation'],
  ['health_and_safety', 'Health and safety'],
  ['environment', 'Environment'],
  ['service_delivery', 'Service delivery'],
  ['public_infrastructure', 'Public infrastructure'],
];

const SEVERITY_TONE: Record<string, string> = {
  low: 'neutral',
  medium: 'accent',
  high: 'warn',
  critical: 'danger',
};

export default function PublicCasesPage() {
  const [q, setQ] = useState('');
  const [jurisdiction, setJurisdiction] = useState('');
  const [taxonomy, setTaxonomy] = useState('');
  const [rows, setRows] = useState<PublicCaseSearchResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const run = (reset = false) => {
    setLoading(true);
    setError(null);
    if (reset) setRows([]);
    searchPublicCases({ q: q.trim() || undefined, jurisdiction: jurisdiction || undefined, taxonomy: taxonomy || undefined, limit: 100 })
      .then(setRows)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Could not load published cases'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jurisdiction, taxonomy]);

  const classifications = Array.from(new Set(rows.map((r) => r.classification).filter((x): x is string => Boolean(x)))).sort();

  return (
    <main className="shell">
      <div className="hero">
        <h1>Published case outcomes</h1>
        <p>Organisations publish de-identified summaries of closed matters, approved by staff after a human review. Narrative and identities never appear here.</p>
      </div>

      <Panel title="Search published cases">
        <div className="grid">
          <Field label="Search the summaries">
            <Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') run(); }} placeholder="keyword, outcome or topic…" autoComplete="off" />
          </Field>
          <Field label="Jurisdiction">
            <Select value={jurisdiction} onChange={(e) => setJurisdiction(e.target.value)} options={JURISDICTIONS} />
          </Field>
          <Field label="Related category">
            <Select value={taxonomy} onChange={(e) => setTaxonomy(e.target.value)} options={[{ value: '', label: 'All categories' }, ...TAXONOMY_OPTIONS.map(([value, label]) => ({ value, label }))]} />
          </Field>
        </div>
        <div className="row">
          <Button onClick={() => run()} loading={loading}>Search</Button>
          <Button variant="ghost" onClick={() => { setQ(''); setJurisdiction(''); setTaxonomy(''); run(true); }}>Clear</Button>
        </div>
      </Panel>

      {error && <Alert tone="warn" title="Search unavailable">{error}</Alert>}

      {!error && (
        <>
          <div className="grid">
            <Stat label="Published cases" value={loading ? '…' : rows.length} tone="accent" />
            <Stat label="Distinct classifications" value={loading ? '…' : classifications.length} tone="info" />
            <Stat label="Jurisdictions" value={loading ? '…' : new Set(rows.map((r) => r.jurisdiction_code)).size} tone="neutral" />
          </div>

          {rows.length === 0 && !loading ? (
            <Panel title="Nothing published yet">
              <p className="muted">When a case reaches a decision, staff can approve a de-identified summary for public disclosure. Published entries will appear here.</p>
            </Panel>
          ) : (
            rows.map((row) => (
              <Panel key={row.public_reference} title={`${row.public_reference} · ${row.jurisdiction_code}`}>
                <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <Badge tone={(SEVERITY_TONE[row.severity_band] || 'neutral') as 'neutral'}>{row.severity_band}</Badge>
                  {row.taxonomy_codes.map((code) => <Badge key={code}>{code.replace(/_/g, ' ')}</Badge>)}
                  {row.classification && <Badge tone="accent">{row.classification}</Badge>}
                </div>
                <p style={{ whiteSpace: 'pre-wrap' }}>{row.summary}</p>
                <p className="muted" style={{ fontSize: '0.8rem' }}>
                  Published {row.published_at ? new Date(row.published_at).toLocaleDateString() : '—'}
                </p>
              </Panel>
            ))
          )}

          <Alert tone="info" title="Participation is voluntary and staff-approved">
            <p>Publication only happens when an organisation&apos;s staff explicitly approve a summary. The public endpoint receives nothing but the reference, category, jurisdiction, status, date and approved summary — no narrative, no identities.</p>
          </Alert>
        </>
      )}
    </main>
  );
}