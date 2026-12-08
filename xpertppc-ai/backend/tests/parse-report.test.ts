import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MAX_ROWS,
  ReportError,
  detectColumns,
  detectDateRange,
  detectNumberFormat,
  isoDate,
  parseNumericCell,
  parseReport,
  type ParseIssueCode,
} from '../src/engines/parse-report';

function csv(...lines: string[]): string {
  return lines.join('\n') + '\n';
}

function codes(report: { issues: { code: ParseIssueCode }[] }): ParseIssueCode[] {
  return report.issues.map((issue) => issue.code);
}

/**
 * The shape of an unmodified Google Ads download: a title line, a date-range
 * line, the header, the campaigns, and `Total: account` at the bottom.
 */
const GOOGLE_EXPORT = csv(
  'Campaign report',
  'Jan 1, 2026-Jan 31, 2026',
  'Campaign,Impressions,Clicks,Cost,Conversions,Conversion value',
  'Brand,10000,500,250,25,1000',
  'Generic,8000,80,400,0,0',
  'Total: account,18000,580,650,25,1000',
);

/** The shape of a Meta Ads Manager export for a Pakistani account. */
const META_EXPORT = csv(
  'Campaign name,Reporting starts,Reporting ends,Impressions,Clicks (all),Link clicks,Amount spent (PKR),Results,Website purchases conversion value',
  'Prospecting,2026-01-01,2026-01-31,50000,1200,800,"125,000.00",40,"400,000.00"',
  'Retargeting,2026-01-01,2026-01-31,20000,900,600,"75,000.00",60,"600,000.00"',
);

/* ------------------------------------------------------------------ *
 * P1 — totals rows
 * ------------------------------------------------------------------ */

describe('totals rows (P1)', () => {
  const SPELLINGS = [
    'Total',
    'Totals',
    'Total: account',
    'Total: campaigns',
    'Total: all but removed campaigns',
    'Total: search campaigns',
    'Grand total',
    'Grand totals',
    'Total - account',
    'Total — account',
    'Total for all campaigns',
    'TOTAL: ACCOUNT',
  ];

  it.each(SPELLINGS)('drops a totals row spelled %j', (name) => {
    const report = parseReport(
      csv('Campaign,Impressions,Clicks,Cost', 'Brand,10000,500,250', 'Generic,8000,80,400', `${name},18000,580,650`),
    );

    expect(report.rows.map((row) => row.name)).toEqual(['Brand', 'Generic']);
    expect(report.totalsRowsDropped).toBe(1);
    expect(report.droppedTotalsRows).toEqual([name]);
    expect(codes(report)).toContain('totals_row_dropped');
  });

  it.each(SPELLINGS)('does not double the headline numbers when the file says %j', (name) => {
    const report = parseReport(
      csv('Campaign,Impressions,Clicks,Cost', 'Brand,10000,500,250', 'Generic,8000,80,400', `${name},18000,580,650`),
    );
    const sum = (field: 'impressions' | 'clicks' | 'cost') =>
      report.rows.reduce((total, row) => total + (row[field] ?? 0), 0);

    expect(sum('impressions')).toBe(18000);
    expect(sum('clicks')).toBe(580);
    expect(sum('cost')).toBe(650);
  });

  // The whole reason the bug survived: with the totals row counted as a
  // campaign it held exactly 50% of spend and tripped spend concentration.
  it('leaves no phantom campaign holding half the spend', () => {
    const report = parseReport(GOOGLE_EXPORT);
    expect(report.rows.map((row) => row.name)).not.toContain('Total: account');
    expect(report.rows).toHaveLength(2);
  });

  it.each(['Total Fitness', 'Total Gym - Brand', 'Totally Tools', 'Total Wine & More'])(
    'keeps a real campaign named %j',
    (name) => {
      const report = parseReport(csv('Campaign,Clicks', `${name},5`, 'Brand,3'));
      expect(report.rows.map((row) => row.name)).toContain(name);
      expect(report.totalsRowsDropped).toBe(0);
    },
  );

  it('treats an unnamed row carrying numbers as a totals row, and an empty one as padding', () => {
    const report = parseReport(csv('Campaign,Impressions,Clicks', 'Brand,10,1', 'Generic,20,2', ',30,3', ',,'));
    expect(report.rows).toHaveLength(2);
    expect(report.totalsRowsDropped).toBe(1);
    expect(report.droppedTotalsRows).toEqual(['(unnamed row)']);
  });

  it('drops a row that equals the sum of the others even when it is not called "total"', () => {
    const report = parseReport(
      csv('Campaign,Impressions,Clicks', 'Brand,10,1', 'Generic,20,2', 'Shopping,30,4', 'Account summary,60,7'),
    );
    expect(report.rows.map((row) => row.name)).toEqual(['Brand', 'Generic', 'Shopping']);
    expect(report.droppedTotalsRows).toEqual(['Account summary']);
  });

  it('does not delete a campaign that merely happens to be large', () => {
    const report = parseReport(csv('Campaign,Impressions,Clicks', 'Brand,10,1', 'Generic,20,2', 'Shopping,60,9'));
    expect(report.rows).toHaveLength(3);
    expect(report.totalsRowsDropped).toBe(0);
  });

  it('refuses a file that is nothing but totals', () => {
    expect(() => parseReport(csv('Campaign,Clicks', 'Total: account,10'))).toThrow(ReportError);
  });
});

