import { load } from 'cheerio';
import { Resolver } from 'node:dns/promises';
import { assertPublicUrl, UnsafeUrlError } from '../security/public-url';

export class FetchError extends Error {}

async function fetchPage(target: string): Promise<string> {
  const url = assertPublicUrl(target);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(url, { signal: controller.signal, redirect: 'follow', headers: { 'user-agent': 'XpertPPCTools/1.0' } });
    if (!response.ok) throw new FetchError(`The site responded ${response.status}.`);
    return (await response.text()).slice(0, 1_000_000);
  } catch (error) {
    if (error instanceof UnsafeUrlError || error instanceof FetchError) throw error;
    throw new FetchError('The page could not be fetched.');
  } finally {
    clearTimeout(timer);
  }
}

export type PageSignal = { label: string; found: boolean; detail: string };

/** Counts what is on the page. It says nothing about how Google ranks it. */
export async function scoreContent(target: string): Promise<{ signals: PageSignal[]; present: number }> {
  const html = await fetchPage(target);
  const $ = load(html);
  const text = $('body').text().replace(/\s+/g, ' ').trim();
  const words = text ? text.split(' ').length : 0;
  const signals: PageSignal[] = [
    { label: 'Length', found: words >= 800, detail: `${words} words. 800 is a rough floor for a full article.` },
    { label: 'Headings', found: $('h2, h3').length >= 2, detail: `${$('h2, h3').length} subheadings.` },
    { label: 'Images', found: $('img').length > 0, detail: `${$('img').length} images.` },
    { label: 'Author', found: /author|written by/i.test(html), detail: /author|written by/i.test(html) ? 'An author credit was found.' : 'No author credit found.' },
    { label: 'Date', found: $('time').length > 0 || /datetime=/.test(html), detail: $('time').length > 0 ? 'A date element was found.' : 'No date element found.' },
    { label: 'Outbound sources', found: $('a[href^="http"]').length >= 2, detail: `${$('a[href^="http"]').length} links pointing off the site.` },
  ];
  return { signals, present: signals.filter((signal) => signal.found).length };
}

export type TitleGrade = { title: string; length: number; checks: { label: string; passed: boolean; detail: string }[] };

export async function gradeTitle(target: string, keyword: string): Promise<TitleGrade> {
  const html = await fetchPage(target);
  const title = load(html)('title').first().text().trim();
  const lower = title.toLowerCase();
  const term = keyword.trim().toLowerCase();
  const checks = [
    { label: 'Length', passed: title.length >= 30 && title.length <= 60, detail: `${title.length} characters. 30 to 60 shows in full on most results.` },
    { label: 'Contains the keyword', passed: term !== '' && lower.includes(term), detail: term && lower.includes(term) ? 'The keyword is in the title.' : 'The keyword is not in the title.' },
    { label: 'Keyword near the start', passed: term !== '' && lower.indexOf(term) > -1 && lower.indexOf(term) <= 15, detail: 'Earlier in the title carries more weight.' },
    { label: 'Not a single word', passed: title.split(/\s+/).length >= 3, detail: `${title.split(/\s+/).length} words.` },
  ];
  return { title, length: title.length, checks };
}

export type FanoutResult = { subtopics: string[]; covered: string[]; missing: string[] };

export async function fanout(target: string, keyword: string): Promise<FanoutResult> {
  const html = await fetchPage(target);
  const text = load(html)('body').text().toLowerCase();
  const suggestions = await suggest(keyword);
  const subtopics = [...new Set(suggestions.map((item) => item.toLowerCase()))].slice(0, 15);
  const covered = subtopics.filter((item) => text.includes(item));
  return { subtopics, covered, missing: subtopics.filter((item) => !covered.includes(item)) };
}

async function suggest(keyword: string): Promise<string[]> {
  const url = new URL('https://suggestqueries.google.com/complete/search');
  url.searchParams.set('client', 'firefox');
  url.searchParams.set('q', keyword);
  const response = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' } });
  const payload = (await response.json()) as unknown[];
  return Array.isArray(payload[1]) ? payload[1].filter((item): item is string => typeof item === 'string') : [];
}

export type DnsMail = { record: string; found: boolean; detail: string };

export async function checkMailDns(domain: string): Promise<DnsMail[]> {
  const host = domain.replace(/^https?:\/\//, '').split('/')[0].trim().toLowerCase();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) throw new FetchError('Enter a domain like example.com.');
  const resolver = new Resolver();
  const txt = async (name: string) => resolver.resolveTxt(name).then((rows) => rows.map((row) => row.join(''))).catch(() => [] as string[]);

  const root = await txt(host);
  const spf = root.find((record) => record.startsWith('v=spf1'));
  const dmarc = (await txt(`_dmarc.${host}`)).find((record) => record.startsWith('v=DMARC1'));
  const dkimSelectors = ['google', 'selector1', 'selector2', 'k1', 'default', 's1', 's2'];
  const dkimFound: string[] = [];
  for (const selector of dkimSelectors) {
    const records = await txt(`${selector}._domainkey.${host}`);
    if (records.some((record) => record.includes('v=DKIM1'))) dkimFound.push(selector);
  }

  return [
    { record: 'SPF', found: Boolean(spf), detail: spf ?? 'No SPF record. Receiving servers cannot tell which servers may send your mail.' },
    { record: 'DMARC', found: Boolean(dmarc), detail: dmarc ?? 'No DMARC record. You have not told receivers what to do with mail that fails checks.' },
    { record: 'DKIM', found: dkimFound.length > 0, detail: dkimFound.length ? `Found at selector ${dkimFound.join(', ')}.` : 'None of the common selectors answered. Your provider may use a different one.' },
  ];
}
