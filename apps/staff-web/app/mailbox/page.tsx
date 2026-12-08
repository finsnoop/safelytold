'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Alert, Badge, Button, EmptyState, Field, PageHeader, Panel, StatusPill, Textarea } from '@safelytold/ui/components';
import { getStaffReport, listCases, listMailboxChallenges, listMailboxConcerns, listMailboxThread, replyMailboxMessage, type CaseView, type MailboxMessage, type RecordView } from '@safelytold/ui/api';
import { useI18n, useSession, useToast } from '@safelytold/ui/context';
import { formatDate } from '@safelytold/ui/hooks';
import { CASE_STATUS_LABELS } from '../../lib/staff';

export default function MailboxRoomPage() {
  const { t } = useI18n();
  const { session } = useSession();
  const { push } = useToast();
  const [cases, setCases] = useState<CaseView[]>([]);
  const [report, setReport] = useState<RecordView | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<MailboxMessage[]>([]);
  const [concerns, setConcerns] = useState<{ id: string; risk_band: string; details: string; status: string; created_at: string }[]>([]);
  const [challenges, setChallenges] = useState<{ id: string; reason_category: string; details: string; status: string; created_at: string }[]>([]);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('active');
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { listCases(session).then((items) => { setCases(items); setActiveId((current) => current ?? items[0]?.id ?? null); }).catch(() => setCases([])); }, [session.accessToken, session.tenantId]);

  const visibleCases = useMemo(() => cases.filter((item) => {
    const matchesFilter = filter === 'all' || (filter === 'active' ? item.status !== 'closed' : item.status === 'closed');
    const needle = query.trim().toLowerCase();
    return matchesFilter && (!needle || `${item.public_reference} ${item.jurisdiction_code} ${item.severity_band}`.toLowerCase().includes(needle));
  }), [cases, filter, query]);

  const load = useCallback(async (caseId: string) => {
    setLoading(true); setError(null);
    try {
      const [thread, concernList, challengeList, reportRow] = await Promise.all([
        listMailboxThread(caseId, session), listMailboxConcerns(caseId, session), listMailboxChallenges(caseId, session), getStaffReport(caseId, session).catch(() => null),
      ]);
      setMessages(thread); setConcerns(concernList); setChallenges(challengeList); setReport(reportRow);
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not load mailbox context'); }
    finally { setLoading(false); }
  }, [session]);

  useEffect(() => { if (activeId) void load(activeId); }, [activeId, load]);

  async function sendReply() {
    if (!activeId || !draft.trim()) return;
    setSending(true);
    try { await replyMailboxMessage(activeId, draft.trim(), session); setDraft(''); await load(activeId); push(t('mbx_sent_ok'), 'ok'); }
    catch (err) { push(err instanceof Error ? err.message : t('mbx_send_failed'), 'danger'); }
    finally { setSending(false); }
  }

  const activeCase = cases.find((item) => item.id === activeId);
  const payload = report?.payload ?? {};
  const narrative = ['narrative', 'statement', 'description', 'concern'].map((key) => payload[key]).find((value) => typeof value === 'string' && value.trim()) as string | undefined;

  return <main className="shell">
    <PageHeader eyebrow="Case communications" title="Mailbox" subtitle="Prioritise reporter messages, risk signals and the report context from one tenant-scoped workspace." />
    <div className="grid"><Panel title="Open cases"><strong className="stat-value">{cases.filter((item) => item.status !== 'closed').length}</strong><span className="muted">requiring attention</span></Panel><Panel title="Unread context"><strong className="stat-value">{messages.filter((item) => !item.read_at && item.sender === 'reporter').length}</strong><span className="muted">reporter messages</span></Panel><Panel title="Risk signals"><strong className="stat-value">{concerns.length + challenges.length}</strong><span className="muted">on selected case</span></Panel></div>
    <div className="split">
      <Panel title="Case inbox" subtitle={`${visibleCases.length} of ${cases.length} cases`} padded={false}>
        <div className="panel-body"><Field label="Find a case"><input className="input" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Reference, jurisdiction or severity" /></Field><div className="row"><Button size="sm" variant={filter === 'active' ? 'primary' : 'ghost'} onClick={() => setFilter('active')}>Active</Button><Button size="sm" variant={filter === 'all' ? 'primary' : 'ghost'} onClick={() => setFilter('all')}>All</Button><Button size="sm" variant={filter === 'closed' ? 'primary' : 'ghost'} onClick={() => setFilter('closed')}>Closed</Button></div></div>
        {visibleCases.length ? <ul className="plain-list">{visibleCases.map((item) => <li key={item.id}><button type="button" className={`staff-nav-link${activeId === item.id ? ' staff-nav-active' : ''}`} onClick={() => setActiveId(item.id)} style={{ width: '100%', textAlign: 'left' }}><span className="mono">{item.public_reference}</span><span className="muted" style={{ display: 'block' }}>{CASE_STATUS_LABELS[item.status] ?? item.status} · {item.severity_band} · {item.jurisdiction_code}</span></button></li>)}</ul> : <div className="panel-body"><EmptyState title="No matching cases" description="Try another filter or search term." /></div>}
      </Panel>
      <div className="stack" style={{ flex: 1 }}>
        {!activeCase ? <Panel title="Select a case"><EmptyState title="Mailbox is ready" description="Select a case to view its report, conversation and risk context." /></Panel> : <>
          <Panel title={activeCase.public_reference} subtitle={`${CASE_STATUS_LABELS[activeCase.status] ?? activeCase.status} · ${activeCase.severity_band} · ${activeCase.jurisdiction_code}`}><div className="row" style={{ justifyContent: 'space-between' }}><StatusPill status={activeCase.status} /><Link className="btn btn-secondary btn-sm" href={`/cases/${activeCase.id}`}>Open case workspace</Link></div>{narrative && <><hr className="divider" /><strong>Report summary</strong><p className="report-narrative">{narrative}</p></>}</Panel>
          <Panel title="Reporter conversation" subtitle={loading ? 'Loading…' : `${messages.length} message${messages.length === 1 ? '' : 's'}`} padded={false}>{error && <div className="panel-body"><Alert tone="danger" title="Could not load mailbox">{error}</Alert></div>}<div style={{ padding: '16px 18px', minHeight: 180 }}><div className="chat">{!loading && !messages.length ? <EmptyState title="No messages yet" description="Reporter messages will appear here." /> : messages.map((message) => <div key={message.id} className={`bubble bubble-${message.sender === 'reporter' ? 'in' : 'out'}`}>{message.body}<span className="bubble-meta">{message.sender} · {formatDate(message.created_at)}</span></div>)}</div></div><div style={{ padding: '14px 18px', borderTop: '1px solid var(--line)' }}><Field label="Reply to reporter"><Textarea rows={3} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Write a clear, trauma-informed response…" /></Field><Button onClick={sendReply} loading={sending} disabled={!draft.trim()}>Send reply</Button></div></Panel>
          <div className="grid"><Panel title="Retaliation concerns">{concerns.length ? concerns.map((item) => <div key={item.id} className="panel-body"><StatusPill status={item.status} label={item.risk_band} /><p className="muted">{item.details}</p></div>) : <div className="panel-body"><EmptyState title="No concerns" description="No retaliation concerns recorded for this case." /></div>}</Panel><Panel title="Conflict challenges">{challenges.length ? challenges.map((item) => <div key={item.id} className="panel-body"><Badge tone="warn">{item.reason_category}</Badge><p className="muted">{item.details}</p></div>) : <div className="panel-body"><EmptyState title="No challenges" description="No conflict challenges recorded for this case." /></div>}</Panel></div>
        </>}
      </div>
    </div>
  </main>;
}
