'use client';

import { usePathname } from 'next/navigation';
import { SiteHeader } from './site-header';
import { SiteFooter } from './site-footer';

export function SiteShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      {/* The pathname is the key: a route change closes the mobile menu and
          resets any open disclosure in the header without a separate effect. */}
      <SiteHeader key={pathname} active={pathname} />
      <main id="main">{children}</main>
      <SiteFooter />
    </>
  );
}
