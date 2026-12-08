'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { pageData } from '@/data/page-data';
import { ReportPreview } from '@/components/report-preview';

const ICONS: Record<string, string> = {
  '/grader': 'chart', '/keywords': 'search', '/facebook-advertising': 'megaphone', '/website-grader': 'globe',
  '/content-effort': 'file', '/title-grader': 'tag', '/fanout': 'layers', '/roas-calculator': 'calc',
  '/ads-viability': 'target', '/email-roi': 'mail', '/referral-roi': 'users', '/promotion-roi': 'scale',
  '/frequency-cap': 'repeat', '/citation-coverage': 'pin', '/ad-generator': 'pen', '/cta-generator': 'cursor',
  '/subject-line': 'mail', '/swot': 'grid', '/platform-picker': 'share', '/posting-cadence': 'calendar',
  '/follower-growth': 'trend', '/utm-builder': 'link', '/schema-generator': 'code', '/email-dns': 'shield',
};

function ToolIcon({ name }: { name: string }) {
  const p = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  const paths: Record<string, React.ReactNode> = {
    chart: <><path d="M4 19V5M4 19h16" {...p} /><path d="M8 15l3-4 3 2 4-6" {...p} /></>,
    search: <><circle cx="11" cy="11" r="6" {...p} /><path d="M16 16l4 4" {...p} /></>,
    megaphone: <><path d="M4 10v4l12 3V7z" {...p} /><path d="M7 14v3a2 2 0 0 0 2 2h1" {...p} /></>,
    globe: <><circle cx="12" cy="12" r="8" {...p} /><path d="M4 12h16M12 4c2 2.5 2 13 0 16M12 4c-2 2.5-2 13 0 16" {...p} /></>,
    file: <><path d="M7 3h7l5 5v13H7z" {...p} /><path d="M14 3v5h5M9 13h6M9 17h6" {...p} /></>,
    tag: <><path d="M20 13l-7 7-9-9V4h7z" {...p} /><circle cx="9" cy="9" r="1" fill="currentColor" /></>,
    layers: <><path d="M12 3l9 5-9 5L3 8zM3 13l9 5 9-5" {...p} /></>,
    calc: <><rect x="5" y="3" width="14" height="18" rx="2" {...p} /><path d="M8 7h8M8 12h2M12 12h2M8 16h2M12 16h2" {...p} /></>,
    target: <><circle cx="12" cy="12" r="8" {...p} /><circle cx="12" cy="12" r="4" {...p} /><circle cx="12" cy="12" r="1" fill="currentColor" /></>,
    mail: <><rect x="3" y="5" width="18" height="14" rx="2" {...p} /><path d="M3 7l9 6 9-6" {...p} /></>,
    users: <><circle cx="9" cy="9" r="3" {...p} /><path d="M3 19c1-3 3-4 6-4s5 1 6 4" {...p} /></>,
    scale: <><path d="M12 4v16M8 20h8M7 13l5-6 5 8" {...p} /></>,
    repeat: <><path d="M17 3l3 3-3 3M4 7h13M7 21l-3-3 3-3M20 17H7" {...p} /></>,
    pin: <><path d="M12 21s6-5 6-10a6 6 0 1 0-12 0c0 5 6 10 6 10z" {...p} /><circle cx="12" cy="11" r="2" {...p} /></>,
    pen: <><path d="M4 20l4-1L19 8l-3-3L5 16z" {...p} /></>,
    cursor: <><path d="M5 3l6 16 2-6 6-2z" {...p} /></>,
    grid: <><rect x="4" y="4" width="7" height="7" {...p} /><rect x="13" y="4" width="7" height="7" {...p} /><rect x="4" y="13" width="7" height="7" {...p} /><rect x="13" y="13" width="7" height="7" {...p} /></>,
    share: <><circle cx="6" cy="12" r="2" {...p} /><circle cx="17" cy="6" r="2" {...p} /><circle cx="17" cy="18" r="2" {...p} /><path d="M8 11l7-4M8 13l7 4" {...p} /></>,
    calendar: <><rect x="4" y="5" width="16" height="15" rx="2" {...p} /><path d="M8 3v4M16 3v4M4 10h16" {...p} /></>,
    trend: <><path d="M4 17l5-5 3 3 7-8" {...p} /><path d="M14 7h5v5" {...p} /></>,
    link: <><path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1" {...p} /><path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1" {...p} /></>,
    code: <><path d="M9 8L5 12l4 4M15 8l4 4-4 4" {...p} /></>,
    shield: <><path d="M12 3l7 3v6c0 4-3 6-7 8-4-2-7-4-7-8V6z" {...p} /></>,
  };
  return <svg className="tool-icon" viewBox="0 0 24 24" aria-hidden="true">{paths[name] ?? paths.file}</svg>;
}

export default function ToolsPage() {
  const groups = Object.entries(pageData.tools);
  const [active, setActive] = useState(groups[0][0]);
  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});

  /*
   * The chips used to set `active` on click and never update again, so the
   * highlighted filter stopped describing what was on screen the moment you
   * scrolled. They are a table of contents, so the active one follows the
   * section you are actually reading.
   */
  useEffect(() => {
    const sections = Object.entries(sectionRefs.current).filter(
      (entry): entry is [string, HTMLElement] => entry[1] !== null,
    );
    if (sections.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (!visible) return;
        const match = sections.find(([, element]) => element === visible.target);
        if (match) setActive(match[0]);
      },
      { rootMargin: '-120px 0px -65% 0px', threshold: 0 },
    );

    for (const [, element] of sections) observer.observe(element);
    return () => observer.disconnect();
  }, []);

  function selectGroup(name: string) {
    setActive(name);
    sectionRefs.current[name]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const total = groups.reduce((count, [, group]) => count + group.items.length, 0);

  return (
    <>
      <section className="pg-hero">
        <div className="pg-shell">
          <p className="kicker">Tool directory</p>
          <h1>Free marketing tools</h1>
          <p className="pg-lede">
            {total} tools. Each one works from what you give it, and none of them invents a number
            it was not given.
          </p>
        </div>
      </section>

      <section className="pg-shell">
        <div className="grader-banner">
          <div>
            <p className="kicker">Start here</p>
            <h2>Google Ads grader</h2>
            <p>
              Upload a campaign export and see the spend, clicks, and conversions the file
              contains. No score is invented for a column the file does not have.
            </p>
            <Link className="btn btn-orange" href="/grader">
              Grade a report →
            </Link>
          </div>
          <ReportPreview />
        </div>

        <nav className="tool-chips" aria-label="Tool categories">
          {groups.map(([name, group]) => (
            <button
              key={name}
              type="button"
              className={`chip${active === name ? ' active' : ''}`}
              aria-current={active === name ? 'true' : undefined}
              onClick={() => selectGroup(name)}
            >
              {name}
              <span className="chip-count">{group.items.length}</span>
            </button>
          ))}
        </nav>

        <div>
          {groups.map(([name, group]) => (
            <section
              className="tool-section"
              key={name}
              ref={(el) => {
                sectionRefs.current[name] = el;
              }}
            >
              <h2>{name}</h2>
              <p className="tool-intro">{group.intro}</p>
              <div className="tool-grid">
                {group.items.map((t) => (
                  <Link className="tool-card" href={t.href} key={t.name}>
                    <ToolIcon name={ICONS[t.href] ?? 'file'} />
                    <h3>{t.name}</h3>
                    <p>{t.desc}</p>
                    <span className="go">Open →</span>
                  </Link>
                ))}
              </div>
            </section>
          ))}
        </div>
      </section>
    </>
  );
}