/* ------------------------------------------------------------------ *
 * P2 — columns come from the header row
 * ------------------------------------------------------------------ */

describe('column detection reads the header row (P2)', () => {
  const HEADER = 'Campaign,Impressions,Clicks,Cost,Conversions';

  it('keeps every column when the FIRST data row is ragged', () => {
    const report = parseReport(csv(HEADER, 'Short,8000', 'Brand,10000,500,250,25'));
    expect(report.recognized).toEqual(['campaign', 'impressions', 'clicks', 'cost', 'conversions']);
    expect(report.missing).not.toContain('cost');
  });

  it('keeps every column when a LATER data row is ragged', () => {
    const report = parseReport(csv(HEADER, 'Brand,10000,500,250,25', 'Short,8000'));
    expect(report.recognized).toContain('cost');
  });

  it('reads the ragged row itself as nulls, not as zeros', () => {
    const report = parseReport(csv(HEADER, 'Brand,10000,500,250,25', 'Short,8000'));
    const short = report.rows.find((row) => row.name === 'Short');
    expect(short?.impressions).toBe(8000);
    expect(short?.clicks).toBeNull();
    expect(short?.cost).toBeNull();
  });

  it('ignores cells beyond the end of the header row', () => {
    const report = parseReport(csv('Campaign,Clicks', 'Brand,5,99,extra'));
    expect(report.rows[0]?.clicks).toBe(5);
  });

  it('reports a duplicated header instead of silently taking the last one', () => {
    const report = parseReport(csv('Campaign,Clicks,Clicks', 'Brand,5,9'));
    expect(codes(report)).toContain('duplicate_header');
    expect(report.rows[0]?.clicks).toBe(5);
  });
});

/* ------------------------------------------------------------------ *
 * P3 / P9 — number formats and literals
 * ------------------------------------------------------------------ */

