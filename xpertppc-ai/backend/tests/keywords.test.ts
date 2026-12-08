import { describe, expect, it } from 'vitest';
import { classify, mergeSuggestions, parseSuggest } from '../src/engines/keywords';

describe('keyword suggestions', () => {
  it('reads the suggestion list and ignores a malformed payload', () => {
    expect(parseSuggest(['seed', ['seed ideas', 'seed cost']])).toEqual(['seed ideas', 'seed cost']);
    expect(parseSuggest({})).toEqual([]);
  });

  it('dedupes across expansions and marks questions', () => {
    const merged = mergeSuggestions([
      ['google ads', 'how google ads work'],
      ['Google Ads', 'google ads cost'],
    ]);
    expect(merged.map((item) => item.keyword)).toEqual(['google ads', 'how google ads work', 'google ads cost']);
    expect(merged[1].kind).toBe('question');
    expect(classify('what is ppc')).toBe('question');
    expect(classify('ppc agency')).toBe('related');
  });

  it('never attaches a volume or a price', () => {
    const merged = mergeSuggestions([['seo tools']]);
    expect(merged[0]).not.toHaveProperty('volume');
    expect(merged[0]).not.toHaveProperty('cpc');
    expect(merged[0].source).toBe('Google search suggestions');
  });
});
