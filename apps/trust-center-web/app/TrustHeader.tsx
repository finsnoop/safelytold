'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { Icon, Logo } from '@safelytold/ui/components';

const LINKS = [
  { href: '/', label: 'Home' },
  { href: '/governance', label: 'Governance' },
  { href: '/integrity', label: 'Integrity' },
  { href: '/privacy', label: 'Privacy' },
  { href: '/ai', label: 'AI' },
  { href: '/reports', label: 'Reports' },
  { href: '/cases', label: 'Published cases' },
];

export function TrustHeader() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="bar-banner">
        <Icon name="alert" size={15} />
        <span>This application is not an emergency service.</span>
      </div>
      <header className="site-header">
        <div className="site-header-inner">
          {/* Plain anchors so the links escape the /trust basePath and return
              to the main site root served by nginx. */}
          <a href="/" aria-label="Home to main site"><Logo label="Trust Centre" /></a>
          <button
            type="button"
            className="nav-toggle"
            aria-expanded={open}
            aria-controls="trust-primary-nav"
            aria-label={open ? 'Close menu' : 'Open menu'}
            onClick={() => setOpen(!open)}
          >
            <span aria-hidden>{open ? '×' : '☰'}</span>
          </button>
          <nav id="trust-primary-nav" className={`nav-links${open ? ' nav-open' : ''}`} aria-label="Primary">
            {LINKS.map((link) => (
              link.href === '/' ? (
                <a key={link.href} href="/" className="nav-link">Home</a>
              ) : (
                <Link
                  key={link.href}
                  href={link.href}
                  className={`nav-link${pathname === link.href ? ' nav-link-active' : ''}`}
                  aria-current={pathname === link.href ? 'page' : undefined}
                  onClick={() => setOpen(false)}
                >
                  {link.label}
                </Link>
              )
            ))}

          </nav>
        </div>
      </header>
    </>
  );
}
