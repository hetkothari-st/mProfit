import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import { asyncHandler } from '../middleware/validate.js';
import { bulkShareHandler, getShareHandler, listMySharesHandler, putShareHandler } from '../controllers/itemShares.controller.js';

/**
 * Per-item family privacy. The plan check lives in the service, not as route middleware:
 * turning privacy OFF must never be blocked (a lapsed plan cannot trap anything private),
 * and turning it ON is judged on the caller's plan or the family payer's plan.
 */
export const itemSharesRouter = Router();
itemSharesRouter.use(authenticate);

itemSharesRouter.get('/mine', asyncHandler(listMySharesHandler));
itemSharesRouter.get('/:entityType/:entityId', asyncHandler(getShareHandler));
itemSharesRouter.put('/:entityType/:entityId', asyncHandler(putShareHandler));
itemSharesRouter.post('/bulk', asyncHandler(bulkShareHandler));
