export type KeywordSuggestion = { keyword: string; kind: 'related' | 'question'; source: string };

const QUESTIONS = ['how', 'what', 'why', 'where', 'when', 'which', 'who'];

export function classify(keyword: string): KeywordSuggestion['kind'] {
  const first = keyword.trim().toLowerCase().split(' ')[0];
  return QUESTIONS.includes(first) ? 'question' : 'related';
}

/** Keeps the first occurrence of each suggestion, since the same query comes back from several expansions. */
export function mergeSuggestions(groups: string[][]): KeywordSuggestion[] {
  const seen = new Set<string>();
  const merged: KeywordSuggestion[] = [];
  for (const group of groups) {
    for (const keyword of group) {
      const trimmed = keyword.trim();
      const key = trimmed.toLowerCase();
      if (trimmed === '' || seen.has(key)) continue;
      seen.add(key);
      merged.push({ keyword: trimmed, kind: classify(trimmed), source: 'Google search suggestions' });
    }
  }
  return merged;
}

export function parseSuggest(payload: unknown): string[] {
  if (!Array.isArray(payload) || !Array.isArray(payload[1])) return [];
  return payload[1].filter((item): item is string => typeof item === 'string');
}

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz'.split('');

/**
 * Expands one seed into the queries people actually start typing.
 * Suggestions only: this source has no search volume, CPC, or competition.
 */
export async function suggestKeywords(seed: string, country: string, language: string): Promise<KeywordSuggestion[]> {
  const prefixes = [seed, ...QUESTIONS.map((question) => `${question} ${seed}`), ...ALPHABET.map((letter) => `${seed} ${letter}`)];
  const groups = await Promise.all(prefixes.map((prefix) => fetchSuggestions(prefix, country, language)));
  return mergeSuggestions(groups);
}

async function fetchSuggestions(query: string, country: string, language: string): Promise<string[]> {
  const url = new URL('https://suggestqueries.google.com/complete/search');
  url.searchParams.set('client', 'firefox');
  url.searchParams.set('q', query);
  url.searchParams.set('gl', country.toLowerCase());
  url.searchParams.set('hl', language.toLowerCase());

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { 'user-agent': 'Mozilla/5.0' } });
    if (!response.ok) return [];
    return parseSuggest(await response.json());
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}
