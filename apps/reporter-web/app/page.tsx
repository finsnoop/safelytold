'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { Badge, Icon, type IconName } from '@safelytold/ui/components';
import { WorldInsights } from './WorldInsights';
import {
  BoardMockup, ClocksMockup, FairnessMockup, HeroCaseMockup, JournalMockup, MailboxMockup, RemediationMockup,
} from './HomeMockups';
import { REPORT_MODES } from '../lib/reporter';
import { useI18n } from '@safelytold/ui/context';

/* Landing page. It serves two audiences at once: someone who needs to report
 * now (routes stay above the fold, nothing stands between them and the form)
 * and an organisation evaluating SafelyTold (the story follows). Every claim
 * must stay true of the implementation. */

const FEATURES = [
  { titleKey: 'home_feat_1_title', textKey: 'home_feat_1_text' },
  { titleKey: 'home_feat_2_title', textKey: 'home_feat_2_text' },
  { titleKey: 'home_feat_3_title', textKey: 'home_feat_3_text' },
  { titleKey: 'home_feat_4_title', textKey: 'home_feat_4_text' },
  { titleKey: 'home_feat_5_title', textKey: 'home_feat_5_text' },
  { titleKey: 'home_feat_6_title', textKey: 'home_feat_6_text' },
];

const TRUST: [IconName, string][] = [
  ['users', 'home_trust_anonymous'],
  ['lock', 'home_trust_encrypted'],
  ['scale', 'home_trust_humans'],
  ['book', 'home_trust_audit'],
];

const FLOW: [IconName, string][] = [
  ['megaphone', 'home_flow_1'],
  ['shieldCheck', 'home_flow_2'],
  ['clock', 'home_flow_3'],
  ['scale', 'home_flow_4'],
  ['circleCheck', 'home_flow_5'],
];

const STATS: [string, string][] = [
  ['4', 'home_stat_1'],
  ['2', 'home_stat_2'],
  ['0', 'home_stat_3'],
  ['100+', 'home_stat_4'],
];

const ROWS: { key: string; icon: IconName; visual: ReactNode }[] = [
  { key: 'mailbox', icon: 'message', visual: <MailboxMockup /> },
  { key: 'clock', icon: 'clock', visual: <ClocksMockup /> },
  { key: 'fair', icon: 'scale', visual: <FairnessMockup /> },
  { key: 'fix', icon: 'clipboardCheck', visual: <RemediationMockup /> },
  { key: 'board', icon: 'chart', visual: <BoardMockup /> },
  { key: 'journal', icon: 'lock', visual: <JournalMockup /> },
];

