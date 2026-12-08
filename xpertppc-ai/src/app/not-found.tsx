import Link from 'next/link';

export default function NotFound() {
  return (
    <section className="pg-shell status-page">
      <p className="kicker">404</p>
      <h1>That page does not exist</h1>
      <p className="pg-lede">
        The link may be out of date, or the tool may have moved. Everything that is live is listed
        in the directory.
      </p>
      <div className="btn-row">
        <Link className="btn btn-orange" href="/tools">
          Browse all tools
        </Link>
        <Link className="btn btn-outline" href="/">
          Go to the homepage
        </Link>
      </div>
    </section>
  );
}
