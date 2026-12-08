'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Alert, Badge, Button, DataTable, EmptyState, Field, Input, Kv, PageHeader, Panel, StatusPill } from '@safelytold/ui/components';
import { getReporterReport, getReporterTracking, listMailboxMessages, reporterSession, type MailboxMessage, type RecordView, type ReporterTrackingView } from '@safelytold/ui/api';
import { useI18n, useToast } from '@safelytold/ui/context';
import { formatDate } from '@safelytold/ui/hooks';
import { CASE_STATUS_LABELS, loadReporterCase, storeReporterCase } from '../../../lib/reporter';

export default function CasePage() {
  const { t } = useI18n();
  const { push } = useToast();
  const [caseId, setCaseId] = useState<string | null>(null);
  const [publicCode, setPublicCode] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [secret, setSecret] = useState('');
  const [opening, setOpening] = useState(false);
  const [report, setReport] = useState<RecordView | null>(null);
  const [tracking, setTracking] = useState<ReporterTrackingView | null>(null);
  const [messages, setMessages] = useState<MailboxMessage[]>([]);
  const [narrative, setNarrative] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const stored = loadReporterCase();
    if (stored) {
      setCaseId(stored.caseId);
      setPublicCode(stored.publicCode);
      if (stored.publicCode && !code) setCode(stored.publicCode);
      if (stored.token) setToken(stored.token);
    }
  }, []);

  const loadCase = useCallback(async (id: string, access: string | null) => {
    setLoading(true);
    setError(null);
    if (!access) {
      setLoading(false);
      return;
    }
    try {
      const [reportRecord, trackingView, mailboxList] = await Promise.all([
        getReporterReport(id, access).catch(() => null),
        getReporterTracking(id, access).catch(() => null),
        listMailboxMessages(id, access).catch(() => []),
      ]);
      setReport(reportRecord);
      setTracking(trackingView);
      setMessages(mailboxList ?? []);

      // Older versions kept a local narrative copy beside its key; remove it.
      localStorage.removeItem(`wpc:reporter:narrative:${id}`);
      const serverNarrative = (reportRecord?.payload as Record<string, unknown> | undefined)?.narrative;
      setNarrative(typeof serverNarrative === 'string' && serverNarrative.trim() ? serverNarrative : null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('cse_toast_load_failed'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (caseId && token) loadCase(caseId, token);
  }, [caseId, token, loadCase]);

  async function open(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setOpening(true);
    try {
      const result = await reporterSession(code.trim(), secret.trim());
      storeReporterCase({
        caseId: result.case_id,
        publicCode: code.trim(),
        token: result.session,
        expiresAt: result.expires_at,
      });
      setCaseId(result.case_id);
      setPublicCode(code.trim());
      setToken(result.session);
      push(t('cse_toast_loaded'), 'ok');
    } catch (err) {
      setError(err instanceof Error ? err.message : t('cse_open_error_failed'));
    } finally {
      setOpening(false);
    }
  }

  const status = tracking?.case.status ?? (report?.payload as Record<string, string> | undefined)?.status ?? 'unverified';
  const statusLabel = CASE_STATUS_LABELS[status] ?? CASE_STATUS_LABELS.unverified;
  const activeMessages = messages.length;

  if (!caseId || !token) {
    return (
      <main className="shell">
        <PageHeader eyebrow={t('cse_eyebrow')} title={t('cse_track_title')} subtitle={t('cse_track_subtitle')} />
        <div className="split">
          <Panel title={t('cse_open_case_title')}>
            <form onSubmit={open}>
              <Field label={t('cse_field_case_code')} required>
                <Input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" />
              </Field>
              <Field label={t('cse_field_secret')} required>
                <Input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" />
              </Field>
              {error && <Alert tone="danger" title={t('cse_alert_unable_open')}>{error}</Alert>}
              <Button type="submit" loading={opening} size="lg">{t('cse_open_case_button')}</Button>
            </form>
          </Panel>
          <Panel title={t('cse_lost_codes_title')}>
            <p>
              {t('cse_lost_codes_body')}
            </p>
            <Button variant="secondary" onClick={() => (window.location.href = '/journal')}>{t('cse_open_journal_button')}</Button>
          </Panel>
        </div>
      </main>
    );
  }

  return (
    <main className="shell">
      <PageHeader
        eyebrow={t('cse_eyebrow')}
        title={t('cse_case_title', { code: publicCode ?? caseId.slice(0, 8) })}
        subtitle={t('cse_subtitle')}
        actions={<Button variant="ghost" size="sm" onClick={() => loadCase(caseId, token)}>{t('cse_refresh')}</Button>}
      />

      {loading && <p className="muted">{t('cse_loading_details')}</p>}
      {error && <Alert tone="danger" title={t('cse_alert_error_title')}>{error}</Alert>}

      {report && (
        <div className="grid">
          <Panel title={t('cse_status_title')}>
            <StatusPill status={status} label={t(statusLabel.key)} />
            <Kv
              columns={1}
              items={[
                { label: t('cse_kv_case_ref'), value: <span className="mono">{tracking?.case.public_reference ?? caseId}</span> },
                { label: t('cse_kv_mode'), value: (report.payload as Record<string, unknown>).mode as string },
                { label: t('cse_kv_jurisdiction'), value: (report.payload as Record<string, unknown>).jurisdiction_code as string },
                { label: t('cse_kv_submitted'), value: formatDate((report.payload as Record<string, unknown>).created_at as string) },
              ]}
            />
          </Panel>
          {tracking?.clocks && tracking.clocks.length > 0 && (
            <Panel title={t('cse_rights_title')} subtitle={t('cse_rights_subtitle')}>
              <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                {tracking.clocks.map((clock) => {
                  const date = clock.due_at ? formatDate(clock.due_at) : '';
                  const [tone, text] = clock.state === 'met' || clock.state === 'met_late'
                    ? ['ok', t('cse_clock_done')] as const
                    : clock.state === 'breached' ? ['danger', t('cse_clock_overdue', { date })] as const
                    : clock.state === 'not_started' ? ['neutral', t('cse_clock_waiting')] as const
                    : clock.state === 'closed_unmet' ? ['neutral', t('cse_clock_closed')] as const
                    : ['info', t('cse_clock_due', { date })] as const;
                  return (
                    <li key={clock.key}>
                      <strong>{t(`cse_clock_${clock.key}`)}</strong>
                      {clock.basis === 'statutory' && <span className="muted" style={{ fontSize: 12 }}> · {t('cse_clock_statutory')}</span>}
                      <div><Badge tone={tone}>{text}</Badge></div>
                    </li>
                  );
                })}
              </ul>
            </Panel>
          )}
          <Panel title={t('cse_protection_title')}>
            {(report.payload as Record<string, unknown>).protection_required || (report.payload as Record<string, unknown>).immediate_risk ? (
              <div>
                <Badge tone="ok">{t('cse_plan_active')}</Badge>
                <p className="muted" style={{ margin: '6px 0 0' }}>
                  {t('cse_protection_requested')}
                </p>
              </div>
            ) : (
              <p className="muted">{t('cse_no_protection_plan')}</p>
            )}
          </Panel>
          <Panel title={t('cse_mailbox_title')}>
            <Badge tone="info">{t('cse_message_count', { count: activeMessages })}</Badge>
            <p className="muted">{t('cse_mailbox_body')}</p>
            <Link href="/control-room/mailbox" className="btn btn-secondary btn-md">{t('cse_open_mailbox')}</Link>
          </Panel>
        </div>
      )}

      <div className="stack" style={{ marginTop: 20 }}>
        {narrative && (
          <Panel title={t('cse_narrative_title')}>
            <Alert tone="info" title={t('cse_local_copy_title')}>
              <p>{t('cse_local_copy_body')}</p>
            </Alert>
            <p style={{ whiteSpace: 'pre-wrap' }}>{narrative}</p>
          </Panel>
        )}

        <Panel title={t('cse_activity_title')} subtitle={t('cse_activity_subtitle')} padded={false}>
          <DataTable
            keyField="id"
            loading={loading}
            empty={<EmptyState title={t('cse_activity_empty_title')} description={t('cse_activity_empty_description')} />}
            columns={[
              { key: 'kind', label: t('cse_col_record'), render: (r) => <Badge tone="accent">{r.kind.replace(/_/g, ' ')}</Badge> },
              { key: 'status', label: t('cse_col_status'), render: (r) => <StatusPill status={r.status} /> },
              { key: 'payload', label: t('cse_col_details'), render: (r) => <span className="mono">{JSON.stringify(r.payload).slice(0, 140)}</span> },
            ]}
            rows={tracking?.records ?? []}
          />
        </Panel>
      </div>
    </main>
  );
}