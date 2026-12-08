/**
 * A built preview of a grader report, replacing the scraped laptop photo.
 *
 * The figures are the ones the page already quotes from the two-campaign
 * sample export in `samples/`, and the panel says so. Nothing here is
 * presented as a result from a real account.
 */
export function ReportPreview() {
  const bars = [
    { label: 'Brand', value: 72 },
    { label: 'Generic', value: 46 },
    { label: 'Competitor', value: 28 },
    { label: 'Remarketing', value: 61 },
    { label: 'Shopping', value: 38 },
  ];

  return (
    <figure className="report-preview" aria-labelledby="report-preview-caption">
      <div className="report-preview-chrome" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>

      <div className="report-preview-body">
        <div className="report-preview-head">
          <div>
            <p className="report-preview-eyebrow">Google Ads grader</p>
            <p className="report-preview-title">Campaign report</p>
          </div>
          <span className="badge badge-success badge-dot">Analyzed</span>
        </div>

        <div className="report-preview-metrics">
          <div>
            <span>Click-through rate</span>
            <b>3.22%</b>
          </div>
          <div>
            <span>Avg. cost per click</span>
            <b>$1.12</b>
          </div>
          <div>
            <span>Return on ad spend</span>
            <b>1.54x</b>
          </div>
        </div>

        <div className="report-preview-chart" aria-hidden="true">
          {bars.map((bar) => (
            <div key={bar.label} className="report-preview-bar">
              <i style={{ height: `${bar.value}%` }} />
              <span>{bar.label}</span>
            </div>
          ))}
        </div>

        <div className="report-preview-row">
          <span className="badge badge-warning badge-dot">2 worth a look</span>
          <span className="badge badge-neutral">5 campaigns</span>
        </div>
      </div>

      <figcaption id="report-preview-caption" className="report-preview-caption">
        Illustration using the two-campaign sample export. Your report is built from your file.
      </figcaption>
    </figure>
  );
}
