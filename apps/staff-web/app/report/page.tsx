'use client';

import Link from 'next/link';

export default function StaffReportPage() {
  return (
    <main className="staff-page">
      <div className="page-heading">
        <div>
          <span className="eyebrow">Whistleblower intake</span>
          <h1>File a report</h1>
          <p>
            As a staff member you have the right to raise a concern through the
            same intake paths available to all reporters. Your staff identity is
            <strong> never</strong> linked to the report unless you choose an
            identified reporting mode.
          </p>
        </div>
      </div>

      <section className="panel">
        <h2>Reporting modes</h2>
        <p>
          The intake form is hosted in the independent reporter portal. Your
          staff session is <strong>not</strong> shared with that portal &mdash;
          it cannot access your Keycloak session, roles, or identity.
        </p>
        <ul style={{ marginTop: '0.75rem', paddingLeft: '1.25rem' }}>
          <li>
            <strong>Anonymous</strong> &mdash; No identifying information is
            collected or stored. The server never receives your name, email,
            IP address, or device fingerprint. Your narrative is encrypted
            client-side before transmission.
          </li>
          <li>
            <strong>Verified anonymous</strong> &mdash; Same privacy
            guarantees as anonymous, plus a one-way handle (a
            cryptographically random code and an Argon2id-hashed recovery
            secret shown to you exactly once) lets the investigation team
            contact you through a secure mailbox without linking your
            identity to the report.
          </li>
          <li>
            <strong>Confidential</strong> &mdash; Your identity is vaulted
            with client-side encryption and can only be disclosed through a
            dual-control process requiring two independent approvals from
            designated roles (privacy officer, legal counsel, or ombuds).
            Self-approval is blocked by policy.
          </li>
          <li>
            <strong>Identified</strong> &mdash; Your identity is part of the
            record. Use this when you are comfortable being known and want
            the most direct engagement with the investigation team.
          </li>
        </ul>
      </section>

      <section className="panel">
        <h2>Security and privacy guarantees</h2>
        <ul style={{ marginTop: '0.75rem', paddingLeft: '1.25rem' }}>
          <li>
            <strong>AES-256-GCM client-side encryption</strong> &mdash; Your
            narrative is encrypted in the browser with a fresh symmetric key
            before it ever leaves your device. The platform cannot read your
            narrative contents.
          </li>
          <li>
            <strong>No IP or device tracking</strong> &mdash; IP addresses
            and device fingerprints are never stored. This is enforced by
            design and attested in the cryptographic privacy receipt
            generated at submission.
          </li>
          <li>
            <strong>Cryptographic privacy receipt</strong> &mdash; At
            submission you receive a receipt documenting exactly what was
            collected, what was stored, and what was not. This receipt is
            tamper-evident and attached to your report record.
          </li>
          <li>
            <strong>Client-side PII detection</strong> &mdash; The intake
            form scans your narrative in the browser for email addresses and
            phone numbers and warns you before submission so you can redact
            them. This detection never leaves your device.
          </li>
          <li>
            <strong>Quick Exit</strong> &mdash; At any point you can press
            Quick Exit to immediately clear all locally stored data and
            leave the intake form. No trace remains in your browser.
          </li>
          <li>
            <strong>Anti-retaliation protections</strong> &mdash; The
            platform enforces retaliation concern reporting, conflict of
            interest challenges, protection plans with scheduled check-ins,
            and safe contact preferences. Retaliation against any person
            who files a report in good faith is a serious policy violation.
          </li>
        </ul>
      </section>

      <section className="panel" style={{ textAlign: 'center', padding: '2rem' }}>
        <Link href="/report" className="btn btn-primary" target="_blank" rel="noreferrer">
          Open the reporter intake
        </Link>
        <p className="muted" style={{ marginTop: '0.75rem' }}>
          Opens in a new tab. Your staff session remains active here.
        </p>
      </section>
    </main>
  );
}
