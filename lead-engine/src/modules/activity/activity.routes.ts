import { Router, type NextFunction, type Request, type Response } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import { validate } from '../../http/middleware/validate';
import { ok, paginate } from '../../http/respond';
import { serializeActivities } from './activity.serialize';
import { timeline } from './activity.service';

/**
 * Full paths are declared here rather than relying on a mount prefix, so the
 * orchestrator can `app.use(activityRouter)` without the route's URL depending
 * on where it was mounted.
 */
export const activityRouter: Router = Router();

const paramsSchema = z.object({
  leadId: z.string().refine((value) => Types.ObjectId.isValid(value), 'Must be a valid lead id.'),
});

const querySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

/** Express 4 does not catch rejected promises from handlers; this forwards them. */
function asyncHandler(
  handler: (req: Request, res: Response) => Promise<unknown>,
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    handler(req, res).catch(next);
  };
}

activityRouter.get(
  '/leads/:leadId/activity',
  validate(paramsSchema, 'params'),
  validate(querySchema, 'query'),
  asyncHandler(async (req, res) => {
    const { leadId } = req.params as z.infer<typeof paramsSchema>;
    const { page, pageSize } = req.query as unknown as z.infer<typeof querySchema>;

    const result = await timeline(leadId, { page, pageSize });

    return ok(res, serializeActivities(result.items), paginate(result.page, result.pageSize, result.total));
  }),
);