describe('decimal separators (P3)', () => {
  const CASES: [string, number][] = [
    ['1,234.56', 1234.56],
    ['1.234,56', 1234.56],
    ['5.000,00', 5000],
    ['5,000.00', 5000],
    ['1234,56', 1234.56],
    ['1234.56', 1234.56],
    ['0,5', 0.5],
    ['0.5', 0.5],
    ['12,345,678', 12345678],
    ['12.345.678', 12345678],
    ['12,34,567', 1234567],
    ['1 234,56', 1234.56],
    ["1'234.56", 1234.56],
  ];

  it.each(CASES)('reads %j as %d', (raw, expected) => {
    const report = parseReport(csv('Campaign,Cost', `A,"${raw}"`));
    expect(report.rows[0]?.cost).toBe(expected);
  });

  it('never turns a European thousand into a unit', () => {
    const report = parseReport(csv('Campaign,Cost', 'A,"1.234,56"', 'B,"5.000,00"'));
    expect(report.rows.map((row) => row.cost)).toEqual([1234.56, 5000]);
  });

  it('refuses to decide "1.234" when the file gives no evidence', () => {
    const report = parseReport(csv('Campaign,Cost', 'A,1.234', 'B,2.500'));
    expect(report.rows.map((row) => row.cost)).toEqual([null, null]);
    expect(codes(report)).toContain('ambiguous_number');
  });

  it('resolves "1.234" as a thousand once the column proves it is European', () => {
    const report = parseReport(csv('Campaign,Cost', 'A,1.234', 'B,"2.500,50"'));
    expect(report.rows.map((row) => row.cost)).toEqual([1234, 2500.5]);
    expect(codes(report)).not.toContain('ambiguous_number');
  });

  it('resolves "1.234" as a decimal once the column proves it is US', () => {
    const report = parseReport(csv('Campaign,Cost', 'A,1.234', 'B,2.50'));
    expect(report.rows.map((row) => row.cost)).toEqual([1.234, 2.5]);
  });

  it('exposes the detection so a caller can see which convention was used', () => {
    expect(detectNumberFormat(['1.234,56'])).toBe('european');
    expect(detectNumberFormat(['1,234.56'])).toBe('us');
    expect(detectNumberFormat(['18000'])).toBe('unknown');
    // A column that contradicts itself commits to nothing.
    expect(detectNumberFormat(['1.234,56', '1,234.56'])).toBe('unknown');
  });
});

describe('exotic literals (P9)', () => {
  it.each(['0x10', '0b11', '0o17', '1e5', '1E5', 'Infinity', 'NaN', '1.2.3'])(
    'refuses to coerce %j',
    (raw) => {
      const report = parseReport(csv('Campaign,Clicks', `A,${raw}`));
      expect(report.rows[0]?.clicks).toBeNull();
      expect(codes(report)).toContain('invalid_numeric_values');
    },
  );

  it('reads an accounting negative as a negative number', () => {
    const report = parseReport(csv('Campaign,Cost', 'A,"(1,234)"', 'B,"(12.50)"'));
    expect(report.rows.map((row) => row.cost)).toEqual([-1234, -12.5]);
  });

  it('keeps a plain negative cost, which is a real credit', () => {
    const report = parseReport(csv('Campaign,Cost', 'A,-50.25'));
    expect(report.rows[0]?.cost).toBe(-50.25);
  });

  it('flags a negative count rather than correcting it', () => {
    const report = parseReport(csv('Campaign,Clicks', 'A,-5'));
    expect(report.rows[0]?.clicks).toBe(-5);
    expect(codes(report)).toContain('negative_counts');
  });
});

describe('the null/zero boundary', () => {
  const BLANK = ['', '-', '--', '—', '–', 'N/A', 'n/a', 'none', '(not set)', 'garbage', '0x10'];
  it.each(BLANK)('reads %j as null, never as zero', (raw) => {
    const report = parseReport(csv('Campaign,Clicks', `A,"${raw}"`));
    expect(report.rows[0]?.clicks).toBeNull();
  });

  it.each(['0', '0.00', '0,00', '-0'])('reads %j as a measured zero', (raw) => {
    const report = parseReport(csv('Campaign,Clicks', `A,"${raw}"`));
    expect(report.rows[0]?.clicks).toBe(0);
  });

  it('leaves a column the file never had as null on every row', () => {
    const report = parseReport(csv('Campaign,Clicks', 'A,5'));
    expect(report.rows[0]?.cost).toBeNull();
    expect(report.missing).toContain('cost');
  });
});

/* ------------------------------------------------------------------ *
 * P4 / P5 — currency
 * ------------------------------------------------------------------ */

