import { Router } from 'express';
import type { Request } from 'express';
import type { z } from 'zod';
import { isUser, UNENROLL_REASONS, type AuthContext } from '../../contracts';
import { ConflictError, NotFoundError, ValidationError } from '../../core/errors';
import { asyncHandler } from '../../http/middleware/error-handler';
import { requireAuth } from '../../http/middleware/authorize';
import { validate } from '../../http/middleware/validate';
import { created, ok, paginate } from '../../http/respond';
import {
  createSequence,
  deleteSequence,
  getSequence,
  listSequences,
  serializeSequence,
  serializeSequences,
  setEnabled,
  updateSequence,
} from './sequence.service';
import {
  enroll,
  getEnrollment,
  listEnrollments,
  pause,
  resume,
  sequenceStats,
  serializeEnrollment,
  serializeEnrollments,
  unenroll,
  type EnrollFailureReason,
} from './enrollment.service';
import {
  createSequenceSchema,
  enrollBodySchema,
  enrollmentIdParamSchema,
  listEnrollmentsQuerySchema,
  listSequencesQuerySchema,
  sequenceIdParamSchema,
  unenrollBodySchema,
  updateSequenceSchema,
} from './sequence.schemas';

/**
 * Full paths are declared here rather than relying on a mount prefix, so the
 * orchestrator can mount this router anywhere without the URLs shifting.
 *
 * Every route is behind `requireAuth`. A sequence is a machine that emails
 * people on a timer; an unauthenticated caller must not be able to create one,
 * enable one, or read who is enrolled.
 *
 * NOT mounted here. `app.ts` is orchestrator-owned.
 */

/** Enrollment refusals are distinguishable states, not one generic 400. */
const ENROLL_FAILURE_STATUS: Record<EnrollFailureReason, number> = {
  sequence_not_found: 404,
  lead_not_found: 404,
  no_steps: 422,
  already_enrolled: 409,
  sequence_disabled: 409,
  not_eligible: 422,
};

const ENROLL_FAILURE_MESSAGE: Record<EnrollFailureReason, string> = {
  sequence_not_found: 'No sequence with that id.',
  lead_not_found: 'No lead with that id.',
  no_steps: 'This sequence has no steps, so there is nothing to send.',
  already_enrolled: 'That lead is already enrolled in this sequence.',
  sequence_disabled: 'This sequence is disabled. Enable it before enrolling anyone.',
  not_eligible: 'That lead may not be emailed for this sequence.',
};

type Actor = { actorType: 'user' | 'api'; actorName: string; actorId: string | null };

function actorFrom(req: Request): Actor {
  const auth: AuthContext | undefined = req.auth;
  if (isUser(auth)) {
    return { actorType: 'user', actorName: auth.name || auth.email, actorId: auth.userId };
  }
  return { actorType: 'api', actorName: 'API client', actorId: null };
}

