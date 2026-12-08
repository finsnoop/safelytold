'use client';

/* Product views for the landing page, built from real UI rather than images
 * so they stay crisp, themeable (light/dark) and translatable. Data shown is
 * illustrative; every behaviour depicted exists in the product. */

import { Icon } from '@safelytold/ui/components';
import { useI18n } from '@safelytold/ui/context';

function Clock({ label, state, days, statutory }: { label: string; state: 'done' | 'running' | 'risk'; days?: number; statutory?: boolean }) {
  const { t } = useI18n();
  return (
    <div className="mk-clock">
      <span className={`mk-dot mk-dot-${state}`} aria-hidden />
      <span className="mk-clock-label">
        {label}
        {statutory && <em>{t('mock_statutory')}</em>}
      </span>
      <span className={`mk-chip mk-chip-${state}`}>
        {state === 'done' ? t('mock_done') : t('mock_due_days', { n: days ?? 0 })}
      </span>
    </div>
  );
}

/** Hero: one live case, showing the anonymous mailbox and legal clocks. */
export function HeroCaseMockup() {
  const { t } = useI18n();
  return (
    <div className="mk-window" aria-hidden>
      <div className="mk-window-bar"><span /><span /><span /></div>
      <div className="mk-case-head">
        <div>
          <span className="mk-muted">{t('mock_case_label')}</span>
          <strong className="mono">ST-4F2A-91C7</strong>
        </div>
        <span className="mk-chip mk-chip-running">{t('mock_status_triage')}</span>
      </div>
      <div className="mk-chat">
        <div className="mk-bubble mk-bubble-out">
          <span className="mk-who"><Icon name="userCheck" size={13} />{t('mock_handler')}</span>
          {t('mock_msg_handler')}
        </div>
        <div className="mk-bubble mk-bubble-in">
          <span className="mk-who"><Icon name="eyeOff" size={13} />{t('mock_anonymous')}</span>
          {t('mock_msg_reporter')}
        </div>
      </div>
      <div className="mk-clocks">
        <Clock label={t('mock_ack')} state="done" statutory />
        <Clock label={t('mock_feedback')} state="running" days={84} statutory />
      </div>
    </div>
  );
}

export function MailboxMockup() {
  const { t } = useI18n();
  return (
    <div className="mk-card" aria-hidden>
      <div className="mk-chat">
        <div className="mk-bubble mk-bubble-out"><span className="mk-who"><Icon name="userCheck" size={13} />{t('mock_handler')}</span>{t('mock_msg_handler')}</div>
        <div className="mk-bubble mk-bubble-in"><span className="mk-who"><Icon name="eyeOff" size={13} />{t('mock_anonymous')}</span>{t('mock_msg_reporter')}</div>
      </div>
      <div className="mk-compose"><Icon name="lock" size={14} /><span className="mk-line" /><span className="mk-send"><Icon name="send" size={14} /></span></div>
    </div>
  );
}

export function ClocksMockup() {
  const { t } = useI18n();
  return (
    <div className="mk-card" aria-hidden>
      <div className="mk-flag-row"><span className="mk-flag">EU</span><span className="mk-flag">ZA</span><span className="mk-flag">UK</span><span className="mk-flag">US</span></div>
      <div className="mk-clocks">
        <Clock label={t('mock_ack')} state="done" statutory />
        <Clock label={t('mock_decision')} state="risk" days={3} statutory />
        <Clock label={t('mock_feedback')} state="running" days={61} />
      </div>
    </div>
  );
}

export function FairnessMockup() {
  const { t } = useI18n();
  return (
    <div className="mk-card" aria-hidden>
      <strong className="mk-card-title"><Icon name="scale" size={16} />{t('mock_conflict_title')}</strong>
      <div className="mk-check mk-check-blocked"><Icon name="close" size={14} />{t('mock_conflict_self')}</div>
      <div className="mk-check mk-check-ok"><Icon name="check" size={14} />{t('mock_conflict_clear')}</div>
      <div className="mk-check mk-check-pending"><Icon name="clock" size={14} />{t('mock_finding')}</div>
    </div>
  );
}

export function RemediationMockup() {
  const { t } = useI18n();
  return (
    <div className="mk-card" aria-hidden>
      {[
        [t('mock_fix_1'), 'done', t('mock_verified')],
        [t('mock_fix_2'), 'running', t('mock_in_progress')],
      ].map(([label, state, status]) => (
        <div className="mk-task" key={label}>
          <span className={`mk-dot mk-dot-${state}`} />
          <span className="mk-task-label">{label}</span>
          <span className={`mk-chip mk-chip-${state}`}>{status}</span>
        </div>
      ))}
      <div className="mk-progress"><span style={{ width: '50%' }} /></div>
    </div>
  );
}

export function BoardMockup() {
  const { t } = useI18n();
  const bars = [62, 88, 44, 70, 96, 58];
  return (
    <div className="mk-card" aria-hidden>
      <strong className="mk-card-title"><Icon name="chart" size={16} />{t('mock_board_title')}</strong>
      <div className="mk-bars">
        {bars.map((height, index) => <span key={index} style={{ height: `${height}%` }}><i /></span>)}
      </div>
      <span className="mk-muted mk-small">{t('mock_board_note')}</span>
    </div>
  );
}

export function JournalMockup() {
  const { t } = useI18n();
  return (
    <div className="mk-card mk-journal" aria-hidden>
      <span className="mk-lock"><Icon name="lock" size={26} /></span>
      <strong>{t('mock_journal_locked')}</strong>
      <span className="mk-muted">{t('mock_journal_entries', { n: 7 })}</span>
      <div className="mk-pass">•••••••••••••</div>
    </div>
  );
}
