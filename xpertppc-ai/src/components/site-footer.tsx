import Link from 'next/link';

const COLUMNS: { title: string; links: [string, string][] }[] = [
  {
    title: 'Analyze',
    links: [
      ['/grader', 'Google Ads grader'],
      ['/facebook-advertising', 'Meta Ads grader'],
      ['/website-grader', 'Website SEO checker'],
      ['/title-grader', 'Title tag grader'],
      ['/content-effort', 'Content effort'],
    ],
  },
  {
    title: 'Research',
    links: [
      ['/keywords', 'Keyword tool'],
      ['/fanout', 'Topic coverage'],
      ['/ad-generator', 'Ad copy generator'],
      ['/swot', 'SWOT and TOWS'],
    ],
  },
  {
    title: 'Calculate',
    links: [
      ['/roas-calculator', 'ROAS & ROI'],
      ['/ads-viability', 'Ads viability'],
      ['/email-roi', 'Email ROI'],
      ['/referral-roi', 'Referral ROI'],
    ],
  },
  {
    title: 'Build',
    links: [
      ['/utm-builder', 'UTM link builder'],
      ['/schema-generator', 'Business schema'],
      ['/email-dns', 'Email DNS check'],
      ['/tools', 'All 24 tools'],
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="wrap foot-grid">
        <div>
          <Link className="brand" href="/">
            <img src="/logo.png" alt="" width={36} height={36} />
            <strong>XpertPPC Tools</strong>
          </Link>
          <p className="footer-blurb">
            Every tool here works from what you give it. None of them estimates a figure it was
            not given, and each one says what it cannot know.
          </p>
        </div>

        {COLUMNS.map((column) => (
          <div key={column.title}>
            <h3>{column.title}</h3>
            <ul>
              {column.links.map(([href, label]) => (
                <li key={href}>
                  <Link href={href}>{label}</Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div className="wrap legal">
        <span>© {new Date().getFullYear()} XpertPPC. All rights reserved.</span>
        <span>Reports are kept for 30 days, then deleted.</span>
      </div>
    </footer>
  );
}