export function createSequenceRouter(): Router {
  const router = Router();

  /* ---------------------------------------------------------------- *
   * Sequences
   * ---------------------------------------------------------------- */

  router.get(
    '/sequences',
    requireAuth,
    validate(listSequencesQuerySchema, 'query'),
    asyncHandler(async (req, res) => {
      const query = req.query as unknown as z.infer<typeof listSequencesQuerySchema>;
      const result = await listSequences(query);
      ok(res, serializeSequences(result.items), paginate(result.page, result.pageSize, result.total));
    }),
  );

  router.post(
    '/sequences',
    requireAuth,
    validate(createSequenceSchema),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof createSequenceSchema>;
      const actor = actorFrom(req);
      const sequence = await createSequence({ ...body, createdBy: actor.actorId });
      created(res, serializeSequence(sequence));
    }),
  );

  router.get(
    '/sequences/:id',
    requireAuth,
    validate(sequenceIdParamSchema, 'params'),
    asyncHandler(async (req, res) => {
      const sequence = await getSequence(req.params.id ?? '');
      if (!sequence) throw new NotFoundError('No sequence with that id.');
      ok(res, serializeSequence(sequence));
    }),
  );

  router.patch(
    '/sequences/:id',
    requireAuth,
    validate(sequenceIdParamSchema, 'params'),
    validate(updateSequenceSchema),
    asyncHandler(async (req, res) => {
      const sequence = await updateSequence(req.params.id ?? '', req.body);
      if (!sequence) throw new NotFoundError('No sequence with that id.');
      ok(res, serializeSequence(sequence));
    }),
  );

  router.delete(
    '/sequences/:id',
    requireAuth,
    validate(sequenceIdParamSchema, 'params'),
    asyncHandler(async (req, res) => {
      const removed = await deleteSequence(req.params.id ?? '');
      if (!removed) throw new NotFoundError('No sequence with that id.');
      // Enrollments and the send ledger survive deliberately — see deleteSequence.
      ok(res, { id: req.params.id, deleted: true });
    }),
  );

  for (const [path, enabled] of [
    ['/sequences/:id/enable', true],
    ['/sequences/:id/disable', false],
  ] as const) {
    router.post(
      path,
      requireAuth,
      validate(sequenceIdParamSchema, 'params'),
      asyncHandler(async (req, res) => {
        const sequence = await setEnabled(req.params.id ?? '', enabled);
        if (!sequence) throw new NotFoundError('No sequence with that id.');
        ok(res, serializeSequence(sequence));
      }),
    );
  }

  router.get(
    '/sequences/:id/stats',
    requireAuth,
    validate(sequenceIdParamSchema, 'params'),
    asyncHandler(async (req, res) => {
      const id = req.params.id ?? '';
      const sequence = await getSequence(id);
      if (!sequence) throw new NotFoundError('No sequence with that id.');
      ok(res, await sequenceStats(id));
    }),
  );

  /* ---------------------------------------------------------------- *
   * Enrollment
   * ---------------------------------------------------------------- */

  router.post(
    '/sequences/:id/enroll',
    requireAuth,
    validate(sequenceIdParamSchema, 'params'),
    validate(enrollBodySchema),
    asyncHandler(async (req, res) => {
      const body = req.body as z.infer<typeof enrollBodySchema>;
      const actor = actorFrom(req);
      const result = await enroll(req.params.id ?? '', body.leadId, {
        force: body.force,
        ...actor,
        correlationId: req.requestId ?? null,
      });

      if (!result.ok) {
        const status = ENROLL_FAILURE_STATUS[result.reason];
        const message = ENROLL_FAILURE_MESSAGE[result.reason];
        const details = { reason: result.reason, ...(result.denyReason ? { denyReason: result.denyReason } : {}) };
        if (status === 404) throw new NotFoundError(message);
        if (status === 409) throw new ConflictError(message, details);
        throw new ValidationError(message, details);
      }

      created(res, serializeEnrollment(result.enrollment));
    }),
  );

  router.get(
    '/sequences/:id/enrollments',
    requireAuth,
    validate(sequenceIdParamSchema, 'params'),
    validate(listEnrollmentsQuerySchema, 'query'),
    asyncHandler(async (req, res) => {
      const query = req.query as unknown as z.infer<typeof listEnrollmentsQuerySchema>;
      const result = await listEnrollments({ ...query, sequenceId: req.params.id ?? '' });
      ok(res, serializeEnrollments(result.items), paginate(result.page, result.pageSize, result.total));
    }),
  );

  router.post(
    '/enrollments/:id/pause',
    requireAuth,
    validate(enrollmentIdParamSchema, 'params'),
    asyncHandler(async (req, res) => {
      const enrollment = await pause(req.params.id ?? '');
      if (!enrollment) throw new NotFoundError('No enrollment with that id.');
      ok(res, serializeEnrollment(enrollment));
    }),
  );

  router.post(
    '/enrollments/:id/resume',
    requireAuth,
    validate(enrollmentIdParamSchema, 'params'),
    asyncHandler(async (req, res) => {
      const enrollment = await resume(req.params.id ?? '');
      if (!enrollment) throw new NotFoundError('No enrollment with that id.');
      ok(res, serializeEnrollment(enrollment));
    }),
  );

  router.delete(
    '/enrollments/:id',
    requireAuth,
    validate(enrollmentIdParamSchema, 'params'),
    asyncHandler(async (req, res) => {
      const id = req.params.id ?? '';
      // DELETE bodies are optional in practice (and absent entirely from some
      // clients), so the reason is parsed here rather than demanded by
      // middleware that would 400 on an empty request.
      const parsed = unenrollBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        throw new ValidationError('That unenroll reason is not one of the accepted values.', {
          field: 'reason',
          accepted: UNENROLL_REASONS,
        });
      }
      const actor = actorFrom(req);

      const existing = await getEnrollment(id);
      if (!existing) throw new NotFoundError('No enrollment with that id.');

      const stopped = await unenroll(id, parsed.data.reason, { ...actor, correlationId: req.requestId ?? null });
      if (!stopped) throw new NotFoundError('No enrollment with that id.');
      ok(res, serializeEnrollment(stopped));
    }),
  );

  return router;
}

export const sequenceRouter: Router = createSequenceRouter();
