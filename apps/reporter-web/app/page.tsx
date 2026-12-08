'use client';

import Link from 'next/link';
import { Badge, Icon } from '@safelytold/ui/components';
import { WorldInsights } from './WorldInsights';
import { REPORT_MODES } from '../lib/reporter';
import { useI18n } from '@safelytold/ui/context';

const FEATURES = [
  { titleKey: 'home_feat_1_title', textKey: 'home_feat_1_text' },
  { titleKey: 'home_feat_2_title', textKey: 'home_feat_2_text' },
  { titleKey: 'home_feat_3_title', textKey: 'home_feat_3_text' },
  { titleKey: 'home_feat_4_title', textKey: 'home_feat_4_text' },
  { titleKey: 'home_feat_5_title', textKey: 'home_feat_5_text' },
  { titleKey: 'home_feat_6_title', textKey: 'home_feat_6_text' },
];

const STEPS = [
  ['home_step_1_title', 'home_step_1_text'],
  ['home_step_2_title', 'home_step_2_text'],
  ['home_step_3_title', 'home_step_3_text'],
  ['home_step_4_title', 'home_step_4_text'],
];

export default function HomePage() {
  const { t } = useI18n();

  return (
    <main className="shell reporter-home">
      <header className="home-intro">
        <h1>{t('home_portal_title')}</h1>
        <p>{t('home_portal_intro')}</p>
      </header>

      <nav className="home-entry-grid" aria-label={t('home_portal_title')}>
        <Link href="/report" className="home-entry home-entry-primary">
          <Icon name="clipboard" size={26} />
          <span><strong>{t('home_start_report')}</strong><span>{t('home_start_report_info')}</span></span>
          <span className="home-entry-arrow" aria-hidden>&#8594;</span>
        </Link>
        <Link href="/control-room/mailbox" className="home-entry">
          <Icon name="mail" size={26} />
          <span><strong>{t('home_follow_report')}</strong><span>{t('home_follow_report_info')}</span></span>
          <span className="home-entry-arrow" aria-hidden>&#8594;</span>
        </Link>
      </nav>

      <div className="home-resources">
        <section aria-labelledby="home-next-title">
          <h2 id="home-next-title">{t('home_process_title')}</h2>
          <ol className="home-process">
            {STEPS.map(([titleKey, textKey]) => (
              <li key={titleKey}>
                <h3>{t(titleKey)}</h3>
                <p>{t(textKey)}</p>
              </li>
            ))}
          </ol>
        </section>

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
        </section>
      </div>
      <details className="portal-disclosure">
        <summary>{t('home_sec_insights')}</summary>
        <WorldInsights />
      </details>
    </main>
  );
}
