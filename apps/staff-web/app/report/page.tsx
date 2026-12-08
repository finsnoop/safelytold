'use client';

import { Alert, Icon, PageHeader, Panel, type IconName } from '@safelytold/ui/components';

/* Every statement here must stay literally true of the implementation: staff
 * who blow the whistle rely on it. Narratives are readable by authorised case
 * handlers (they have to be, to investigate); what is protected is the link
 * between the report and the person. */

const MODES: { icon: IconName; title: string; text: string }[] = [
  { icon: 'eyeOff', title: 'Anonymous', text: 'No name, email or contact details are asked for. You receive a random case code and a separate secret to follow up.' },
  { icon: 'fingerprint', title: 'Verified anonymous', text: 'Anonymous to the investigation team, with a pseudonymous handle so they can reach you through the secure mailbox. The recovery secret is stored only as an Argon2id hash and shown to you once.' },
  { icon: 'folderLock', title: 'Confidential', text: 'Your identity is kept in a separate identity vault. Disclosing it requires two independent approvals from designated roles; nobody can approve their own request.' },
  { icon: 'userCheck', title: 'Identified', text: 'Your identity is part of the record. Choose this when you are comfortable being known and want direct engagement.' },
];

const GUARANTEES: { icon: IconName; title: string; text: string }[] = [
  { icon: 'shieldCheck', title: 'Separate from your staff account', text: 'The reporter portal does not share your staff sign-in, roles or session. Nothing you do there is attributed to your staff identity.' },
  { icon: 'eyeOff', title: 'No IP or device tracking', text: 'Reporter services do not log client IP addresses or device fingerprints.' },
  { icon: 'scroll', title: 'Privacy receipt', text: 'At submission you receive a receipt describing what was collected and stored, and what was not.' },
  { icon: 'search', title: 'Identifying-details check', text: 'Before you submit, the form flags email addresses and phone numbers in your text so you can remove anything that would identify you.' },
  { icon: 'lock', title: 'Quick exit and a sealed journal', text: 'Quick exit leaves the page immediately and locks your private journal, which is sealed under a passphrase only you know.' },
  { icon: 'heart', title: 'Protection from retaliation', text: 'You can raise retaliation concerns and request protection measures with scheduled check-ins. Retaliation against good-faith reporters is a policy violation.' },
];

export default function StaffReportPage() {
  return (
    <main className="shell">
      <PageHeader
        eyebrow="Whistleblower intake"
        title="File a report"
        subtitle="As a staff member you can raise a concern through the same independent channel as everyone else. Your staff identity is never linked to the report unless you choose identified reporting."
        actions={(
          // A plain anchor: next/link would prefix the /staff base path and loop back here.
          <a href="/report" className="btn btn-primary btn-md" target="_blank" rel="noreferrer">
            Open the reporter intake <Icon name="arrowRight" size={16} />
          </a>
        )}
      />

      <Alert tone="info" title="Opens the independent reporter portal">
        The form opens in a new tab outside the staff portal. Your staff session here stays active and is not shared with it.
        Case handlers can read what you write, so leave out details that identify you if you want to stay anonymous.
      </Alert>

      <section className="staff-report-section" aria-labelledby="modes-title">
        <h2 id="modes-title">Choose how much identity to share</h2>
        <div className="grid staff-report-grid">
          {MODES.map((mode) => (
            <Panel key={mode.title}>
              <span className="staff-report-icon"><Icon name={mode.icon} size={20} /></span>
              <h3>{mode.title}</h3>
              <p className="muted">{mode.text}</p>
            </Panel>
          ))}
        </div>
      </section>

      <section className="staff-report-section" aria-labelledby="guarantees-title">
        <h2 id="guarantees-title">How you are protected</h2>
        <div className="grid grid-3 staff-report-grid">
          {GUARANTEES.map((item) => (
            <Panel key={item.title}>
              <span className="staff-report-icon"><Icon name={item.icon} size={20} /></span>
              <h3>{item.title}</h3>
              <p className="muted">{item.text}</p>
            </Panel>
          ))}
        </div>
      </section>
    </main>
  );
}