describe('currency symbols in values (P4)', () => {
  const CASES: [string, number][] = [
    ['$1,234.56', 1234.56],
    ['Rs 1,234', 1234],
    ['Rs. 1,234', 1234],
    ['PKR 500', 500],
    ['£1,234.56', 1234.56],
    ['€500', 500],
    ['₹1,234', 1234],
    ['AED 500', 500],
    ['SAR 500', 500],
    ['1,234 PKR', 1234],
    ['USD 99.99', 99.99],
  ];

  it.each(CASES)('reads %j as %d', (raw, expected) => {
    const report = parseReport(csv('Campaign,Cost', `A,"${raw}"`));
    expect(report.rows[0]?.cost).toBe(expected);
  });

  it('no longer turns an entire Pakistani cost column into dashes', () => {
    const report = parseReport(csv('Campaign,Cost', 'A,"Rs 1,234"', 'B,"Rs 5,000"'));
    expect(report.rows.map((row) => row.cost)).toEqual([1234, 5000]);
  });
});

describe('the currency the export states (P5)', () => {
  it('reads a trailing currency code off a Meta cost header', () => {
    const report = parseReport(csv('Campaign name,Impressions,Link clicks,Amount spent (PKR)', 'A,100,10,500'));
    expect(report.recognized).toContain('cost');
    expect(report.detectedCurrency).toBe('PKR');
  });

  it.each(['USD', 'GBP', 'EUR', 'AED', 'INR'])('reads Cost (%s) off a Google header', (code) => {
    const report = parseReport(csv(`Campaign,Clicks,Cost (${code})`, 'A,10,500'));
    expect(report.recognized).toContain('cost');
    expect(report.detectedCurrency).toBe(code);
  });

  it('reads a Currency code column', () => {
    const report = parseReport(csv('Campaign,Currency code,Cost', 'A,AED,500'));
    expect(report.detectedCurrency).toBe('AED');
  });

  it('reads an ISO code written into the value', () => {
    expect(parseReport(csv('Campaign,Cost', 'A,PKR 500')).detectedCurrency).toBe('PKR');
  });

  it.each(['£1,234.56', '€500', '₹1,234'])('reads an unambiguous symbol %j', (raw) => {
    expect(parseReport(csv('Campaign,Cost', `A,"${raw}"`)).detectedCurrency).not.toBeNull();
  });

  it.each(['$1,234.56', 'Rs 1,234'])('refuses to guess a currency from the ambiguous symbol in %j', (raw) => {
    // `$` is four currencies and `Rs` is three. Null means ask, not USD.
    expect(parseReport(csv('Campaign,Cost', `A,"${raw}"`)).detectedCurrency).toBeNull();
  });

  it('says nothing when the file says nothing', () => {
    expect(parseReport(csv('Campaign,Cost', 'A,500')).detectedCurrency).toBeNull();
  });

  it('reports a conflict instead of picking one', () => {
    const report = parseReport(csv('Campaign,Cost (USD),Conversion value (EUR)', 'A,500,900'));
    expect(report.detectedCurrency).toBeNull();
    expect(codes(report)).toContain('currency_conflict');
  });
});

/* ------------------------------------------------------------------ *
 * P6 — preamble
 * ------------------------------------------------------------------ */

describe('a real Google Ads download with a preamble (P6)', () => {
  it('finds the header row below the title and date lines', () => {
    const report = parseReport(GOOGLE_EXPORT);
    expect(report.recognized).toEqual([
      'campaign',
      'impressions',
      'clicks',
      'cost',
      'conversions',
      'conversionValue',
    ]);
    expect(report.rows.map((row) => row.name)).toEqual(['Brand', 'Generic']);
  });

  it('keeps the skipped lines and says it skipped them', () => {
    const report = parseReport(GOOGLE_EXPORT);
    expect(report.preamble).toHaveLength(2);
    expect(codes(report)).toContain('preamble_skipped');
  });

  it('reads the date range out of the preamble', () => {
    expect(parseReport(GOOGLE_EXPORT).reportingPeriod).toEqual({ start: '2026-01-01', end: '2026-01-31' });
  });

  it('still names the headers it did see when there really is no campaign column', () => {
    expect(() => parseReport(csv('Clicks,Cost', '10,5'))).toThrow(/campaign column/i);
    expect(() => parseReport(csv('Clicks,Cost', '10,5'))).toThrow(/"Clicks"/);
  });
});

