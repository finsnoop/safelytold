'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Icon, Logo, type IconName } from '@safelytold/ui/components';
import { useGatewayHealth } from '@safelytold/ui/hooks';
import { useSession } from '@safelytold/ui/context';
import { logoutUrl } from '../lib/auth';
import { staffRoleLabel } from '../lib/staff';
import { StaffLanguage } from './StaffLanguage';
import { DEMO_TENANT_ID, DEV_AUTH } from '@safelytold/ui/api';

const NAV: { href: string; label: string; icon: IconName; roles?: string[]; demoOnly?: boolean }[] = [
  { href: '/dashboard', label: 'Dashboard', icon: 'grid' },
  { href: '/demo', label: 'Demo tour', icon: 'play', demoOnly: true },
  { href: '/cases', label: 'Cases', icon: 'clipboard', roles: ['triage_officer', 'case_manager', 'investigator', 'reviewer', 'decision_maker', 'tenant_admin', 'tenant_owner', 'platform_super_admin'] },
  { href: '/mailbox', label: 'Mailbox', icon: 'mail', roles: ['case_manager', 'investigator', 'reviewer', 'decision_maker', 'support_coordinator', 'tenant_admin', 'tenant_owner', 'platform_super_admin'] },
  { href: '/evidence', label: 'Evidence', icon: 'search', roles: ['case_manager', 'investigator', 'reviewer', 'evidence_manager', 'tenant_admin', 'tenant_owner', 'platform_super_admin'] },
  { href: '/protection', label: 'Protection', icon: 'shield', roles: ['case_manager', 'protection_officer', 'tenant_admin', 'tenant_owner', 'platform_super_admin'] },
  { href: '/support', label: 'Support circle', icon: 'help', roles: ['case_manager', 'support_coordinator', 'tenant_admin', 'tenant_owner', 'platform_super_admin'] },
  { href: '/analytics', label: 'Analytics', icon: 'chart', roles: ['tenant_admin', 'tenant_owner', 'auditor', 'platform_super_admin'] },
  { href: '/analytics/board', label: 'Board releases', icon: 'lock', roles: ['tenant_admin', 'tenant_owner', 'ethics_admin', 'privacy_officer', 'auditor', 'platform_super_admin'] },
  { href: '/operations', label: 'Operations', icon: 'activity', roles: ['tenant_admin', 'tenant_owner', 'platform_super_admin'] },
  { href: '/admin', label: 'Admin', icon: 'settings', roles: ['tenant_admin', 'tenant_owner', 'platform_super_admin'] },
  { href: '/architecture', label: 'Platform architecture', icon: 'command', roles: ['platform_super_admin'] },
  { href: '/admin/assurance', label: 'Assurance register', icon: 'checks', roles: ['platform_super_admin'] },
  { href: '/identity', label: 'Identity & access', icon: 'key', roles: ['tenant_admin', 'platform_super_admin'] },
  { href: '/security', label: 'Security monitoring', icon: 'eye', roles: ['security_analyst', 'platform_super_admin'] },
  { href: '/privacy', label: 'Privacy room', icon: 'lock', roles: ['privacy_officer', 'tenant_admin', 'tenant_owner', 'platform_super_admin'] },
  { href: '/ai', label: 'AI copilot', icon: 'bot', roles: ['case_manager', 'investigator', 'reviewer', 'decision_maker', 'tenant_admin', 'tenant_owner', 'platform_super_admin'] },
  { href: '/ledger', label: 'Integrity ledger', icon: 'book', roles: ['auditor', 'tenant_admin', 'tenant_owner', 'platform_super_admin'] },
  { href: '/audit', label: 'Audit log', icon: 'list', roles: ['auditor', 'tenant_admin', 'tenant_owner', 'platform_super_admin'] },
];

export function StaffShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { session } = useSession();
  const { health } = useGatewayHealth();
  const [navOpen, setNavOpen] = useState(false);
  useEffect(() => setNavOpen(false), [pathname]);
  // Most specific match wins, so /analytics/board highlights only "Board releases".
  const activeHref = NAV.map((item) => item.href)
    .filter((href) => pathname === href || pathname.startsWith(`${href}/`))
    .sort((a, b) => b.length - a.length)[0];
  const openCount = health
    ? Object.values(health).filter((h) => h.status === 'ok' || h.status === 'healthy').length
    : 0;
  const total = health ? Object.keys(health).length : 0;

  const signOut = () => {
    window.location.assign(logoutUrl(session.idToken));
  };

  return (
    <div className="staff-layout">
      {navOpen && (
        <button type="button" className="staff-nav-backdrop" aria-label="Close menu" onClick={() => setNavOpen(false)} />
      )}
      <aside className={`staff-side${navOpen ? ' staff-side-open' : ''}`}>
        <Link href="/dashboard" aria-label="Staff portal home">
          <Logo label="Integrity workspace" />
        </Link>
        <nav id="staff-nav" className="staff-nav" aria-label="Staff">
          {NAV.filter((item) => (!item.demoOnly || session.tenantId === DEMO_TENANT_ID) && (!item.roles || item.roles.some((role) => session.roles.includes(role)))).map((item) => {
            const active = item.href === activeHref;
            return (
              <Link key={item.href} href={item.href} className={`staff-nav-link${active ? ' staff-nav-active' : ''}`}>
                <span className="staff-nav-icon" aria-hidden><Icon name={item.icon} size={18} /></span>
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="staff-side-foot">
          <div className="staff-session">
            <strong>{session.displayName ?? session.roles[0]}</strong>
            <span>{staffRoleLabel(session.roles[0])} · {session.purpose}</span>
          </div>
          <div className="staff-health">
            <span className={`health-dot ${health ? 'health-ok' : 'health-down'}`} aria-hidden />
            {health ? `${openCount}/${total} services` : 'Gateway unreachable'}
          </div>
        </div>
      </aside>
      <div className="staff-main">
        {session.tenantId === DEMO_TENANT_ID && (
          <div className="bar-banner" role="status" data-no-translate>
            <strong>SYNTHETIC DEMONSTRATION</strong>
            <span>Production workflows with fictional data. External integrations route to controlled sandbox providers.</span>
          </div>
        )}
        <header className="staff-top">
          <div className="staff-top-title">
            <button
              type="button"
              className="staff-menu-toggle"
              aria-expanded={navOpen}
              aria-controls="staff-nav"
              aria-label={navOpen ? 'Close menu' : 'Open menu'}
              onClick={() => setNavOpen((v) => !v)}
            >
              <Icon name="menu" size={20} />
            </button>
            <Link href="/dashboard" className="staff-home-link">Staff portal</Link>
            <span className="staff-role-tag">{staffRoleLabel(session.roles[0])}</span>
          </div>
          <div className="row" style={{ gap: 10 }}>
            <StaffLanguage />
            <Link href="/report" className="btn btn-primary btn-sm" target="_blank" rel="noreferrer">HELP ME</Link>
            {DEV_AUTH ? <Link href="/" className="btn btn-ghost btn-sm">Switch role</Link> : <button type="button" className="btn btn-ghost btn-sm auth-action" onClick={signOut}>Switch account</button>}
            <button type="button" className="btn btn-ghost btn-sm auth-action" onClick={signOut}>Sign out</button>
          </div>
        </header>
        {children}
      </div>
    </div>
  );
}
