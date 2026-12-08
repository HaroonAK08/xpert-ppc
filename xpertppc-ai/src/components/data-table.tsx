import type { ReactNode } from 'react';

export type Column<T> = {
  key: string;
  header: string;
  /** Right-aligned and tabular. */
  numeric?: boolean;
  /** Extra class on the cell, e.g. `source-cell` for a prose column. */
  cellClassName?: string;
  render: (row: T) => ReactNode;
};

/**
 * One table treatment for the whole app.
 *
 * Every table in the previous build put its `<th>` in the first `<tr>` of
 * `<tbody>`, so no header could be sticky and the association was weaker than
 * it should be. And `overflow-x: auto` was the only responsive mechanism, so
 * the six-column benchmark table was a very wide sideways scroll on a phone.
 * Below 720px each row becomes a card, labelled from `data-label`.
 */
export function DataTable<T>({
  columns,
  rows,
  getKey,
  caption,
  cardsOnMobile = true,
}: {
  columns: Column<T>[];
  rows: T[];
  getKey: (row: T, index: number) => string;
  caption?: string;
  cardsOnMobile?: boolean;
}) {
  return (
    <div className={`table-wrap${cardsOnMobile ? ' table-cards' : ''}`}>
      <table>
        {caption && <caption className="visually-hidden">{caption}</caption>}
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} scope="col" className={column.numeric ? 'is-numeric' : undefined}>
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={getKey(row, index)}>
              {columns.map((column) => (
                <td
                  key={column.key}
                  data-label={column.header}
                  className={[column.numeric ? 'is-numeric' : '', column.cellClassName ?? '']
                    .filter(Boolean)
                    .join(' ') || undefined}
                >
                  {column.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
