import type { Request, Response } from 'express';
import { z } from 'zod';
import {
  INCOME_TYPES, listIncomes, getIncome, createIncome, updateIncome, deleteIncome, getIncomeSuggestions,
} from '../services/income/income.service.js';
import {
  listPendingReceipts, listReceiptHistory, confirmReceipt, skipReceipt, undoReceipt,
} from '../services/income/incomeReceipts.service.js';
import {
  pushPublicKey, savePushSubscription, removePushSubscription, countPushSubscriptions,
} from '../services/notifications/webPush.service.js';
import { ok } from '../lib/response.js';
import { BadRequestError, UnauthorizedError } from '../lib/errors.js';

const moneyString = z.union([
  z.string().regex(/^\d+(\.\d+)?$/, 'Expected positive decimal string'),
  z.number().nonnegative(),
]);

const baseSchema = z.object({
  type: z.enum(INCOME_TYPES).optional(),
  sourceName: z.string().min(1).max(200),
  monthlyAmount: moneyString,
  payDay: z.number().int().min(1).max(31).optional(),
  isActive: z.boolean().optional(),
  notes: z.string().max(2000).nullable().optional(),
  bankAccountId: z.string().min(1).nullable().optional(),
  startThisMonth: z.boolean().optional(),
});

const updateSchema = baseSchema.partial();

export async function suggestions(req: Request, res: Response) {
  if (!req.user) throw new UnauthorizedError();
  const type = z.enum(INCOME_TYPES).safeParse(req.query['type']);
  if (!type.success) throw new BadRequestError('Valid type query param required');
  const data = await getIncomeSuggestions(req.user.id, type.data);
  return ok(res, data);
}

export async function list(req: Request, res: Response) {
  if (!req.user) throw new UnauthorizedError();
  const data = await listIncomes(req.user.id);
  return ok(res, data);
}

export async function read(req: Request, res: Response) {
  if (!req.user) throw new UnauthorizedError();
  const data = await getIncome(req.user.id, req.params['id']!);
  return ok(res, data);
}

export async function create(req: Request, res: Response) {
  if (!req.user) throw new UnauthorizedError();
  const body = baseSchema.parse(req.body);
  const data = await createIncome(req.user.id, body);
  return ok(res, data);
}

export async function update(req: Request, res: Response) {
  if (!req.user) throw new UnauthorizedError();
  const body = updateSchema.parse(req.body);
  const data = await updateIncome(req.user.id, req.params['id']!, body);
  return ok(res, data);
}

export async function remove(req: Request, res: Response) {
  if (!req.user) throw new UnauthorizedError();
  await deleteIncome(req.user.id, req.params['id']!);
  return ok(res, { success: true });
}

// ── Monthly "did it arrive?" prompts ─────────────────────────────────────────

const confirmSchema = z.object({
  amount: moneyString.optional(),
  receivedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  bankAccountId: z.string().min(1).nullable().optional(),
});

export async function pendingReceipts(req: Request, res: Response) {
  if (!req.user) throw new UnauthorizedError();
  return ok(res, await listPendingReceipts(req.user.id));
}

export async function receiptHistory(req: Request, res: Response) {
  if (!req.user) throw new UnauthorizedError();
  return ok(res, await listReceiptHistory(req.user.id));
}

export async function confirmOne(req: Request, res: Response) {
  if (!req.user) throw new UnauthorizedError();
  const body = confirmSchema.parse(req.body ?? {});
  return ok(res, await confirmReceipt(req.user.id, req.params['id']!, body));
}

export async function skipOne(req: Request, res: Response) {
  if (!req.user) throw new UnauthorizedError();
  await skipReceipt(req.user.id, req.params['id']!);
  return ok(res, { skipped: true });
}

export async function undoOne(req: Request, res: Response) {
  if (!req.user) throw new UnauthorizedError();
  await undoReceipt(req.user.id, req.params['id']!);
  return ok(res, { undone: true });
}

// ── Web push ─────────────────────────────────────────────────────────────────

const subscribeSchema = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({ p256dh: z.string().min(1).max(500), auth: z.string().min(1).max(500) }),
});

export async function pushConfig(req: Request, res: Response) {
  if (!req.user) throw new UnauthorizedError();
  return ok(res, { publicKey: pushPublicKey(), subscribed: (await countPushSubscriptions(req.user.id)) > 0 });
}

export async function pushSubscribe(req: Request, res: Response) {
  if (!req.user) throw new UnauthorizedError();
  const body = subscribeSchema.parse(req.body);
  await savePushSubscription(req.user.id, body, req.get('user-agent')?.slice(0, 300) ?? null);
  return ok(res, { subscribed: true });
}

export async function pushUnsubscribe(req: Request, res: Response) {
  if (!req.user) throw new UnauthorizedError();
  const body = z.object({ endpoint: z.string().url().max(2000) }).parse(req.body);
  await removePushSubscription(req.user.id, body.endpoint);
  return ok(res, { subscribed: false });
}
