'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Badge, Button, EmptyState, Field, Input, Panel, Select, Textarea } from '@safelytold/ui/components';
import {
  addCaseLink, addRemediation, recordCaseMilestone, removeCaseLink, transitionRemediation,
  type CaseClocksView, type CaseLinkView, type Milestone, type QueueEntry, type RemediationView,
} from '@safelytold/ui/api';
import { useSession, useToast } from '@safelytold/ui/context';
import { CLOCK_LABEL, CLOCK_TONE, label, remainingLabel } from '../../../lib/clocks';

const MILESTONE_ACTION: Record<Milestone, string> = {
  risk_reviewed: 'Record risk review',
  acknowledged: 'Record acknowledgement sent',
  decision_communicated: 'Record decision notice sent',
  feedback_provided: 'Record feedback given',
};

const REMEDIATION_CATEGORIES = ['policy_change', 'training', 'process_control', 'disciplinary_referral', 'restorative', 'protection_measure', 'system_access', 'communication', 'other'];
const REMEDIATION_TONE: Record<RemediationView['status'], 'neutral' | 'info' | 'warn' | 'ok' | 'danger'> = {
  open: 'neutral', in_progress: 'info', done: 'warn', verified: 'ok', cancelled: 'neutral',
};

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

export function ClocksPanel({ clocks, canManage, onChange }: { clocks: CaseClocksView | null; canManage: boolean; onChange: (next: CaseClocksView) => void }) {
  const { session } = useSession();
  const { push } = useToast();
  const [busy, setBusy] = useState<Milestone | null>(null);
  if (!clocks) return null;

  async function record(milestone: Milestone) {
    setBusy(milestone);
    try { onChange(await recordCaseMilestone(clocks!.id, milestone, session)); push('Milestone recorded', 'ok'); }
    catch (error) { push(errorText(error, 'Could not record milestone'), 'danger'); }
    finally { setBusy(null); }
  }

  return (
    <Panel title="Response deadlines" subtitle={`${clocks.regime_name}. Durations come from the jurisdiction legal pack and need local counsel sign-off.`}>
      <div className="stack">
        {clocks.clocks.map((clock) => (
          <div key={clock.key} className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ minWidth: 220, flex: 1 }}>
              <strong>{clock.label}</strong>{' '}
              <Badge tone={clock.basis === 'statutory' ? 'violet' : 'neutral'}>{clock.basis}</Badge>
              <div className="muted" style={{ fontSize: 13 }}>
                {clock.due_at ? `Due ${new Date(clock.due_at).toLocaleString()}` : 'Starts when the reporter is acknowledged'}
                {clock.satisfied_at ? ` · done ${new Date(clock.satisfied_at).toLocaleString()}` : clock.remaining_hours !== null ? ` · ${remainingLabel(clock.remaining_hours)}` : ''}
              </div>
              <div className="muted" style={{ fontSize: 12 }}>{clock.reference}</div>
            </div>
            <div className="row" style={{ gap: 8 }}>
              <Badge tone={CLOCK_TONE[clock.state]}>{CLOCK_LABEL[clock.state]}</Badge>
              {canManage && !clock.satisfied_at && clock.satisfied_by !== 'risk_reviewed' && (clocks.status !== 'closed' || clock.satisfied_by === 'feedback_provided') && (
                <Button size="sm" variant="secondary" loading={busy === clock.satisfied_by} onClick={() => void record(clock.satisfied_by)}>
                  {MILESTONE_ACTION[clock.satisfied_by]}
                </Button>
              )}
            </div>
          </div>
        ))}
        {clocks.retaliation_followup_days.length > 0 && (
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            Anti-retaliation check-ins for this regime: day {clocks.retaliation_followup_days.join(', ')} after the report.
          </p>
        )}
      </div>
    </Panel>
  );
}

