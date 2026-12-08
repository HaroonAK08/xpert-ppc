import { Router } from 'express';
import { stringify } from 'csv-stringify/sync';
import { z } from 'zod';
import { suggestKeywords } from '../engines/keywords';

const schema = z.object({
  keyword: z.string().trim().min(2).max(80),
  country: z.string().trim().length(2).default('US'),
  language: z.string().trim().min(2).max(5).default('en'),
});

export const keywordRouter = Router();

keywordRouter.post('/keywords/research', async (req, res) => {
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a keyword of at least two characters.' });
    return;
  }

  const suggestions = await suggestKeywords(parsed.data.keyword, parsed.data.country, parsed.data.language);
  if (suggestions.length === 0) {
    res.status(502).json({ error: 'No suggestions came back. Try a different keyword.' });
    return;
  }

  if (req.query.format === 'csv') {
    const csv = stringify(
      suggestions.map((suggestion) => [suggestion.keyword, suggestion.kind, suggestion.source]),
      { header: true, columns: ['keyword', 'kind', 'source'] },
    );
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="keywords.csv"');
    res.send(csv);
    return;
  }

  res.json({
    keyword: parsed.data.keyword,
    country: parsed.data.country.toUpperCase(),
    language: parsed.data.language,
    source: 'Google search suggestions',
    volumeAvailable: false,
    note: 'These are queries people type. This source does not provide search volume, CPC, or competition, so none is shown.',
    suggestions,
  });
});