/* ------------------------------------------------------------------ *
 * P7 — real export headers
 * ------------------------------------------------------------------ */

describe('headers real exports actually write (P7)', () => {
  const ALIASES: [string, string][] = [
    ['Clicks (all)', 'clicks'],
    ['Unique link clicks', 'clicks'],
    ['Impressions (all)', 'impressions'],
    ['Website purchases conversion value', 'conversionValue'],
    ['Purchases conversion value', 'conversionValue'],
    ['All conv. value', 'conversionValue'],
    ['Conversions (by conv. time)', 'conversions'],
    ['Results', 'conversions'],
    ['Cost (USD)', 'cost'],
    ['Amount spent (PKR)', 'cost'],
    ['Campaign name (informational only)', 'campaign'],
    ['Ad group name', 'adSet'],
  ];

  it.each(ALIASES)('maps %j to %s', (header, column) => {
    const detected = detectColumns(['Campaign', header]);
    expect(Object.keys(detected)).toContain(column);
  });

  it('prefers link clicks over Clicks (all) when a Meta export carries both', () => {
    const detected = detectColumns(['Campaign name', 'Clicks (all)', 'Link clicks']);
    expect(detected.clicks).toBe('Link clicks');
  });

  it('reads a whole Meta Ads Manager export', () => {
    const report = parseReport(META_EXPORT);
    expect(report.recognized).toContain('cost');
    expect(report.recognized).toContain('clicks');
    expect(report.recognized).toContain('conversionValue');
    expect(report.detectedCurrency).toBe('PKR');
    expect(report.rows.map((row) => row.cost)).toEqual([125000, 75000]);
    expect(report.rows.map((row) => row.clicks)).toEqual([800, 600]);
    expect(report.rows.map((row) => row.conversionValue)).toEqual([400000, 600000]);
    expect(report.reportingPeriod).toEqual({ start: '2026-01-01', end: '2026-01-31' });
  });

  it('reads frequency into the row rather than detecting it and throwing it away', () => {
    const report = parseReport(csv('Campaign,Reach,Frequency,Impressions', 'A,1000,2.5,2500'));
    expect(report.recognized).toContain('frequency');
    expect(report.rows[0]?.frequency).toBe(2.5);
    expect(report.rows[0]?.reach).toBe(1000);
  });
});

/* ------------------------------------------------------------------ *
 * P8 — impossible data
 * ------------------------------------------------------------------ */

describe('impossible data is surfaced, not accepted (P8)', () => {
  it('flags more clicks than impressions', () => {
    const report = parseReport(csv('Campaign,Impressions,Clicks', 'Broken,10,500', 'Fine,1000,20'));
    expect(codes(report)).toContain('clicks_exceed_impressions');
    expect(report.issues.find((issue) => issue.code === 'clicks_exceed_impressions')?.campaigns).toEqual(['Broken']);
  });

  it('flags more conversions than clicks', () => {
    const report = parseReport(csv('Campaign,Clicks,Conversions', 'Broken,5,500', 'Fine,100,3'));
    expect(codes(report)).toContain('conversions_exceed_clicks');
  });

  it('does not invent replacement numbers', () => {
    const report = parseReport(csv('Campaign,Impressions,Clicks', 'Broken,10,500'));
    expect(report.rows[0]?.clicks).toBe(500);
    expect(report.rows[0]?.impressions).toBe(10);
  });

  it('stays quiet about a healthy account', () => {
    const report = parseReport(csv('Campaign,Impressions,Clicks,Conversions', 'Fine,1000,20,3'));
    expect(codes(report)).not.toContain('clicks_exceed_impressions');
    expect(codes(report)).not.toContain('conversions_exceed_clicks');
  });
});

/* ------------------------------------------------------------------ *
 * P10 — delimiters and encoding
 * ------------------------------------------------------------------ */

