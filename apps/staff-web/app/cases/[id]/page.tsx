'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { Alert, Badge, Button, Field, EmptyState, Kv, PageHeader, Panel, Select, StatusPill, Textarea } from '@safelytold/ui/components';
import {
  addAllegation, createCaseAssignment, createConflictCheck, createInvestigation, getCase,
  getCasePublication, getStaffReport, listInvestigations, listMailboxThread, listProtectionPlans,
  listStaffIdentities, publishCasePublication, replyMailboxMessage, runAi, transitionCase,
  unpublishCasePublication, type CasePublicationView, type CaseView, type InvestigationView,
  type MailboxMessage, type ProtectionPlanView, type RecordView,
} from '@safelytold/ui/api';
import { useSession, useToast } from '@safelytold/ui/context';

const TAXONOMY_CODES = ['fraud', 'theft', 'bribery', 'procurement_irregularity', 'money_laundering', 'expense_fraud', 'bullying', 'harassment', 'sexual_harassment', 'discrimination', 'racism', 'favouritism', 'nepotism', 'intimidation', 'unfair_disciplinary_action', 'unfair_labour_practice', 'promotion_irregularity', 'performance_management_abuse', 'retaliation', 'victimisation', 'hr_matters', 'conflict_of_interest', 'policy_breach', 'abuse_of_authority', 'inappropriate_conduct', 'unethical_business_practice', 'misconduct', 'health_and_safety', 'violence', 'unsafe_working_conditions', 'working_conditions', 'corruption', 'service_delivery', 'environment', 'public_infrastructure', 'integrity'];
const CLASSIFICATIONS = ['substantiated', 'partially_substantiated', 'unsubstantiated', 'procedural', 'no_finding', 'not_assessed', 'other'];
const STATUSES = ['triage', 'open', 'investigating', 'decision_pending', 'on_hold', 'referred', 'closed'];

function label(value: unknown): string {
  return String(value ?? '').replaceAll('_', ' ');
}

