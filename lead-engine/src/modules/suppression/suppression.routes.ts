import { Router } from 'express';
import { z } from 'zod';
import { SUPPRESSION_REASONS } from '../../contracts';
import { NotFoundError } from '../../core/errors';
import { asyncHandler } from '../../http/middleware/error-handler';
import { requireAuth, requireRole } from '../../http/middleware/authorize';
import { validate } from '../../http/middleware/validate';
import { created, ok, paginate } from '../../http/respond';
import {
  list,
  serializeSuppression,
  serializeSuppressions,
  suppress,
  unsuppress,
} from './suppression.service';

/**
 * Full paths are declared here rather than relying on a mount prefix, so the
 * orchestrator can mount this router anywhere without the URLs shifting.
 *
 * Every route is behind `requireAuth`: the suppression list is a register of
 * people who asked not to be contacted, which makes it both personal data and
 * the one list an attacker would most want to empty.
 */

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  reason: z.enum(SUPPRESSION_REASONS).optional(),
});

const createBodySchema = z
  .strictObject({
    email: z.string().trim().min(3).max(320),
    reason: z.enum(SUPPRESSION_REASONS),
    source: z.string().trim().max(200).default('admin'),
    notes: z.string().trim().max(1000).optional(),
  });

const emailParamSchema = z.object({
  email: z.string().trim().min(3).max(320),
});

export function createSuppressionRouter(): Router {
  const router = Router();

  router.get(
    '/suppressions',
    requireAuth,
    validate(listQuerySchema, 'query'),
    asyncHandler(async (req, res) => {
      const query = req.query as unknown as z.infer<typeof listQuerySchema>;
      const result = await list(query);
      ok(res, serializeSuppressions(result.items), paginate(result.page, result.pageSize, result.total));
    }),
  );

  router.post(
    '/suppressions',
    requireAuth,
    validate(createBodySchema),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof createBodySchema>;
      const document = await suppress(body.email, body.reason, body.source, body.notes);
      // 201 even on a repeat: the request's goal — "this address is on the list"
      // — is satisfied either way, and the idempotent path must not look like an
      // error to a retrying webhook.
      created(res, serializeSuppression(document));
    }),
  );

  router.delete(
    '/suppressions/:email',
    requireAuth,
    // Admin only. Removing a suppression re-enables mail to someone who asked
    // to be left alone, so it is the one destructive action here: combined with
    // a lead PATCH it was a two-request path to undo an unsubscribe entirely.
    requireRole('admin'),
    validate(emailParamSchema, 'params'),
    asyncHandler(async (req, res) => {
      const { email } = req.params as z.infer<typeof emailParamSchema>;
      const removed = await unsuppress(email);
      if (!removed) {
        throw new NotFoundError('That address is not on the suppression list.');
      }
      ok(res, { email, removed: true });
    }),
  );

  return router;
}

export const suppressionRouter: Router = createSuppressionRouter();
