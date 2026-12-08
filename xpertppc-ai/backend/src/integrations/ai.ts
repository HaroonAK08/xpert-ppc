export type Platform = 'google' | 'meta' | 'linkedin' | 'tiktok';

/** The character caps each platform publishes for the field. The tool checks against these. */
export const LIMITS: Record<Platform, Record<string, number>> = {
  google: { headline: 30, description: 90 },
  meta: { primaryText: 125, headline: 40, description: 30 },
  linkedin: { headline: 70, description: 150 },
  tiktok: { hook: 100, caption: 150 },
};

export type CheckedLine = { text: string; limit: number; overLimit: boolean };

export type AdVariation = {
  angle: string;
  fields: Record<string, CheckedLine[]>;
};

export type AdCopyResult = { platform: Platform; provider: string; variations: AdVariation[] };

export type AdRequest = {
  platform: Platform;
  business: string;
  product: string;
  audience: string;
  objective: string;
  tone: string;
};

export function checkLines(lines: unknown, limit: number): CheckedLine[] {
  if (!Array.isArray(lines)) return [];
  return lines
    .filter((line): line is string => typeof line === 'string' && line.trim() !== '')
    .map((line) => ({ text: line.trim(), limit, overLimit: line.trim().length > limit }));
}

/** Turns a model's JSON into variations, marking every line that breaks its platform's limit. */
export function toVariations(platform: Platform, raw: unknown): AdVariation[] {
  const limits = LIMITS[platform];
  const variations = Array.isArray(raw) ? raw : [];
  return variations.flatMap((variation) => {
    if (typeof variation !== 'object' || variation === null) return [];
    const record = variation as Record<string, unknown>;
    const fields: Record<string, CheckedLine[]> = {};
    for (const [field, limit] of Object.entries(limits)) {
      const lines = checkLines(record[field], limit);
      if (lines.length > 0) fields[field] = lines;
    }
    if (Object.keys(fields).length === 0) return [];
    return [{ angle: typeof record.angle === 'string' ? record.angle : 'Variation', fields }];
  });
}

export function buildPrompt(request: AdRequest): string {
  const fields = Object.entries(LIMITS[request.platform])
    .map(([field, limit]) => `"${field}": ["...", "..."]  // each under ${limit} characters`)
    .join(',\n      ');

  return [
    'You write advertising copy. Reply with JSON only, no markdown.',
    `Return {"variations": [{"angle": "short name", ${fields}}]}.`,
    'Give three variations. Stay under every character limit. Do not invent statistics or testimonials.',
    `Platform: ${request.platform}`,
    `Business: ${request.business}`,
    `Product: ${request.product}`,
    `Audience: ${request.audience}`,
    `Objective: ${request.objective}`,
    `Tone: ${request.tone}`,
  ].join('\n');
}

export class AiNotConfiguredError extends Error {}

type Provider = { name: string; generate: (prompt: string) => Promise<string> };

/** The first configured provider wins. With none set, generation is refused rather than faked. */
export function selectProvider(env: Record<string, string | undefined> = process.env): Provider {
  const choice = env.AI_PROVIDER;

  if ((choice === undefined || choice === 'gemini') && env.GEMINI_API_KEY) {
    return { name: 'gemini', generate: (prompt) => gemini(prompt, env) };
  }
  if ((choice === undefined || choice === 'groq') && env.GROQ_API_KEY) {
    return { name: 'groq', generate: (prompt) => groq(prompt, env) };
  }
  if ((choice === undefined || choice === 'ollama') && env.OLLAMA_URL) {
    return { name: 'ollama', generate: (prompt) => ollama(prompt, env) };
  }

  throw new AiNotConfiguredError(
    'No AI provider is configured. Set GEMINI_API_KEY, GROQ_API_KEY, or OLLAMA_URL on the server. Copy is not generated without one.',
  );
}

async function gemini(prompt: string, env: Record<string, string | undefined>): Promise<string> {
  const model = env.GEMINI_MODEL ?? 'gemini-2.5-flash';
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${env.GEMINI_API_KEY}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
    },
  );
  const payload = (await response.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  return payload.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
}

async function groq(prompt: string, env: Record<string, string | undefined>): Promise<string> {
  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${env.GROQ_API_KEY}` },
    body: JSON.stringify({
      model: env.GROQ_MODEL ?? 'llama-3.3-70b-versatile',
      messages: [{ role: 'user', content: prompt }],
      response_format: { type: 'json_object' },
    }),
  });
  const payload = (await response.json()) as { choices?: { message?: { content?: string } }[] };
  return payload.choices?.[0]?.message?.content ?? '';
}

async function ollama(prompt: string, env: Record<string, string | undefined>): Promise<string> {
  const response = await fetch(`${env.OLLAMA_URL}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: env.OLLAMA_MODEL ?? 'llama3.2',
      messages: [{ role: 'user', content: prompt }],
      stream: false,
      format: 'json',
    }),
  });
  const payload = (await response.json()) as { message?: { content?: string } };
  return payload.message?.content ?? '';
}

export async function generateAdCopy(request: AdRequest, env: Record<string, string | undefined> = process.env): Promise<AdCopyResult> {
  const provider = selectProvider(env);
  const text = await provider.generate(buildPrompt(request));
  const parsed = JSON.parse(text) as { variations?: unknown };
  const variations = toVariations(request.platform, parsed.variations);
  if (variations.length === 0) throw new Error('The model returned no usable copy.');
  return { platform: request.platform, provider: provider.name, variations };
}
