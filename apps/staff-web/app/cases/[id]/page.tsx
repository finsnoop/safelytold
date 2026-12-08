'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { Badge, Button, Checkbox, Field, EmptyState, Kv, PageHeader, Panel, Select, StatusPill, Textarea } from '@safelytold/ui/components';
import {
  addAllegation, createCaseAssignment, createConflictCheck, getCase, getCaseClocks, getCasePublication,
  getCaseQueue, getStaffReport, listCaseLinks, listInvestigations, listMailboxThread, listProtectionPlans,
  listRemediation, listStaffIdentities, publishCasePublication, runAi, transitionCase,
  unpublishCasePublication, type CaseClocksView, type CaseLinkView, type CasePublicationView, type CaseView,
  type InvestigationView, type MailboxMessage, type ProtectionPlanView, type QueueEntry, type RecordView,
  type RemediationView,
} from '@safelytold/ui/api';
import { useSession, useToast } from '@safelytold/ui/context';
import { CLOCK_LABEL, CLOCK_TONE, label } from '../../../lib/clocks';
import { ClocksPanel, LinksPanel, RemediationPanel } from './Workbench';

const TAXONOMY_CODES = ['fraud', 'theft', 'bribery', 'procurement_irregularity', 'money_laundering', 'expense_fraud', 'bullying', 'harassment', 'sexual_harassment', 'discrimination', 'racism', 'favouritism', 'nepotism', 'intimidation', 'unfair_disciplinary_action', 'unfair_labour_practice', 'promotion_irregularity', 'performance_management_abuse', 'retaliation', 'victimisation', 'hr_matters', 'conflict_of_interest', 'policy_breach', 'abuse_of_authority', 'inappropriate_conduct', 'unethical_business_practice', 'misconduct', 'health_and_safety', 'violence', 'unsafe_working_conditions', 'working_conditions', 'corruption', 'service_delivery', 'environment', 'public_infrastructure', 'integrity'];
const CLASSIFICATIONS = ['substantiated', 'partially_substantiated', 'unsubstantiated', 'procedural', 'no_finding', 'not_assessed', 'other'];
// Mirrors CASE_TRANSITIONS in services/case_service/app/main.py so only valid moves are offered.
const NEXT_STATUSES: Record<string, string[]> = {
  unverified: ['triage'], triage: ['open', 'referred', 'closed'], open: ['investigating', 'on_hold', 'closed'],
  investigating: ['decision_pending', 'on_hold', 'closed'], on_hold: ['open', 'investigating', 'closed'],
  decision_pending: ['closed', 'investigating'], referred: ['closed'], closed: [],
};
const OUTCOMES = ['substantiated', 'partially_substantiated', 'unsubstantiated', 'inconclusive', 'referred', 'duplicate', 'withdrawn', 'out_of_scope', 'no_action_required'];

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
  const [loadError, setLoadError] = useState('');
  const [report, setReport] = useState<RecordView | null>(null);
  const [publication, setPublication] = useState<CasePublicationView | null>(null);
  const [messages, setMessages] = useState<MailboxMessage[]>([]);
  const [investigations, setInvestigations] = useState<InvestigationView[]>([]);
  const [plans, setPlans] = useState<ProtectionPlanView[]>([]);
  const [staffSubjects, setStaffSubjects] = useState<string[]>([]);
  const [clocks, setClocks] = useState<CaseClocksView | null>(null);
  const [remediation, setRemediation] = useState<RemediationView[]>([]);
  const [links, setLinks] = useState<CaseLinkView[]>([]);
  const [otherCases, setOtherCases] = useState<QueueEntry[]>([]);
  const [outcome, setOutcome] = useState('');
  const [declaredConflicts, setDeclaredConflicts] = useState('');
  const [attested, setAttested] = useState(false);
  const [target, setTarget] = useState('');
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
      const [caseRow, reportRow, pub, thread, inv, protection, staff, clockView, actions, caseLinks, queue] = await Promise.all([
        getCase(id, session),
        getStaffReport(id, session).catch(() => null),
        getCasePublication(id, session).catch(() => null),
        listMailboxThread(id, session).catch(() => []),
        listInvestigations(id, session),
        listProtectionPlans(id, session),
        listStaffIdentities(session).catch(() => []),
        getCaseClocks(id, session).catch(() => null),
        listRemediation(id, session).catch(() => []),
        listCaseLinks(id, session).catch(() => []),
        getCaseQueue(session, { include_closed: true }).catch(() => null),
      ]);
      setRow(caseRow); setLoadError(''); setReport(reportRow); setPublication(pub); setMessages(thread);
      setClocks(clockView); setRemediation(actions); setLinks(caseLinks); setOtherCases(queue?.items ?? []);
      setTarget((current) => (NEXT_STATUSES[caseRow.status] ?? []).includes(current) ? current : (NEXT_STATUSES[caseRow.status]?.[0] ?? ''));
      setInvestigations(inv); setPlans(protection);
      setStaffSubjects((staff as Array<{ external_subject: string }>).map((item) => item.external_subject));
      if (pub) { setSummary(pub.summary); setClassification(pub.classification ?? ''); }
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Could not load case workspace');
    }
  }, [id, session, push]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (session.subject && !staffSubjects.includes(session.subject)) setStaffSubjects((current) => [session.subject, ...current]); }, [session.subject, staffSubjects]);

  async function transition() {
    try { await transitionCase(id, target, reason, session, target === 'closed' ? outcome : undefined); setReason(''); setOutcome(''); await load(); }
    catch (error) { push(error instanceof Error ? error.message : 'Transition failed', 'danger'); }
  }

  async function assign() {
    if (!session.roles.includes('case_manager')) { push('A case manager role is required to assign cases.', 'warn'); return; }
    if (!subject) { push('Select a staff member before assigning.', 'warn'); return; }
    const conflicts = declaredConflicts.split(/[\n,]/).map((item) => item.trim()).filter(Boolean);
    if (!conflicts.length && !attested) { push('Confirm the conflict screen, or record the declared conflicts.', 'warn'); return; }
    try {
      const check = await createConflictCheck(id, { candidate_subject_id: subject, conflicts, decision: conflicts.length ? 'conflicted' : 'clear' }, session);
      if (conflicts.length) { push('Conflict recorded. This person cannot be assigned to the case.', 'warn'); setDeclaredConflicts(''); setAttested(false); return; }
      await createCaseAssignment(id, { subject_id: subject, role: assignmentRole, purpose: session.purpose, valid_until: new Date(Date.now() + 30 * 86400000).toISOString(), conflict_check_id: check.id }, session);
      setAttested(false); push('Conflict-cleared assignment created', 'ok');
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
      <PageHeader eyebrow="Case workspace" title={row?.public_reference ?? (loadError ? 'Case unavailable' : 'Loading case')} subtitle="A tenant-scoped workspace for the report, response, decisions and audit trail." actions={<Link href="/cases" className="btn btn-ghost btn-sm">Queue</Link>} />
      {!row && loadError && <EmptyState title="This case could not be opened" description={`${loadError}. It may not exist, may belong to another organisation, or the case service may be unavailable.`} action={<Button variant="secondary" onClick={() => { setLoadError(''); void load(); }}>Try again</Button>} />}
      {row && <>
        <div className="grid">
          <Panel title="Case status"><div className="row" style={{ gap: 8 }}><StatusPill status={row.status} />{clocks && <Badge tone={CLOCK_TONE[clocks.deadline_state]}>{CLOCK_LABEL[clocks.deadline_state]}</Badge>}</div><Kv columns={1} items={[{ label: 'Reference', value: row.public_reference }, { label: 'Jurisdiction', value: row.jurisdiction_code }, { label: 'Severity', value: <Badge>{row.severity_band}</Badge> }, { label: 'Created', value: new Date(row.created_at).toLocaleString() }, ...(clocks?.outcome ? [{ label: 'Outcome', value: label(clocks.outcome) }] : [])]}/></Panel>
          <Panel title="Reported context"><Kv columns={1} items={[{ label: 'Reporter type', value: label(payload.reporter_type) || 'Not specified' }, { label: 'Reporting mode', value: label(payload.mode) || 'Not specified' }, { label: 'Channel', value: label(payload.reporting_channel) || 'Open reporting' }, { label: 'Immediate risk', value: payload.immediate_risk ? 'Yes' : 'No' }]}/></Panel>
          {canManageCase && <Panel title="Lifecycle">{(NEXT_STATUSES[row.status] ?? []).length === 0 ? <p className="muted">This case is closed.</p> : <><Field label="Target status"><Select value={target} onChange={(event) => setTarget(event.target.value)}>{(NEXT_STATUSES[row.status] ?? []).map((value) => <option key={value} value={value}>{label(value)}</option>)}</Select></Field>{target === 'closed' && <Field label="Closure outcome" required hint="Describes the handling of the concern, never a judgement of a person."><Select value={outcome} onChange={(event) => setOutcome(event.target.value)}><option value="">Select an outcome</option>{OUTCOMES.map((value) => <option key={value} value={value}>{label(value)}</option>)}</Select></Field>}<Field label="Decision note" required><Textarea rows={3} value={reason} onChange={(event) => setReason(event.target.value)} /></Field><Button onClick={transition} disabled={reason.trim().length < 3 || !target || (target === 'closed' && !outcome)}>Apply transition</Button></>}</Panel>}
        </div>
        <Panel title="Original report" subtitle="Tenant-authorised staff view of the submitted report details.">
          <div className="stack"><div><strong>Concern</strong><p className="report-narrative">{reportText(payload, ['narrative', 'statement', 'description', 'concern'])}</p></div><div className="grid"><Kv columns={1} items={[{ label: 'Categories', value: Array.isArray(payload.taxonomy_codes) ? payload.taxonomy_codes.map(label).join(', ') : 'Not specified' }, { label: 'Approximate dates', value: Array.isArray(payload.approximate_dates) ? payload.approximate_dates.join(' to ') : 'Not specified' }]}/><Kv columns={1} items={[{ label: 'Protection requested', value: payload.protection_required ? 'Yes' : 'No' }, { label: 'Privacy receipt', value: payload.privacy_receipt ? 'Available' : 'Unavailable' }]}/></div></div>
        </Panel>
        <ClocksPanel clocks={clocks} canManage={canManageCase || session.roles.includes('triage_officer')} onChange={setClocks} />
        <div className="split">
           {canManageCase && <Panel title="Assignment"><Field label="Staff member"><Select value={subject} onChange={(event) => setSubject(event.target.value)}><option value="">Select a staff member</option>{[...new Set(staffSubjects)].filter((value) => value !== session.subject).map((value) => <option key={value} value={value}>{value}</option>)}</Select></Field><Field label="Role"><Select value={assignmentRole} onChange={(event) => setAssignmentRole(event.target.value)}>{['case_manager', 'investigator', 'reviewer', 'decision_maker'].map((value) => <option key={value} value={value}>{label(value)}</option>)}</Select></Field><Field label="Declared conflicts" hint="Relationships with anyone named in the report, one per line. Leave empty if none were declared."><Textarea rows={2} value={declaredConflicts} onChange={(event) => setDeclaredConflicts(event.target.value)} /></Field>{!declaredConflicts.trim() && <Checkbox checked={attested} onChange={(event) => setAttested(event.target.checked)} label="I have screened this person against the parties in the report and they declared no conflict." />}<Button onClick={assign} disabled={!subject || (!declaredConflicts.trim() && !attested)}>{declaredConflicts.trim() ? 'Record conflict' : 'Clear and assign'}</Button></Panel>}
           {canManageCase && <Panel title="Allegation classification"><Field label="Taxonomy code"><Select value={taxonomy} onChange={(event) => setTaxonomy(event.target.value)}>{TAXONOMY_CODES.map((value) => <option key={value} value={value}>{label(value)}</option>)}</Select></Field><Button onClick={async () => { try { await addAllegation(id, taxonomy, session); push('Allegation added', 'ok'); } catch (error) { push(error instanceof Error ? error.message : 'Could not add allegation', 'danger'); } }}>Add allegation</Button></Panel>}
        </div>
        <RemediationPanel caseId={id} actions={remediation} closed={row.status === 'closed'} canManage={canManageCase} onChange={async () => setRemediation(await listRemediation(id, session))} />
        <LinksPanel caseId={id} links={links} candidates={otherCases} canManage={canManageCase} onChange={async () => setLinks(await listCaseLinks(id, session))} />
        <Panel title="Mailbox activity" subtitle={`${messages.length} message${messages.length === 1 ? '' : 's'} · ${investigations.length} investigation${investigations.length === 1 ? '' : 's'} · ${plans.length} protection plan${plans.length === 1 ? '' : 's'}`}><div className="chat">{messages.length ? messages.map((message) => <div key={message.id} className={`bubble bubble-${message.sender === 'reporter' ? 'in' : 'out'}`}>{message.body}<span className="bubble-meta">{message.sender} · {new Date(message.created_at).toLocaleString()}</span></div>) : <EmptyState title="No messages yet" description="Reporter correspondence will appear here."/>}</div></Panel>
         {canPublish && <Panel title="Public publication" subtitle="Only publish a de-identified summary after human review."><StatusPill status={publication?.status ?? 'unpublished'} /><Field label="De-identified summary" required><Textarea rows={6} value={summary} onChange={(event) => setSummary(event.target.value)} /></Field><Field label="Classification"><Select value={classification} onChange={(event) => setClassification(event.target.value)}><option value="">Select classification</option>{CLASSIFICATIONS.map((value) => <option key={value} value={value}>{label(value)}</option>)}</Select></Field><div className="row"><Button variant="secondary" onClick={draft} loading={drafting}>Draft with AI</Button><Button onClick={publish} disabled={summary.trim().length < 40}>Publish</Button>{publication?.status === 'published' && <Button variant="danger" onClick={async () => { await unpublishCasePublication(id, session); await load(); }}>Unpublish</Button>}</div></Panel>}
      </>}
    </main>
  );
}
