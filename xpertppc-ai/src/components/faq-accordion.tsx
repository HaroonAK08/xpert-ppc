export function FaqAccordion({ items, defaultOpen }: { items: readonly (readonly [string, readonly string[]])[]; defaultOpen?: boolean }) {
  return (
    <>
      {items.map(([q, paras], i) => (
        <details key={i} open={defaultOpen || undefined}>
          <summary>{q}</summary>
          {paras.map((p, j) => (
            <p key={j}>{p}</p>
          ))}
        </details>
      ))}
    </>
  );
}
