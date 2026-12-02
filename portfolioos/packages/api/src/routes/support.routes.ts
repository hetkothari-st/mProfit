import { Router } from 'express';
import { authenticate, requireRole } from '../middleware/authenticate.js';
import { asyncHandler } from '../middleware/validate.js';
import { requireSecondFactor } from '../lib/professionalMfa.js';
import {
  addMyMessageHandler,
  adminGetHandler,
  adminListHandler,
  adminPatchHandler,
  adminReplyHandler,
  createTicketHandler,
  getMyThreadHandler,
  listMyTicketsHandler,
  myUnreadHandler,
  reopenMyHandler,
  resolveMyHandler,
} from '../controllers/support.controller.js';

/** /api/support: any signed-in user sends a request, follows the conversation, and can mark it resolved. */
export const supportRouter = Router();
supportRouter.use(authenticate);
supportRouter.post('/tickets', asyncHandler(createTicketHandler));
supportRouter.get('/tickets', asyncHandler(listMyTicketsHandler));
supportRouter.get('/unread', asyncHandler(myUnreadHandler));
supportRouter.get('/tickets/:id', asyncHandler(getMyThreadHandler));
supportRouter.post('/tickets/:id/messages', asyncHandler(addMyMessageHandler));
supportRouter.post('/tickets/:id/resolve', asyncHandler(resolveMyHandler));
supportRouter.post('/tickets/:id/reopen', asyncHandler(reopenMyHandler));

/**
 * /api/admin/support: the team's view across users. Gated structurally (router.use), like the other admin
 * tools: ADMIN role, then a session signed in with a second factor.
 */
export const adminSupportRouter = Router();
adminSupportRouter.use(authenticate, requireRole('ADMIN'), requireSecondFactor('admin tools'));
adminSupportRouter.get('/tickets', asyncHandler(adminListHandler));
adminSupportRouter.get('/tickets/:id', asyncHandler(adminGetHandler));
adminSupportRouter.patch('/tickets/:id', asyncHandler(adminPatchHandler));
adminSupportRouter.post('/tickets/:id/messages', asyncHandler(adminReplyHandler));
