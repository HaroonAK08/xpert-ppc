import { describe, expect, it } from 'vitest';
import { AiNotConfiguredError, buildPrompt, selectProvider, toVariations } from '../src/integrations/ai';

describe('ad copy', () => {
  it('marks a headline that breaks the Google limit and keeps a valid one', () => {
    const variations = toVariations('google', [
      { angle: 'Direct', headline: ['Fix your ads today', 'This headline is deliberately far longer than thirty characters'], description: ['See where the spend goes.'] },
    ]);
    const headlines = variations[0].fields.headline;
    expect(headlines[0].overLimit).toBe(false);
    expect(headlines[1].overLimit).toBe(true);
    expect(headlines[1].limit).toBe(30);
  });

  it('drops a variation that has none of the platform fields', () => {
    expect(toVariations('meta', [{ angle: 'Empty', headline: [] }])).toEqual([]);
  });

  it('names the limits in the prompt and refuses to run with no provider', () => {
    expect(buildPrompt({ platform: 'google', business: 'Acme', product: 'Audits', audience: 'Owners', objective: 'Leads', tone: 'Plain' })).toContain('under 30 characters');
    expect(() => selectProvider({})).toThrow(AiNotConfiguredError);
  });

  it('picks the provider that has a key and ignores the others', () => {
    expect(selectProvider({ GROQ_API_KEY: 'test' }).name).toBe('groq');
    expect(selectProvider({ AI_PROVIDER: 'ollama', OLLAMA_URL: 'http://localhost:11434', GEMINI_API_KEY: 'test' }).name).toBe('ollama');
  });
});
