'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Alert, Badge, Button, EmptyState, Field, PageHeader, Panel, Select, StatusPill, Textarea } from '@safelytold/ui/components';
import { getStaffReport, listCases, listMailboxConcerns, listProtectionCheckIns, listProtectionPlans, completeProtectionCheckIn, createProtectionPlan, scheduleProtectionCheckIn, type CaseView, type ProtectionPlanView, type RecordView } from '@safelytold/ui/api';
import { useSession, useToast } from '@safelytold/ui/context';

const MEASURES = ['safe contact route', 'manager separation', 'work location change', 'schedule adjustment', 'access restriction', 'witness support', 'union or legal support', 'wellbeing referral', 'enhanced confidentiality'];
const RISK_BANDS = ['low', 'medium', 'high', 'critical'];

function value(payload: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) if (typeof payload[key] === 'string' && String(payload[key]).trim()) return String(payload[key]);
  return 'Not provided';
}

export default function ProtectionPage() {
  const { session } = useSession();
  const { push } = useToast();
  const [cases, setCases] = useState<CaseView[]>([]); const [caseId, setCaseId] = useState('');
  const [report, setReport] = useState<RecordView | null>(null); const [plans, setPlans] = useState<ProtectionPlanView[]>([]); const [checks, setChecks] = useState<any[]>([]); const [concerns, setConcerns] = useState<any[]>([]);
  const [selectedMeasures, setSelectedMeasures] = useState<string[]>(['safe contact route']); const [ownerRef, setOwnerRef] = useState(session.subject); const [risk, setRisk] = useState('low'); const [notes, setNotes] = useState(''); const [escalation, setEscalation] = useState('');

  const load = useCallback(async (selected = caseId) => {
    try {
      const currentCases = await listCases(session); setCases(currentCases); const selectedId = selected || currentCases[0]?.id || '';
      if (!selected) setCaseId(selectedId);
      if (!selectedId) return;
      const [planRows, checkRows, reportRow, concernRows] = await Promise.all([listProtectionPlans(selectedId, session), listProtectionCheckIns(session, selectedId), getStaffReport(selectedId, session).catch(() => null), listMailboxConcerns(selectedId, session).catch(() => [])]);
      setPlans(planRows); setChecks(checkRows); setReport(reportRow); setConcerns(concernRows);
    } catch (error) { push(error instanceof Error ? error.message : 'Could not load protection workspace', 'danger'); }
  }, [caseId, session, push]);

  useEffect(() => { void load(); }, [session.accessToken, session.tenantId]);
  useEffect(() => { if (caseId) void load(caseId); }, [caseId]);

  function toggleMeasure(measure: string) { setSelectedMeasures((current) => current.includes(measure) ? current.filter((item) => item !== measure) : [...current, measure]); }
  async function createPlan() {
    if (!caseId || !selectedMeasures.length) { push('Select a case and at least one protection measure', 'warn'); return; }
    try { await createProtectionPlan({ case_id: caseId, requested_measures: selectedMeasures, approved_measures: selectedMeasures, owner_ref: ownerRef, next_review_at: new Date(Date.now() + 7 * 86400000).toISOString() }, session); await load(caseId); push('Protection plan activated', 'ok'); }
    catch (error) { push(error instanceof Error ? error.message : 'Could not activate plan', 'danger'); }
  }
  async function schedule(planId: string) { try { await scheduleProtectionCheckIn(planId, new Date(Date.now() + 7 * 86400000).toISOString(), session); await load(caseId); push('Check-in scheduled', 'ok'); } catch (error) { push(error instanceof Error ? error.message : 'Could not schedule check-in', 'danger'); } }
  async function complete(id: string) { try { await completeProtectionCheckIn(id, { risk_band: risk, notes: notes.split('\n').map((item) => item.trim()).filter(Boolean), escalation_id: escalation || null }, session); setNotes(''); setEscalation(''); await load(caseId); push('Protection check-in recorded', 'ok'); } catch (error) { push(error instanceof Error ? error.message : 'Check-in failed', 'danger'); } }

  const activeCase = cases.find((item) => item.id === caseId); const payload = report?.payload ?? {};
  return <main className="shell">
    <PageHeader eyebrow="Safeguarding operations" title="Protection workspace" subtitle="Prevent retaliation, record proportionate controls, and demonstrate that every safeguard was reviewed." />
    <Panel title="Case and risk context" subtitle="Protection is linked to the case; it does not duplicate case management or mailbox work."><Field label="Case" required><Select value={caseId} onChange={(event) => setCaseId(event.target.value)}><option value="">Select a case</option>{cases.map((item) => <option key={item.id} value={item.id}>{item.public_reference} · {item.status} · {item.severity_band}</option>)}</Select></Field>{activeCase && <div className="grid"><div><strong>{activeCase.public_reference}</strong><p className="muted">Reporter: {value(payload, ['reporter_type'])} · Mode: {value(payload, ['mode'])}<br />Immediate risk: {payload.immediate_risk ? 'Yes' : 'No'} · Protection requested: {payload.protection_required ? 'Yes' : 'No'}</p><Link className="btn btn-secondary btn-sm" href={`/cases/${activeCase.id}`}>Open case workspace</Link></div><div><strong>Mailbox risk signals</strong>{concerns.length ? concerns.map((item) => <p key={item.id}><StatusPill status={item.status} label={item.risk_band} /> <span className="muted">{item.details}</span></p>) : <p className="muted">No retaliation concerns recorded.</p>}</div></div>}</Panel>
    <div className="split"><Panel title="Activate safeguards" subtitle="Choose concrete controls rather than writing an unstructured plan."><Field label="Plan owner" required><Select value={ownerRef} onChange={(event) => setOwnerRef(event.target.value)}><option value={session.subject}>{session.subject}</option></Select></Field><Field label="Safeguards" required><div className="chip-group" role="group" aria-label="Safeguards">{MEASURES.map((measure) => <label key={measure} className="checkbox-label"><input type="checkbox" checked={selectedMeasures.includes(measure)} onChange={() => toggleMeasure(measure)} />{measure}</label>)}</div></Field><Button onClick={createPlan} disabled={!caseId || !selectedMeasures.length}>Activate protection plan</Button></Panel><Panel title="What this delivers"><ul><li>Documented anti-retaliation controls linked to the case.</li><li>Named ownership and a next-review date.</li><li>Scheduled follow-ups with risk escalation.</li><li>An auditable record separate from reporter communications.</li></ul></Panel></div>
    <Panel title="Active protection plans" subtitle={`${plans.length} plan${plans.length === 1 ? '' : 's'} for the selected case`} padded={false}>{plans.length ? plans.map((plan) => <div key={plan.id} className="panel-body" style={{ borderTop: '1px solid var(--line)' }}><div className="row" style={{ justifyContent: 'space-between' }}><strong>{plan.requested_measures.join(' · ')}</strong><StatusPill status={plan.status} /></div><p className="muted">Owner: {plan.owner_ref} · Next review: {new Date(plan.next_review_at).toLocaleDateString()}</p><Button size="sm" variant="secondary" onClick={() => schedule(plan.id)}>Schedule 7-day check-in</Button></div>) : <div className="panel-body"><EmptyState title="No protection plan" description="Activate safeguards for the selected case." /></div>}</Panel>
    <Panel title="Retaliation check-ins" subtitle="High and critical findings require an escalation reference." padded={false}>{checks.length ? checks.map((check) => <div key={check.id} className="panel-body" style={{ borderTop: '1px solid var(--line)' }}><div className="row" style={{ justifyContent: 'space-between' }}><strong>Due {new Date(check.due_at).toLocaleDateString()}</strong><StatusPill status={check.status} /></div>{check.status === 'scheduled' && <div className="split"><Field label="Risk band"><Select value={risk} onChange={(event) => setRisk(event.target.value)}>{RISK_BANDS.map((item) => <option key={item}>{item}</option>)}</Select></Field><Field label="Escalation reference" hint="Required for high or critical risk"><input className="input" value={escalation} onChange={(event) => setEscalation(event.target.value)} placeholder="Case, incident or approval reference" /></Field><Field label="Check-in notes"><Textarea rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} /></Field><Button onClick={() => complete(check.id)} disabled={(risk === 'high' || risk === 'critical') && !escalation}>Record check-in</Button></div>}</div>) : <div className="panel-body"><EmptyState title="No check-ins scheduled" description="Schedule a review from an active protection plan." /></div>}</Panel>
  </main>;
}