function reportText(payload: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = payload[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return 'No narrative was provided.';
}

export default function CasePage() {
  const { id } = useParams<{ id: string }>();
  const { session } = useSession();
  const { push } = useToast();
  const [row, setRow] = useState<CaseView | null>(null);
  const [report, setReport] = useState<RecordView | null>(null);
  const [publication, setPublication] = useState<CasePublicationView | null>(null);
  const [messages, setMessages] = useState<MailboxMessage[]>([]);
  const [investigations, setInvestigations] = useState<InvestigationView[]>([]);
  const [plans, setPlans] = useState<ProtectionPlanView[]>([]);
  const [staffSubjects, setStaffSubjects] = useState<string[]>([]);
  const [target, setTarget] = useState('triage');
  const [reason, setReason] = useState('');
  const [taxonomy, setTaxonomy] = useState('misconduct');
  const [subject, setSubject] = useState('');
  const [assignmentRole, setAssignmentRole] = useState('investigator');
  const [summary, setSummary] = useState('');
  const [classification, setClassification] = useState('');
  const [scope, setScope] = useState('Investigate the documented allegation and relevant evidence.');
  const [drafting, setDrafting] = useState(false);

  const load = useCallback(async () => {
    try {
      const [caseRow, reportRow, pub, thread, inv, protection, staff] = await Promise.all([
        getCase(id, session),
        getStaffReport(id, session).catch(() => null),
        getCasePublication(id, session).catch(() => null),
        listMailboxThread(id, session).catch(() => []),
        listInvestigations(id, session),
        listProtectionPlans(id, session),
        listStaffIdentities(session).catch(() => []),
      ]);
      setRow(caseRow); setReport(reportRow); setPublication(pub); setMessages(thread);
      setInvestigations(inv); setPlans(protection);
      setStaffSubjects((staff as Array<{ external_subject: string }>).map((item) => item.external_subject));
      if (pub) { setSummary(pub.summary); setClassification(pub.classification ?? ''); }
    } catch (error) {
      push(error instanceof Error ? error.message : 'Could not load case workspace', 'danger');
    }
  }, [id, session, push]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (session.subject && !staffSubjects.includes(session.subject)) setStaffSubjects((current) => [session.subject, ...current]); }, [session.subject, staffSubjects]);

  async function transition() {
    try { await transitionCase(id, target, reason, session); setReason(''); await load(); }
    catch (error) { push(error instanceof Error ? error.message : 'Transition failed', 'danger'); }
  }

  async function assign() {
    if (!session.roles.includes('case_manager')) { push('A case manager role is required to assign cases.', 'warn'); return; }
    if (!subject) { push('Select a staff member before assigning.', 'warn'); return; }
    try {
      const check = await createConflictCheck(id, { candidate_subject_id: subject, conflicts: [], decision: 'clear' }, session);
      await createCaseAssignment(id, { subject_id: subject, role: assignmentRole, purpose: session.purpose, valid_until: new Date(Date.now() + 30 * 86400000).toISOString(), conflict_check_id: check.id }, session);
      push('Conflict-cleared assignment created', 'ok');
    } catch (error) { push(error instanceof Error ? error.message : 'Assignment failed', 'danger'); }
  }

  async function publish() {
    try {
      const result = await publishCasePublication(id, { summary, classification: classification || null, taxonomy_codes: publication?.taxonomy_codes?.length ? publication.taxonomy_codes : [taxonomy] }, session);
      setPublication(result); push('Publication is live on the public trust centre', 'ok');
    } catch (error) { push(error instanceof Error ? error.message : 'Could not publish', 'danger'); }
  }

  async function draft() {
    setDrafting(true);
    try {
      const result = await runAi({ capability: 'investigation_summary', purpose: 'publication-summary', redacted_input: JSON.stringify({ reference: row?.public_reference, status: row?.status, severity: row?.severity_band, report: report?.payload }, null, 2).slice(0, 50000), source_refs: [id] }, session);
      setSummary(result.output); push('AI draft ready. Review it before publishing.', 'ok');
    } catch (error) { push(error instanceof Error ? error.message : 'Could not draft summary', 'warn'); }
    finally { setDrafting(false); }
  }

  const payload = report?.payload ?? {};
  const canPublish = session.roles.some((role) => ['case_manager', 'decision_maker', 'tenant_admin', 'tenant_owner', 'platform_super_admin'].includes(role));
  const canManageCase = session.roles.some((role) => ['case_manager', 'decision_maker', 'tenant_admin', 'tenant_owner', 'platform_super_admin'].includes(role));
  return (
    <main className="shell">
      <PageHeader eyebrow="Case workspace" title={row?.public_reference ?? 'Loading case'} subtitle="A tenant-scoped workspace for the report, response, decisions and audit trail." actions={<Link href="/cases" className="btn btn-ghost btn-sm">Queue</Link>} />
      {row && <>
        <div className="grid">
          <Panel title="Case status"><StatusPill status={row.status} /><Kv columns={1} items={[{ label: 'Reference', value: row.public_reference }, { label: 'Jurisdiction', value: row.jurisdiction_code }, { label: 'Severity', value: <Badge>{row.severity_band}</Badge> }, { label: 'Created', value: new Date(row.created_at).toLocaleString() }]}/></Panel>
          <Panel title="Reported context"><Kv columns={1} items={[{ label: 'Reporter type', value: label(payload.reporter_type) || 'Not specified' }, { label: 'Reporting mode', value: label(payload.mode) || 'Not specified' }, { label: 'Channel', value: label(payload.reporting_channel) || 'Open reporting' }, { label: 'Immediate risk', value: payload.immediate_risk ? 'Yes' : 'No' }]}/></Panel>
          {canManageCase && <Panel title="Lifecycle"><Field label="Target status"><Select value={target} onChange={(event) => setTarget(event.target.value)}>{STATUSES.map((value) => <option key={value}>{label(value)}</option>)}</Select></Field><Field label="Decision note" required><Textarea rows={3} value={reason} onChange={(event) => setReason(event.target.value)} /></Field><Button onClick={transition} disabled={!reason.trim()}>Apply transition</Button></Panel>}
        </div>
        <Panel title="Original report" subtitle="Tenant-authorised staff view of the submitted report details.">
          <div className="stack"><div><strong>Concern</strong><p className="report-narrative">{reportText(payload, ['narrative', 'statement', 'description', 'concern'])}</p></div><div className="grid"><Kv columns={1} items={[{ label: 'Categories', value: Array.isArray(payload.taxonomy_codes) ? payload.taxonomy_codes.map(label).join(', ') : 'Not specified' }, { label: 'Approximate dates', value: Array.isArray(payload.approximate_dates) ? payload.approximate_dates.join(' to ') : 'Not specified' }]}/><Kv columns={1} items={[{ label: 'Protection requested', value: payload.protection_required ? 'Yes' : 'No' }, { label: 'Privacy receipt', value: payload.privacy_receipt ? 'Available' : 'Unavailable' }]}/></div></div>
        </Panel>
        <div className="split">
           {canManageCase && <Panel title="Assignment"><Field label="Staff member"><Select value={subject} onChange={(event) => setSubject(event.target.value)}><option value="">Select a staff member</option>{[...new Set(staffSubjects)].map((value) => <option key={value}>{value}</option>)}</Select></Field><Field label="Role"><Select value={assignmentRole} onChange={(event) => setAssignmentRole(event.target.value)}>{['case_manager', 'investigator', 'reviewer', 'decision_maker'].map((value) => <option key={value}>{label(value)}</option>)}</Select></Field><Button onClick={assign}>Check and assign</Button></Panel>}
           {canManageCase && <Panel title="Allegation classification"><Field label="Taxonomy code"><Select value={taxonomy} onChange={(event) => setTaxonomy(event.target.value)}>{TAXONOMY_CODES.map((value) => <option key={value}>{label(value)}</option>)}</Select></Field><Button onClick={async () => { try { await addAllegation(id, taxonomy, session); push('Allegation added', 'ok'); } catch (error) { push(error instanceof Error ? error.message : 'Could not add allegation', 'danger'); } }}>Add allegation</Button></Panel>}
        </div>
        <Panel title="Mailbox activity" subtitle={`${messages.length} message${messages.length === 1 ? '' : 's'} · ${investigations.length} investigation${investigations.length === 1 ? '' : 's'} · ${plans.length} protection plan${plans.length === 1 ? '' : 's'}`}><div className="chat">{messages.length ? messages.map((message) => <div key={message.id} className={`bubble bubble-${message.sender === 'reporter' ? 'in' : 'out'}`}>{message.body}<span className="bubble-meta">{message.sender} · {new Date(message.created_at).toLocaleString()}</span></div>) : <EmptyState title="No messages yet" description="Reporter correspondence will appear here."/>}</div></Panel>
         {canPublish && <Panel title="Public publication" subtitle="Only publish a de-identified summary after human review."><StatusPill status={publication?.status ?? 'unpublished'} /><Field label="De-identified summary" required><Textarea rows={6} value={summary} onChange={(event) => setSummary(event.target.value)} /></Field><Field label="Classification"><Select value={classification} onChange={(event) => setClassification(event.target.value)}><option value="">Select classification</option>{CLASSIFICATIONS.map((value) => <option key={value}>{label(value)}</option>)}</Select></Field><div className="row"><Button variant="secondary" onClick={draft} loading={drafting}>Draft with AI</Button><Button onClick={publish} disabled={summary.trim().length < 40}>Publish</Button>{publication?.status === 'published' && <Button variant="danger" onClick={async () => { await unpublishCasePublication(id, session); await load(); }}>Unpublish</Button>}</div></Panel>}
      </>}
    </main>
  );
}
