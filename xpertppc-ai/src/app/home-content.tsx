import Link from 'next/link';
import { ReportPreview } from '@/components/report-preview';

const MORE: [string, string, string][] = [
  ['/website-grader', 'Website grader', 'Audit a live site and get the issues with a fix for each.'],
  ['/roas-calculator', 'ROAS & ROI', 'Tell revenue per dollar apart from profit after every cost.'],
  ['/utm-builder', 'UTM builder', 'Add campaign tracking without losing the parameters a link already has.'],
  ['/email-roi', 'Email ROI', 'Turn list size and your rates into monthly and annual revenue.'],
  ['/title-grader', 'Title tag grader', 'Read a live title and check its length and keyword placement.'],
  ['/tools', 'All 24 tools', 'Graders, calculators, and checks. Each one says what it cannot know.'],
];

export default function HomePage() {
  return (
    <>
      <section className="hero">
        <div className="wrap hero-grid">
          <div>
            <p className="kicker">Free marketing tools</p>
            <h1>
              See where your <em>ad spend</em> actually goes
            </h1>
            <p className="lede">
              Upload a Google Ads export and get the numbers that are in the file. Nothing is graded
              that the file does not contain, and nothing is estimated to fill a gap.
            </p>
            <div className="btn-row">
              <Link className="btn btn-orange btn-lg" href="/grader">
                Grade a report
              </Link>
              <Link className="btn btn-outline-inverse btn-lg" href="/tools">
                Browse all tools
              </Link>
            </div>
            <p className="hero-footnote">
              No account connected · No sign-in · The file is processed in memory, not stored
            </p>
          </div>
          <ReportPreview />
        </div>
      </section>

      <section className="section">
        <div className="wrap split">
          <div>
            <p className="kicker">Google Ads grader</p>
            <h2>A report built from your own export</h2>
            <p>
              Download the campaign table from Google Ads and upload it. The grader works out the
              rates, compares them against published benchmarks where one genuinely exists, and
              flags the campaigns worth a look.
            </p>
            <ul className="checks">
              <li>Click-through rate</li>
              <li>Average cost per click</li>
              <li>Conversion rate</li>
              <li>Cost per conversion</li>
              <li>Return on ad spend</li>
              <li>Spend with no conversions</li>
            </ul>
            <Link className="btn btn-primary" href="/grader">
              Grade my report
            </Link>
          </div>

          <div className="home-panel">
            <p className="kicker">What a result looks like</p>
            <div className="home-stats">
              <div>
                <b>3.22%</b>
                <span>click-through rate</span>
              </div>
              <div>
                <b>$1.12</b>
                <span>average cost per click</span>
              </div>
              <div>
                <b>1.54x</b>
                <span>return on ad spend</span>
              </div>
            </div>
            <p>
              From the two-campaign sample export. Your numbers come from your file, and any metric
              your export left out is reported as missing rather than filled in.
            </p>
          </div>
        </div>
      </section>

      <section className="section home-alt">
        <div className="wrap split">
          <div className="home-panel">
            <p className="kicker">Suggestions, not estimates</p>
            <p className="home-quote">seo audit → 233 related searches</p>
            <p>
              Every row is a query people type, labelled with its source. Search volume and cost per
              click are not shown, because this source does not provide them.
            </p>
          </div>

          <div>
            <p className="kicker">Keyword tool</p>
            <h2>Find the searches people actually make</h2>
            <p>
              Start with one term. The tool expands it into the related searches and the questions,
              then lets you download the list.
            </p>
            <ul className="checks">
              <li>Related searches</li>
              <li>Question searches</li>
              <li>Source on every row</li>
              <li>CSV download</li>
            </ul>
            <Link className="btn btn-primary" href="/keywords">
              Find keywords
            </Link>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <div className="section-head">
            <div>
              <p className="kicker">The rest of the kit</p>
              <h2>More tools</h2>
            </div>
            <Link className="btn btn-outline" href="/tools">
              See all 24
            </Link>
          </div>

          <div className="tool-grid">
            {MORE.map(([href, title, desc]) => (
              <Link className="tool-card" href={href} key={href}>
                <h3>{title}</h3>
                <p>{desc}</p>
                <span className="go">Open →</span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section className="closing-cta">
        <div className="wrap closing-cta-inner">
          <div>
            <h2>Start with the report you already have</h2>
            <p>
              Export your campaigns, upload the CSV, and read what the file says. It takes about a
              minute, and you keep the report for 30 days.
            </p>
          </div>
          <Link className="btn btn-orange btn-lg" href="/grader">
            Grade a report
          </Link>
        </div>
      </section>
    </>
  );
}
