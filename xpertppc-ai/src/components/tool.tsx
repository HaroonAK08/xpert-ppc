import type { ReactNode } from 'react';

/**
 * The shell every calculator and page tool renders into — 17 of the 27 routes.
 *
 * `children` stays one flat list (fields, actions, then an `<Out>`) so no page
 * had to change shape. The two-column console layout is done in CSS: `<Out>`
 * is pinned to the right column and the fields auto-place down the left. See
 * `.tool-form:has(> .calc-results)` in app.css.
 */
export function Tool({
  title,
  lede,
  children,
  onSubmit,
}: {
  title: string;
  lede: string;
  children: ReactNode;
  /**
   * Supply this on a tool whose result is produced by an action rather than
   * recomputed as you type, and mark its button `type="submit"`. Without it
   * the form swallows Enter, which is what left the keyboard dead on every
   * tool in the previous build.
   */
  onSubmit?: () => void;
}) {
  return (
    <>
      <section className="pg-hero">
        <div className="pg-shell">
          <h1>{title}</h1>
          <p className="pg-lede">{lede}</p>
        </div>
      </section>

      <section className="pg-shell tool-body">
        <form
          className="tool-form"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit?.();
          }}
        >
          {children}
        </form>
      </section>
    </>
  );
}

/** The results column. */
export function Out({ children, label = 'Results' }: { children: ReactNode; label?: string }) {
  return (
    <div className="calc-results" aria-live="polite">
      <p className="results-label">{label}</p>
      {children}
    </div>
  );
}

/**
 * One figure, or one short answer.
 *
 * `Stat` is used for both a number and a sentence — a platform recommendation
 * and a cost per click come through the same component. A sentence set in the
 * 26px display face reads as a headline, so the value picks its own treatment.
 */
export function Stat({ label, value }: { label: string; value: string }) {
  const isProse = value.length > 22 && /\s/.test(value.trim());

  return (
    <div className="calc-card">
      <p className="calc-label">{label}</p>
      <p className={`calc-value${isProse ? ' is-text' : ''}`}>{value}</p>
    </div>
  );
}
