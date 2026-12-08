import { Router } from 'express';
import { z } from 'zod';
import { API_KEY_SCOPES, isUser } from '../../contracts';
import { authenticate } from '../../http/middleware/authenticate';
import { requireAuth, requireRole } from '../../http/middleware/authorize';
import { asyncHandler } from '../../http/middleware/error-handler';
import { apiLimiter } from '../../http/middleware/rate-limit';
import { validate } from '../../http/middleware/validate';
import { created, ok } from '../../http/respond';
import { apiKeyService, type ApiKeyRecord, type ApiKeyService, type IssuedApiKey } from './apikey.service';

export const issueApiKeySchema = z.strictObject({
  label: z.string().trim().min(1, 'A label is required.').max(120),
  scopes: z
    .array(z.enum(API_KEY_SCOPES))
    .min(1, 'Grant at least one scope.')
    .max(API_KEY_SCOPES.length),
});

export const apiKeyIdParamSchema = z.object({
  id: z.string().regex(/^[0-9a-fA-F]{24}$/, 'Must be a 24-character object id.'),
});

type SerializedApiKey = {
  id: string;
  label: string;
  prefix: string;
  scopes: string[];
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdBy: string;
  createdAt: string;
};

/** No `hash` and no `key`: the wire shape cannot leak what it does not name. */
function serialize(record: ApiKeyRecord): SerializedApiKey {
  return {
    id: record.id,
    label: record.label,
    prefix: record.prefix,
    scopes: [...record.scopes],
    lastUsedAt: record.lastUsedAt ? record.lastUsedAt.toISOString() : null,
    revokedAt: record.revokedAt ? record.revokedAt.toISOString() : null,
    createdBy: record.createdBy,
    createdAt: record.createdAt.toISOString(),
  };
}

function serializeIssued(issued: IssuedApiKey): SerializedApiKey & { key: string } {
  return { ...serialize(issued), key: issued.key };
}

export function createApiKeyRouter(service: ApiKeyService = apiKeyService()): Router {
  const router = Router();

  /**
   * Admin-only, and user-only by consequence: `requireRole` rejects API keys
   * outright, so a leaked key cannot mint more keys for itself.
   */
  const adminOnly = [apiLimiter, authenticate, requireAuth, requireRole('admin')];

  router.post(
    '/api-keys',
    ...adminOnly,
    validate(issueApiKeySchema),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof issueApiKeySchema>;
      const issued = await service.issueKey({
        label: body.label,
        scopes: body.scopes,
        createdBy: isUser(req.auth) ? req.auth.userId : '',
      });
      created(res, serializeIssued(issued), {
        warning: 'This key is shown once and cannot be retrieved again. Store it now.',
      });
    }),
  );

  router.get(
    '/api-keys',
    ...adminOnly,
    asyncHandler(async (_req, res) => {
      const keys = await service.listKeys();
      ok(res, keys.map(serialize));
    }),
  );

  router.delete(
    '/api-keys/:id',
    ...adminOnly,
    validate(apiKeyIdParamSchema, 'params'),
    asyncHandler(async (req, res) => {
      const revoked = await service.revokeKey(req.params.id ?? '');
      ok(res, serialize(revoked));
    }),
  );

  return router;
}

/** Mounted by the orchestrator, deliberately not here. */
export const apiKeyRouter: Router = createApiKeyRouter();
