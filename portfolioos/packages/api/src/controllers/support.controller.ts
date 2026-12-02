import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  SUPPORT_MESSAGE_MAX,
  SUPPORT_MESSAGE_MIN,
  SUPPORT_REPLY_MAX,
  SUPPORT_REPLY_MIN,
  SUPPORT_STATUSES,
  SUPPORT_SUBJECT_MAX,
  SUPPORT_SUBJECT_MIN,
  SUPPORT_TOPICS,
} from '@everypaisa/shared';
import { created, ok } from '../lib/response.js';
import { UnauthorizedError } from '../lib/errors.js';
import {
  addUserMessage,
  adminGetThread,
  adminListTickets,
  adminReply,
  adminUpdateTicket,
  countMyUnread,
  createTicket,
  getMyThread,
  listMyTickets,
  setMyResolved,
} from '../services/support/support.service.js';

const createBody = z.object({
  topic: z.enum(SUPPORT_TOPICS),
  subject: z.string().trim().min(SUPPORT_SUBJECT_MIN, 'Add a short subject').max(SUPPORT_SUBJECT_MAX),
  message: z
    .string()
    .trim()
    .min(SUPPORT_MESSAGE_MIN, 'Tell us a little more so we can help')
    .max(SUPPORT_MESSAGE_MAX),
  pagePath: z.string().max(200).optional(),
});

const replyBody = z.object({
  body: z.string().trim().min(SUPPORT_REPLY_MIN, 'Write a message first').max(SUPPORT_REPLY_MAX),
});

function userId(req: Request): string {
  if (!req.user) throw new UnauthorizedError();
  return req.user.id;
}

/** POST /api/support/tickets */
export async function createTicketHandler(req: Request, res: Response): Promise<void> {
  const body = createBody.parse(req.body);
  created(res, await createTicket(userId(req), body));
}

/** GET /api/support/tickets: the caller's own requests, newest activity first. */
export async function listMyTicketsHandler(req: Request, res: Response): Promise<void> {
  ok(res, await listMyTickets(userId(req)));
}

/** GET /api/support/unread: how many conversations have a reply the caller has not opened. */
export async function myUnreadHandler(req: Request, res: Response): Promise<void> {
  ok(res, { unread: await countMyUnread(userId(req)) });
}

/** GET /api/support/tickets/:id: the conversation. Opening it marks the team's replies as read. */
export async function getMyThreadHandler(req: Request, res: Response): Promise<void> {
  ok(res, await getMyThread(userId(req), req.params.id!));
}

/** POST /api/support/tickets/:id/messages */
export async function addMyMessageHandler(req: Request, res: Response): Promise<void> {
  const { body } = replyBody.parse(req.body);
  created(res, await addUserMessage(userId(req), req.params.id!, body));
}

/** POST /api/support/tickets/:id/resolve and /reopen */
export async function resolveMyHandler(req: Request, res: Response): Promise<void> {
  ok(res, await setMyResolved(userId(req), req.params.id!, true));
}
export async function reopenMyHandler(req: Request, res: Response): Promise<void> {
  ok(res, await setMyResolved(userId(req), req.params.id!, false));
}

const adminListQuery = z.object({ status: z.enum(SUPPORT_STATUSES).optional() });
const adminPatchBody = z
  .object({
    status: z.enum(SUPPORT_STATUSES).optional(),
    adminNote: z.string().max(2000).nullable().optional(),
  })
  .refine((b) => b.status !== undefined || b.adminNote !== undefined, 'Nothing to update');
const adminReplyBody = replyBody.extend({ resolve: z.boolean().optional() });

/** GET /api/admin/support/tickets */
export async function adminListHandler(req: Request, res: Response): Promise<void> {
  const q = adminListQuery.parse(req.query);
  ok(res, await adminListTickets(q));
}

/** GET /api/admin/support/tickets/:id */
export async function adminGetHandler(req: Request, res: Response): Promise<void> {
  ok(res, await adminGetThread(req.params.id!));
}

/** PATCH /api/admin/support/tickets/:id */
export async function adminPatchHandler(req: Request, res: Response): Promise<void> {
  const patch = adminPatchBody.parse(req.body);
  ok(res, await adminUpdateTicket(req.params.id!, patch));
}

/** POST /api/admin/support/tickets/:id/messages: reply to the user (shown in the app and emailed). */
export async function adminReplyHandler(req: Request, res: Response): Promise<void> {
  const { body, resolve } = adminReplyBody.parse(req.body);
  created(res, await adminReply(req.params.id!, body, { resolve }));
}