export function RemediationPanel({ caseId, actions, closed, canManage, onChange }: { caseId: string; actions: RemediationView[]; closed: boolean; canManage: boolean; onChange: () => Promise<void> }) {
  const { session } = useSession();
  const { push } = useToast();
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('process_control');
  const [owner, setOwner] = useState('');
  const [due, setDue] = useState(() => new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10));
  const [notes, setNotes] = useState<Record<string, string>>({});
  const canVerify = session.roles.some((role) => ['reviewer', 'decision_maker', 'tenant_admin', 'tenant_owner', 'platform_super_admin'].includes(role));

  async function add() {
    try {
      await addRemediation(caseId, { title: title.trim(), category, owner_ref: owner.trim(), due_at: new Date(`${due}T17:00:00`).toISOString() }, session);
      setTitle(''); setOwner(''); await onChange(); push('Remediation action added', 'ok');
    } catch (error) { push(errorText(error, 'Could not add action'), 'danger'); }
  }

  async function move(action: RemediationView, status: 'in_progress' | 'done' | 'verified' | 'cancelled') {
    try { await transitionRemediation(caseId, action.id, status, session, notes[action.id]); await onChange(); }
    catch (error) { push(errorText(error, 'Could not update action'), 'danger'); }
  }

  const open = actions.filter((a) => !['verified', 'cancelled'].includes(a.status)).length;
  return (
    <Panel title="Remediation and effectiveness" subtitle={`${open} open · a case closes only when every action is independently verified or cancelled with a reason.`}>
      <div className="stack">
        {actions.length === 0 ? <EmptyState title="No remediation actions" description="Record what will change, who owns it and when. Substantiated outcomes need at least one verified action." /> : actions.map((action) => (
          <div key={action.id} className="card" style={{ padding: 12 }}>
            <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <strong>{action.title}</strong>
                <div className="muted" style={{ fontSize: 13 }}>{label(action.category)} · owner {action.owner_ref} · due {new Date(action.due_at).toLocaleDateString()}{action.overdue ? ' · overdue' : ''}</div>
                {action.completed_by && <div className="muted" style={{ fontSize: 12 }}>Completed by {action.completed_by}{action.verified_by ? `, verified by ${action.verified_by}` : ''}</div>}
                {action.note && <div className="muted" style={{ fontSize: 12 }}>Note: {action.note}</div>}
              </div>
              <Badge tone={action.overdue ? 'danger' : REMEDIATION_TONE[action.status]}>{label(action.status)}</Badge>
            </div>
            {!['verified', 'cancelled'].includes(action.status) && (
              <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                <Input aria-label="Note for this action" placeholder="Note (required to verify or cancel)" value={notes[action.id] ?? ''} onChange={(e) => setNotes((n) => ({ ...n, [action.id]: e.target.value }))} style={{ flex: 1, minWidth: 200 }} />
                {action.status === 'open' && <Button size="sm" variant="secondary" onClick={() => void move(action, 'in_progress')}>Start</Button>}
                {['open', 'in_progress'].includes(action.status) && <Button size="sm" variant="secondary" onClick={() => void move(action, 'done')}>Mark done</Button>}
                {action.status === 'done' && canVerify && <Button size="sm" onClick={() => void move(action, 'verified')} disabled={!notes[action.id]?.trim() || action.completed_by === session.subject} title={action.completed_by === session.subject ? 'Someone other than the person who completed it must verify' : undefined}>Verify effective</Button>}
                {action.status === 'done' && <Button size="sm" variant="ghost" onClick={() => void move(action, 'in_progress')}>Reopen</Button>}
                {canManage && action.status !== 'done' && <Button size="sm" variant="ghost" onClick={() => void move(action, 'cancelled')} disabled={!notes[action.id]?.trim()}>Cancel</Button>}
              </div>
            )}
          </div>
        ))}
        {canManage && !closed && (
          <div className="stack">
            <Field label="Action" required><Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Separate approval for supplier onboarding" /></Field>
            <div className="grid">
              <Field label="Category"><Select value={category} onChange={(e) => setCategory(e.target.value)}>{REMEDIATION_CATEGORIES.map((value) => <option key={value} value={value}>{label(value)}</option>)}</Select></Field>
              <Field label="Owner" required><Input value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="Role or team" /></Field>
              <Field label="Due"><Input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
            </div>
            <div><Button onClick={() => void add()} disabled={title.trim().length < 3 || !owner.trim()}>Add action</Button></div>
          </div>
        )}
      </div>
    </Panel>
  );
}

export function LinksPanel({ caseId, links, candidates, canManage, onChange }: { caseId: string; links: CaseLinkView[]; candidates: QueueEntry[]; canManage: boolean; onChange: () => Promise<void> }) {
  const { session } = useSession();
  const { push } = useToast();
  const [target, setTarget] = useState('');
  const [relation, setRelation] = useState<'related' | 'duplicate_of' | 'parent_of'>('related');
  const [rationale, setRationale] = useState('');
  const linked = new Set(links.map((l) => l.case_id));
  const options = candidates.filter((c) => c.id !== caseId && !linked.has(c.id));

  async function add() {
    try { await addCaseLink(caseId, { linked_case_id: target, relation, rationale: rationale.trim() }, session); setTarget(''); setRationale(''); await onChange(); push('Cases linked', 'ok'); }
    catch (error) { push(errorText(error, 'Could not link cases'), 'danger'); }
  }

  return (
    <Panel title="Linked cases" subtitle="Connect duplicate and related reports so patterns are handled together, without exposing reporters to each other.">
      <div className="stack">
        {links.length === 0 ? <p className="muted" style={{ margin: 0 }}>No linked cases.</p> : links.map((link) => (
          <div key={link.id} className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
            <div>
              <Badge tone="info">{label(link.relation)}</Badge>{' '}
              {link.case_id ? <Link className="mono" href={`/cases/${link.case_id}`}>{link.public_reference}</Link> : <span className="muted">unavailable</span>}
              <div className="muted" style={{ fontSize: 12 }}>{link.rationale}</div>
            </div>
            {canManage && <Button size="sm" variant="ghost" onClick={async () => { try { await removeCaseLink(caseId, link.id, session); await onChange(); } catch (error) { push(errorText(error, 'Could not unlink'), 'danger'); } }}>Unlink</Button>}
          </div>
        ))}
        {canManage && (
          <div className="stack">
            <div className="grid">
              <Field label="Case"><Select value={target} onChange={(e) => setTarget(e.target.value)}><option value="">Select a case</option>{options.map((c) => <option key={c.id} value={c.id}>{c.public_reference} · {label(c.status)}</option>)}</Select></Field>
              <Field label="Relation"><Select value={relation} onChange={(e) => setRelation(e.target.value as typeof relation)}><option value="related">Related</option><option value="duplicate_of">This is a duplicate of</option><option value="parent_of">This is the parent of</option></Select></Field>
            </div>
            <Field label="Rationale" required><Textarea rows={2} value={rationale} onChange={(e) => setRationale(e.target.value)} placeholder="Why these cases belong together (no identifying details)" /></Field>
            <div><Button variant="secondary" onClick={() => void add()} disabled={!target || rationale.trim().length < 3}>Link case</Button></div>
          </div>
        )}
      </div>
    </Panel>
  );
}
