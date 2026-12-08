'use client';

import { useState } from 'react';
import Link from 'next/link';

const NAV: [string, string][] = [
  ['/tools', 'Free tools'],
  ['/grader', 'Google Ads grader'],
  ['/keywords', 'Keyword tool'],
  ['/roas-calculator', 'ROAS calculator'],
];

export function SiteHeader({ active }: { active?: string }) {
  const [open, setOpen] = useState(false);

  return (
    <header className="site-header">
      <div className="wrap nav">
        <Link className="brand" href="/">
          <img src="/logo.png" alt="" width={32} height={32} />
          <strong>XpertPPC Tools</strong>
        </Link>

        <nav className={`nav-links${open ? ' open' : ''}`} id="site-nav" aria-label="Main">
          {NAV.map(([href, label]) => (
            <Link key={href} href={href} aria-current={active === href ? 'page' : undefined}>
              {label}
            </Link>
          ))}
        </nav>

        <div className="nav-actions">
          <Link className="btn btn-orange" href="/grader">
            Grade a report
          </Link>
          {/*
            The trigger used to be a bare glyph on a class no stylesheet
            defined, so it had no tap target and never told assistive tech
            whether the menu was open.
          */}
          <button
            type="button"
            className="icon-btn menu-btn"
            aria-label={open ? 'Close menu' : 'Open menu'}
            aria-expanded={open}
            aria-controls="site-nav"
            onClick={() => setOpen((value) => !value)}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
            </svg>
          </button>
        </div>
      </div>
    </header>
  );
}