describe('delimiters (P10)', () => {
  const EXPECTED = ['campaign', 'impressions', 'clicks'];

  it('reads a semicolon file, the European Excel default', () => {
    const report = parseReport('Campaign;Impressions;Clicks\nA;100;10\n');
    expect(report.recognized).toEqual(EXPECTED);
    expect(report.delimiter).toBe(';');
    expect(report.rows[0]?.clicks).toBe(10);
  });

  it('reads a semicolon file that also uses European decimals', () => {
    const report = parseReport('Campaign;Cost\nA;1.234,56\n');
    expect(report.rows[0]?.cost).toBe(1234.56);
  });

  it('reads a tab file', () => {
    const report = parseReport('Campaign\tImpressions\tClicks\nA\t100\t10\n');
    expect(report.recognized).toEqual(EXPECTED);
    expect(report.delimiter).toBe('\t');
  });

  it('reads a pipe file', () => {
    expect(parseReport('Campaign|Impressions|Clicks\nA|100|10\n').delimiter).toBe('|');
  });

  it('still reads a comma file whose campaign names contain semicolons', () => {
    const report = parseReport(csv('Campaign,Clicks', '"Brand; Generic",5'));
    expect(report.delimiter).toBe(',');
    expect(report.rows[0]?.name).toBe('Brand; Generic');
  });

  it('accepts an explicit delimiter', () => {
    expect(parseReport('Campaign;Clicks\nA;5\n', { delimiter: ';' }).rows[0]?.clicks).toBe(5);
  });

  it('says what is wrong with a UTF-16 file instead of blaming the campaign column', () => {
    const utf16 = Buffer.from('Campaign,Clicks\nA,5\n', 'utf16le').toString('utf8');
    expect(() => parseReport(utf16)).toThrow(/UTF-16|UTF-8/);
    expect(() => parseReport(utf16)).not.toThrow(/campaign column/i);
  });

  it('still strips a UTF-8 BOM', () => {
    const report = parseReport('﻿Campaign,Clicks\nA,5\n');
    expect(report.recognized).toContain('campaign');
    expect(report.rows[0]?.name).toBe('A');
  });

  it('still reads a quoted field containing a comma', () => {
    const report = parseReport(csv('Campaign,Cost', '"Brand, Core","1,234.56"'));
    expect(report.rows[0]?.name).toBe('Brand, Core');
    expect(report.rows[0]?.cost).toBe(1234.56);
  });

  it('notes an undecodable character rather than failing on it', () => {
    const report = parseReport(csv('Campaign,Clicks', 'Caf�,5'));
    expect(codes(report)).toContain('encoding_suspect');
    expect(report.rows[0]?.clicks).toBe(5);
  });
});

/* ------------------------------------------------------------------ *
 * P11 — caps
 * ------------------------------------------------------------------ */

describe('size caps (P11)', () => {
  function manyRows(count: number): string {
    const lines = ['Campaign,Impressions,Clicks'];
    for (let index = 0; index < count; index += 1) lines.push(`C${index},10,1`);
    return lines.join('\n') + '\n';
  }

  it('fails cleanly above the row cap instead of degrading', () => {
    expect(() => parseReport(manyRows(DEFAULT_MAX_ROWS + 1))).toThrow(ReportError);
    expect(() => parseReport(manyRows(DEFAULT_MAX_ROWS + 1))).toThrow(/row limit/i);
  });

  it('explains what to do about it', () => {
    expect(() => parseReport(manyRows(DEFAULT_MAX_ROWS + 1))).toThrow(/campaign-level/i);
  });

  it('accepts a file at the cap', () => {
    expect(parseReport(manyRows(50), { maxRows: 50 }).rows).toHaveLength(50);
  });

  it('honours a caller-supplied row cap', () => {
    expect(() => parseReport(manyRows(51), { maxRows: 50 })).toThrow(/50-row limit/);
  });

  it('refuses an oversized file before parsing it', () => {
    expect(() => parseReport(manyRows(2000), { maxBytes: 1024 })).toThrow(/larger than/i);
  });
});

