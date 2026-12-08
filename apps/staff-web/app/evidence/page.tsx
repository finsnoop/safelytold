'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Badge, Button, DataTable, EmptyState, Field, PageHeader, Panel, Select, StatusPill, Textarea } from '@safelytold/ui/components';
import { applyLegalHold, getStaffReport, listCases, listEvidence, uploadEvidence, type CaseView, type EvidenceReceipt, type RecordView } from '@safelytold/ui/api';
import { useSession, useToast } from '@safelytold/ui/context';
import { formatBytes, formatDate } from '@safelytold/ui/hooks';

function reportValue(payload: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = payload[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return 'Not provided';
}

export default function EvidencePage() {
  const { session } = useSession();
  const { push } = useToast();
  const [cases, setCases] = useState<CaseView[]>([]);
  const [caseId, setCaseId] = useState('');
  const [report, setReport] = useState<RecordView | null>(null);
  const [evidence, setEvidence] = useState<any[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [purpose, setPurpose] = useState('supporting investigation');
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [receipt, setReceipt] = useState<EvidenceReceipt | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async (selectedCase = caseId) => {
    setLoading(true);
    try {
      const [caseList, evidenceList, reportRow] = await Promise.all([
        listCases(session),
        listEvidence(session, selectedCase || undefined),
        selectedCase ? getStaffReport(selectedCase, session).catch(() => null) : Promise.resolve(null),
      ]);
      setCases(caseList); setEvidence(evidenceList); setReport(reportRow);
      if (!selectedCase && caseList[0]) setCaseId(caseList[0].id);
    } catch (error) { push(error instanceof Error ? error.message : 'Could not load evidence workspace', 'danger'); }
    finally { setLoading(false); }
  }, [caseId, session, push]);

  useEffect(() => { void refresh(); }, [session.accessToken, session.tenantId]);
  useEffect(() => { if (caseId) void refresh(caseId); }, [caseId]);

  async function upload() {
    if (!file || !caseId) { push('Select a case and file first', 'warn'); return; }
    setUploading(true); setReceipt(null);
    try {
      const result = await uploadEvidence(caseId, file, session);
      setReceipt(result); setFile(null); if (inputRef.current) inputRef.current.value = '';
      await refresh(caseId); push('Internal evidence uploaded and sealed', 'ok');
    } catch (error) { push(error instanceof Error ? error.message : 'Upload failed', 'danger'); }
    finally { setUploading(false); }
  }

  async function hold(id: string) {
    try { await applyLegalHold(id, session); await refresh(caseId); push('Legal hold applied', 'ok'); }
    catch (error) { push(error instanceof Error ? error.message : 'Could not apply legal hold', 'danger'); }
  }

  const activeCase = cases.find((item) => item.id === caseId);
  const payload = report?.payload ?? {};
  const narrative = reportValue(payload, ['narrative', 'statement', 'description', 'concern']);
  const caseLabel = useMemo(() => activeCase ? `${activeCase.public_reference} · ${activeCase.severity_band} · ${activeCase.status}` : 'Select a case', [activeCase]);

  return <main className="shell">
    <PageHeader eyebrow="Evidence and chain of custody" title="Evidence workspace" subtitle="Keep the original reporter submission separate from staff-collected evidence and preserve an auditable chain of custody." />
    <Panel title="Case context" subtitle="The reporter submission is read-only. Staff evidence is added separately below.">
      <Field label="Case" required><Select value={caseId} onChange={(event) => setCaseId(event.target.value)}><option value="">Select a case</option>{cases.map((item) => <option key={item.id} value={item.id}>{item.public_reference} · {item.status} · {item.severity_band}</option>)}</Select></Field>
      {activeCase && <div className="grid"><div><strong>{caseLabel}</strong><p className="report-narrative">{narrative}</p></div><div><strong>Reporter context</strong><p className="muted">Type: {reportValue(payload, ['reporter_type'])}<br />Mode: {reportValue(payload, ['mode'])}<br />Immediate risk: {payload.immediate_risk ? 'Yes' : 'No'}</p></div></div>}
    </Panel>
    <div className="split">
      <Panel title="Add internal evidence" subtitle="This file is collected by staff during case handling. It does not alter the reporter’s original submission.">
        <Alert tone="info" title="Evidence boundary"><p>Reporter-provided narrative and metadata remain read-only. Upload only material obtained or created during the investigation.</p></Alert>
        <Field label="Investigation purpose"><Select value={purpose} onChange={(event) => setPurpose(event.target.value)}><option>supporting investigation</option><option>identity or source verification</option><option>timeline reconstruction</option><option>legal or regulatory response</option><option>decision record</option><option>other case material</option></Select></Field>
        <Field label="Staff evidence file" required hint="The original is hashed, malware-scanned and sealed. Maximum 10 MB."><input ref={inputRef} type="file" className="input" disabled={!caseId} onChange={(event) => setFile(event.target.files?.[0] ?? null)} /></Field>
        <Button onClick={upload} loading={uploading} disabled={!file || !caseId}>Seal internal evidence</Button>
        {receipt && <Alert tone="ok" title="Evidence sealed"><p className="mono" style={{ wordBreak: 'break-all' }}>SHA-256: {receipt.sha256}</p><p className="muted">{formatBytes(receipt.size_bytes)} · scan: {receipt.scan_status}</p></Alert>}
      </Panel>
      <Panel title="Controls and business value"><ul><li><strong>Source separation</strong> keeps reporter material distinct from investigation material.</li><li><strong>Integrity</strong> provides a SHA-256 fingerprint for every sealed original.</li><li><strong>Safety</strong> scans uploads before storage and isolates unsafe content.</li><li><strong>Legal hold</strong> preserves material beyond ordinary retention.</li><li><strong>Auditability</strong> links every item to a tenant and case.</li></ul></Panel>
    </div>
    <Panel title="Internal evidence register" subtitle={loading ? 'Loading…' : `${evidence.length} item${evidence.length === 1 ? '' : 's'} for this case`} padded={false}>
      <DataTable keyField="id" loading={loading} empty={<EmptyState title={caseId ? 'No internal evidence' : 'Select a case first'} description={caseId ? 'Staff-collected evidence will appear here.' : 'Choose a case to review its evidence register.'} />} columns={[{ key: 'original_filename', label: 'File', render: (item) => <span>{item.original_filename}</span> }, { key: 'copy_kind', label: 'Source', render: (item) => <Badge>Staff sealed original</Badge> }, { key: 'size_bytes', label: 'Size', render: (item) => formatBytes(item.size_bytes) }, { key: 'scan_result', label: 'Scan', render: (item) => <StatusPill status={item.scan_result?.status ?? 'unknown'} /> }, { key: 'sha256', label: 'Fingerprint', render: (item) => <span className="mono" style={{ fontSize: '0.72rem' }}>{item.sha256}</span> }, { key: 'legal_hold', label: 'Retention', render: (item) => item.legal_hold ? <Badge tone="danger">Legal hold</Badge> : <Button size="sm" variant="ghost" onClick={() => hold(item.id)}>Apply hold</Button> }, { key: 'created_at', label: 'Added', render: (item) => <span className="muted">{formatDate(item.created_at)}</span> }]} rows={evidence} />
    </Panel>
  </main>;
}
