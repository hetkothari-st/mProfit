import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import { asyncHandler } from '../middleware/validate.js';
import {
  list, read, create, update, remove, suggestions,
  pendingReceipts, receiptHistory, confirmOne, skipOne, undoOne,
  pushConfig, pushSubscribe, pushUnsubscribe,
} from '../controllers/income.controller.js';

export const incomeRouter = Router();
incomeRouter.use(authenticate);

// Must be registered before /:id so "suggestions" isn't swallowed as an id.
incomeRouter.get('/suggestions', asyncHandler(suggestions));

incomeRouter.get('/receipts/pending', asyncHandler(pendingReceipts));
incomeRouter.get('/receipts/history', asyncHandler(receiptHistory));
incomeRouter.post('/receipts/:id/confirm', asyncHandler(confirmOne));
incomeRouter.post('/receipts/:id/skip', asyncHandler(skipOne));
incomeRouter.post('/receipts/:id/undo', asyncHandler(undoOne));
incomeRouter.get('/push/config', asyncHandler(pushConfig));
incomeRouter.post('/push/subscribe', asyncHandler(pushSubscribe));
incomeRouter.post('/push/unsubscribe', asyncHandler(pushUnsubscribe));
incomeRouter.get('/', asyncHandler(list));
incomeRouter.post('/', asyncHandler(create));
incomeRouter.get('/:id', asyncHandler(read));
incomeRouter.patch('/:id', asyncHandler(update));
incomeRouter.delete('/:id', asyncHandler(remove));