/* ------------------------------------------------------------------ *
 * Dates — behaviour that was already right
 * ------------------------------------------------------------------ */

describe('dates stay strict', () => {
  it.each(['03/04/2026', '4/3/2026', '2026/13/01', '2026-02-30', 'Feb 30, 2026', 'Smarch 1, 2026', ''])(
    'refuses %j rather than picking a reading',
    (raw) => {
      expect(isoDate(raw)).toBeNull();
    },
  );

  it.each([
    ['2026-01-05', '2026-01-05'],
    ['2026/1/5', '2026-01-05'],
    ['Jan 5, 2026', '2026-01-05'],
    ['January 5 2026', '2026-01-05'],
    ['Feb. 29, 2024', '2024-02-29'],
  ])('reads the unambiguous %j as %s', (raw, expected) => {
    expect(isoDate(raw)).toBe(expected);
  });

  it.each([
    'Jan 1, 2026-Jan 31, 2026',
    'Jan 1, 2026 - Jan 31, 2026',
    'Jan 1, 2026 to Jan 31, 2026',
    '2026-01-01 - 2026-01-31',
    '2026-01-01 to 2026-01-31',
    'Jan 1, 2026 — Jan 31, 2026',
  ])('reads the range %j', (raw) => {
    expect(detectDateRange(raw)).toEqual({ start: '2026-01-01', end: '2026-01-31' });
  });

  it.each(['Jan 1, 2026', 'last 30 days', '03/04/2026 - 04/05/2026', ''])(
    'leaves %j as no range at all',
    (raw) => {
      expect(detectDateRange(raw)).toBeNull();
    },
  );

  it('reads a period from a day column', () => {
    const report = parseReport(csv('Campaign,Day,Clicks', 'A,2026-01-05,5', 'A,2026-02-09,5'));
    expect(report.reportingPeriod).toEqual({ start: '2026-01-05', end: '2026-02-09' });
  });

  it('reads a period from a Date range cell', () => {
    const report = parseReport(csv('Campaign,Date range,Clicks', 'A,"Jan 1, 2026-Jan 31, 2026",5'));
    expect(report.reportingPeriod).toEqual({ start: '2026-01-01', end: '2026-01-31' });
  });

  it('says nothing when the file says nothing', () => {
    expect(parseReport(csv('Campaign,Clicks', 'A,5')).reportingPeriod).toBeNull();
  });
});

/* ------------------------------------------------------------------ *
 * The exported surface
 * ------------------------------------------------------------------ */

describe('the exported surface', () => {
  it('keeps detectColumns mapping names to headers', () => {
    expect(detectColumns(['Campaign', 'Impr.', 'Clicks', 'Spend'])).toEqual({
      campaign: 'Campaign',
      impressions: 'Impr.',
      clicks: 'Clicks',
      cost: 'Spend',
    });
  });

  it('exposes a single cell reader for callers that need one', () => {
    expect(parseNumericCell('1.234,56')).toEqual({ value: 1234.56, status: 'ok', currency: null });
    expect(parseNumericCell('--')).toEqual({ value: null, status: 'blank', currency: null });
    expect(parseNumericCell('0x10').status).toBe('unreadable');
    expect(parseNumericCell('1.234').status).toBe('ambiguous');
    expect(parseNumericCell('1.234', 'european').value).toBe(1234);
    expect(parseNumericCell('PKR 500').currency).toBe('PKR');
  });

  it('still refuses a file with headers and no rows', () => {
    expect(() => parseReport('Campaign,Clicks\n')).toThrow(/no data rows/i);
  });

  it('reports what it read, for disclosure', () => {
    const report = parseReport(GOOGLE_EXPORT);
    expect(report.headers).toContain('Campaign');
    expect(report.rowCount).toBe(3);
    expect(report.delimiter).toBe(',');
  });

  it('reports no issues at all for a clean file', () => {
    expect(parseReport(csv('Campaign,Impressions,Clicks,Cost', 'A,1000,20,50.25')).issues).toEqual([]);
  });
});
