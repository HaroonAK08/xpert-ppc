import { Router } from 'express';
import { z } from 'zod';
import { AiNotConfiguredError, generateAdCopy, type Platform } from '../integrations/ai';

const schema = z.object({
  platform: z.enum(['google', 'meta', 'linkedin', 'tiktok']),
  business: z.string().trim().min(1).max(120),
  product: z.string().trim().min(1).max(200),
  audience: z.string().trim().min(1).max(200),
  objective: z.string().trim().min(1).max(120),
  tone: z.string().trim().min(1).max(60),
});

export const aiRouter = Router();

aiRouter.post('/ai/generate-ad-copy', async (req, res) => {
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Fill in the business, product, audience, objective, and tone.' });
    return;
  }

  try {
    const result = await generateAdCopy({ ...parsed.data, platform: parsed.data.platform as Platform });
    res.json(result);
  } catch (error) {
    if (error instanceof AiNotConfiguredError) {
      res.status(503).json({ error: error.message });
      return;
    }
    res.status(502).json({ error: 'The AI provider did not return usable copy. Try again.' });
  }
});