export default function HomePage() {
  const { t } = useI18n();

  return (
    <main className="shell reporter-home">
      {/* 1. Hero: message on the left, the product on the right. */}
      <header className="home-hero">
        <div className="home-hero-copy">
          <span className="home-eyebrow"><Icon name="shield" size={14} />{t('home_hero_eyebrow')}</span>
          <h1>{t('home_hero_title')} <span className="text-gradient">{t('home_hero_accent')}</span></h1>
          <p>{t('home_hero_lead')}</p>
          <div className="home-hero-actions">
            <Link href="/report" className="btn btn-primary btn-lg">{t('home_start_report')} <Icon name="arrowRight" size={18} /></Link>
            <Link href="/pricing" className="btn btn-secondary btn-lg">{t('home_cta_org')}</Link>
          </div>
          <ul className="home-trust" aria-label={t('home_trust_label')}>
            {TRUST.map(([icon, key]) => (
              <li key={key}><Icon name={icon} size={16} />{t(key)}</li>
            ))}
          </ul>
        </div>
        <div className="home-hero-visual"><HeroCaseMockup /></div>
      </header>

      {/* 2. Reporter routes: always reachable without scrolling far. */}
      <nav className="home-entry-grid" aria-label={t('home_portal_title')}>
        <Link href="/report" className="home-entry home-entry-primary">
          <span className="home-entry-icon"><Icon name="clipboard" size={22} /></span>
          <span><strong>{t('home_start_report')}</strong><span>{t('home_start_report_info')}</span></span>
          <span className="home-entry-arrow" aria-hidden>&#8594;</span>
        </Link>
        <Link href="/control-room/mailbox" className="home-entry">
          <span className="home-entry-icon"><Icon name="mail" size={22} /></span>
          <span><strong>{t('home_follow_report')}</strong><span>{t('home_follow_report_info')}</span></span>
          <span className="home-entry-arrow" aria-hidden>&#8594;</span>
        </Link>
      </nav>

      {/* 3. The governed path. */}
      <section className="home-section" id="how-it-works" aria-labelledby="flow-title">
        <h2 id="flow-title" className="home-section-title">{t('home_flow_title')}</h2>
        <ol className="home-flow">
          {FLOW.map(([icon, key], index) => (
            <li key={key}>
              <span className="home-flow-icon"><Icon name={icon} size={20} /></span>
              <span className="home-flow-step">{String(index + 1).padStart(2, '0')}</span>
              <h3>{t(`${key}_t`)}</h3>
              <p>{t(`${key}_d`)}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* 4. Numbers that are true by construction. */}
      <section className="home-stats" aria-label={t('home_stats_label')}>
        {STATS.map(([value, key]) => (
          <div key={key}><strong>{value}</strong><span>{t(key)}</span></div>
        ))}
      </section>

      {/* 5. Differentiators, each answered with a product view. */}
      <section className="home-rows">
        {ROWS.map(({ key, icon, visual }, index) => (
          <article key={key} className={`home-row${index % 2 ? ' home-row-flip' : ''}`}>
            <div className="home-row-copy">
              <span className="home-row-eyebrow"><Icon name={icon} size={15} />{t(`home_feat_${key}_eyebrow`)}</span>
              <h3>{t(`home_feat_${key}_title`)}</h3>
              <p>{t(`home_feat_${key}_body`)}</p>
            </div>
            <div className="home-row-visual">{visual}</div>
          </article>
        ))}
      </section>

      {/* 6. Compared with a basic hotline (generic; no named competitors). */}
      <section className="home-section" aria-labelledby="cmp-title">
        <h2 id="cmp-title" className="home-section-title">{t('home_cmp_title')}</h2>
        <div className="home-compare" role="table" aria-labelledby="cmp-title">
          <div className="home-compare-head" role="row">
            <span role="columnheader">{t('home_cmp_col_old')}</span>
            <span role="columnheader">{t('home_cmp_col_new')}</span>
          </div>
          {[1, 2, 3, 4, 5].map((n) => (
            <div className="home-compare-row" role="row" key={n}>
              <span role="cell"><Icon name="close" size={16} />{t(`home_cmp_${n}_old`)}</span>
              <span role="cell"><Icon name="check" size={16} />{t(`home_cmp_${n}_new`)}</span>
            </div>
          ))}
        </div>
      </section>

      {/* 7. For organisations, then the call to action. */}
      <section className="home-section" aria-labelledby="org-title">
        <h2 id="org-title" className="home-section-title">{t('home_org_title')}</h2>
        <ol className="home-step-grid home-step-grid-3">
          {[1, 2, 3].map((n) => (
            <li key={n} className="home-step">
              <span className="home-step-number" aria-hidden>{n}</span>
              <h3>{t(`home_org_${n}_t`)}</h3>
              <p>{t(`home_org_${n}_d`)}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="home-band">
        <div>
          <h2>{t('home_band_title')}</h2>
          <p>{t('home_band_body')}</p>
        </div>
        <div className="home-band-actions">
          <Link href="/pricing" className="btn btn-lg home-band-primary">{t('home_band_cta')}</Link>
          <Link href="/trust" className="btn btn-lg home-band-secondary">{t('home_band_trust')}</Link>
        </div>
      </section>

      {/* 8. Questions, then the reporter guides. */}
      <section className="home-section home-faq" aria-labelledby="faq-title">
        <h2 id="faq-title" className="home-section-title">{t('home_faq_title')}</h2>
        {[1, 2, 3, 4, 5, 6].map((n) => (
          <details key={n} className="portal-disclosure">
            <summary>{t(`home_faq_${n}_q`)}</summary>
            <p>{t(`home_faq_${n}_a`)}</p>
            {n === 2 && <p><Link href="/emergency">{t('home_faq_emergency_link')}</Link></p>}
          </details>
        ))}
      </section>

      <div className="home-resources">
        <section aria-labelledby="home-guide-title">
          <h2 id="home-guide-title">{t('home_portal_guide')}</h2>
          <details className="portal-disclosure">
            <summary>{t('home_ways_title')}</summary>
            <p>{t('home_ways_sub')}</p>
            <ul className="home-guide-list">
              {REPORT_MODES.map((mode) => (
                <li key={mode.value}>
                  <h3>{t(mode.key)}</h3>
                  <Badge tone="accent">{t(mode.badgeKey)}</Badge>
                  <p>{t(mode.descKey)}</p>
                </li>
              ))}
            </ul>
          </details>
          <details className="portal-disclosure">
            <summary>{t('home_bound_title')}</summary>
            <ul className="home-guide-list">
              {FEATURES.map(({ titleKey, textKey }) => (
                <li key={titleKey}><h3>{t(titleKey)}</h3><p>{t(textKey)}</p></li>
              ))}
            </ul>
          </details>
          <details className="portal-disclosure">
            <summary>{t('home_sec_insights')}</summary>
            <WorldInsights />
          </details>
        </section>
      </div>

      {/* 9. Close on the reporter. */}
      <section className="home-final">
        <h2>{t('home_final_title')}</h2>
        <p>{t('home_final_body')}</p>
        <div className="home-hero-actions">
          <Link href="/report" className="btn btn-primary btn-lg">{t('home_start_report')}</Link>
          <Link href="/control-room/mailbox" className="btn btn-secondary btn-lg">{t('home_follow_report')}</Link>
        </div>
      </section>
    </main>
  );
}
