/**
 * Monthly "did your salary arrive?" prompt for SALARY and RENTAL income.
 *
 * Each month, once the pay day has passed, a PENDING IncomeReceipt exists for
 * every active salary/rent entry. The user answers in a popup (or from the push
 * notification, which opens it):
 *   - Yes      → a cash flow (INFLOW), a bank balance bump, and a Receipt
 *                voucher (bank debit, income credit) are created together.
 *   - Not yet  → nothing changes; the popup comes back next visit.
 *   - Skip     → this month is closed without recording anything.
 * "Undo" reverses a Yes.
 *
 * Prompts start the month after the entry is created (Income.promptsFrom) and
 * never reach back more than one month, so nobody gets a backlog.
 */

import { Decimal } from 'decimal.js';
import { Prisma, type IncomeType } from '@prisma/client';
import { prisma, runInTransaction } from '../../lib/prisma.js';
import { BadRequestError, NotFoundError } from '../../lib/errors.js';
import { istCalendarDate, serializeMoney, formatINR } from '@everypaisa/shared';
import { ensureDefaultAccounts } from '../accounting/accounting.service.js';
import { applyEventToBalance } from '../banking/bankAccounts.service.js';
import { resolveRentalPortfolioId } from '../rental/rentalLedger.service.js';
import { sendPushToUser } from '../notifications/webPush.service.js';

export const PROMPTED_INCOME_TYPES = ['SALARY', 'RENTAL'] as const satisfies readonly IncomeType[];

// ── Pure date math (exported for tests) ──────────────────────────────────────

/** "YYYY-MM" of a calendar date string "YYYY-MM-DD". */
export function monthOf(day: string): string {
  return day.slice(0, 7);
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
}

/** Pay day clamped to the month's length (day 31 in April is the 30th). */
export function dueDateFor(month: string, payDay: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${String(Math.min(payDay, last)).padStart(2, '0')}`;
}

/**
 * Months that should have a prompt as of `today`: from the later of the
 * entry's first prompt month and last month, up to this month, keeping only
 * those whose pay day has passed.
 */
export function monthsDue(promptsFrom: string | null, payDay: number, today: string): string[] {
  const thisMonth = monthOf(today);
  const floor = addMonths(thisMonth, -1);
  const start = promptsFrom && monthOf(promptsFrom) > floor ? monthOf(promptsFrom) : floor;
  const out: string[] = [];
  for (let m = start; m <= thisMonth; m = addMonths(m, 1)) {
    if (dueDateFor(m, payDay) <= today) out.push(m);
  }
  return out;
}

/** First day of the month `day` falls in. */
export function firstOfMonth(day: string): string {
  return `${monthOf(day)}-01`;
}

/** First day of the month after `day`. */
export function firstOfNextMonth(day: string): string {
  return `${addMonths(monthOf(day), 1)}-01`;
}

// ── Reads ────────────────────────────────────────────────────────────────────

const ZERO = new Decimal(0);
const d = (v: { toString(): string } | null | undefined) => (v == null ? ZERO : new Decimal(v.toString()));
const dayOf = (v: Date) => v.toISOString().slice(0, 10);

type ReceiptRow = Prisma.IncomeReceiptGetPayload<{
  include: { income: { select: { sourceName: true; type: true; bankAccountId: true; payDay: true } } };
}>;

function serialize(r: ReceiptRow) {
  return {
    id: r.id,
    incomeId: r.incomeId,
    sourceName: r.income.sourceName,
    type: r.income.type,
    forMonth: r.forMonth,
    dueDate: dayOf(r.dueDate),
    expectedAmount: serializeMoney(d(r.expectedAmount)),
    receivedAmount: r.receivedAmount ? serializeMoney(d(r.receivedAmount)) : null,
    receivedOn: r.receivedOn ? dayOf(r.receivedOn) : null,
    status: r.status,
    bankAccountId: r.bankAccountId ?? r.income.bankAccountId ?? null,
  };
}

const receiptInclude = {
  income: { select: { sourceName: true, type: true, bankAccountId: true, payDay: true } },
} as const;

/**
 * Types that get the prompt for this user. Rent is left out for anyone with an
 * active tenancy in the Rental module: that module already records each rent
 * payment as a cash flow, so a second prompt here would count it twice.
 */
async function promptedTypesFor(userId: string): Promise<IncomeType[]> {
  const tenancy = await prisma.tenancy.findFirst({
    where: { isActive: true, property: { userId, isActive: true } },
    select: { id: true },
  });
  return tenancy ? ['SALARY'] : [...PROMPTED_INCOME_TYPES];
}

/** Create any prompts that have come due and return nothing; safe to call often. */
export async function ensureDueReceipts(userId: string, now: Date = new Date()): Promise<number> {
  const today = istCalendarDate(now);
  const incomes = await prisma.income.findMany({
    where: { userId, isActive: true, type: { in: await promptedTypesFor(userId) } },
    select: { id: true, payDay: true, monthlyAmount: true, promptsFrom: true },
  });
  let created = 0;
  for (const inc of incomes) {
    const months = monthsDue(inc.promptsFrom ? dayOf(inc.promptsFrom) : null, inc.payDay, today);
    if (months.length === 0) continue;
    const res = await prisma.incomeReceipt.createMany({
      data: months.map((m) => ({
        userId,
        incomeId: inc.id,
        forMonth: m,
        dueDate: new Date(`${dueDateFor(m, inc.payDay)}T00:00:00Z`),
        expectedAmount: inc.monthlyAmount,
      })),
      skipDuplicates: true,
    });
    created += res.count;
  }
  return created;
}

/**
 * What the popup shows: every unanswered prompt, oldest first.
 *
 * Also announces any prompt that has not been announced yet (alert + push), so
 * one that comes due while the person is using the app, or is switched on
 * mid-month, does not wait for the next 09:00 run. Each prompt is announced
 * once (notifiedAt).
 */
export async function listPendingReceipts(userId: string) {
  await notifyPendingReceipts(userId);
  const types = await promptedTypesFor(userId);
  const rows = await prisma.incomeReceipt.findMany({
    where: { userId, status: 'PENDING', income: { isActive: true, type: { in: types } } },
    include: receiptInclude,
    orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
  });
  return rows.map(serialize);
}

/** Answered prompts for the Income page history. */
export async function listReceiptHistory(userId: string, limit = 24) {
  const rows = await prisma.incomeReceipt.findMany({
    where: { userId, status: { in: ['RECEIVED', 'SKIPPED'] } },
    include: receiptInclude,
    orderBy: [{ dueDate: 'desc' }],
    take: Math.min(limit, 100),
  });
  return rows.map(serialize);
}

// ── Answers ──────────────────────────────────────────────────────────────────

async function getOwned(userId: string, id: string): Promise<ReceiptRow> {
  const row = await prisma.incomeReceipt.findFirst({ where: { id, userId }, include: receiptInclude });
  if (!row) throw new NotFoundError('Prompt not found');
  return row;
}

async function resolveAlert(alertId: string | null): Promise<void> {
  if (!alertId) return;
  await prisma.alert.updateMany({ where: { id: alertId }, data: { isActive: false, isRead: true } });
}

export interface ConfirmInput {
  amount?: string | number;
  /** "YYYY-MM-DD"; defaults to the due date, or today if the due date is in the future. */
  receivedOn?: string;
  bankAccountId?: string | null;
}

export async function confirmReceipt(userId: string, id: string, input: ConfirmInput = {}) {
  const row = await getOwned(userId, id);
  if (row.status !== 'PENDING') throw new BadRequestError('This one was already answered');

  const amount = input.amount != null ? new Decimal(input.amount) : d(row.expectedAmount);
  if (!amount.isFinite() || amount.lessThanOrEqualTo(0)) throw new BadRequestError('Amount must be more than zero');

  const today = istCalendarDate(new Date());
  const receivedOn = input.receivedOn ?? (dayOf(row.dueDate) <= today ? dayOf(row.dueDate) : today);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(receivedOn) || Number.isNaN(Date.parse(receivedOn))) {
    throw new BadRequestError('Received date is not a valid date');
  }
  if (receivedOn > today) throw new BadRequestError('Received date cannot be in the future');

  let bankAccountId = input.bankAccountId === undefined ? (row.income.bankAccountId ?? null) : input.bankAccountId;
  if (bankAccountId) {
    const acct = await prisma.bankAccount.findFirst({ where: { id: bankAccountId, userId }, select: { id: true } });
    if (!acct) throw new BadRequestError('That bank account was not found');
    bankAccountId = acct.id;
  }

  const portfolioId = await resolveRentalPortfolioId(userId, null);
  await ensureDefaultAccounts(userId);
  const incomeCode = row.income.type === 'RENTAL' ? '4005' : '4009';
  const [bank, incomeAcct] = await Promise.all([
    prisma.account.findFirst({ where: { userId, code: '1001' }, select: { id: true } }),
    prisma.account.findFirst({ where: { userId, code: incomeCode }, select: { id: true } }),
  ]);

  const label = row.income.type === 'RENTAL' ? 'Rent received' : 'Salary received';
  const description = `${label} — ${row.income.sourceName} (${row.forMonth})`;
  const date = new Date(`${receivedOn}T00:00:00Z`);
  const amountStr = amount.toFixed(2);

  const result = await runInTransaction(async (tx) => {
    let cashFlowId: string | null = null;
    if (portfolioId) {
      const cf = await tx.cashFlow.create({
        data: { portfolioId, date, type: 'INFLOW', amount: amountStr, description, bankAccountId },
        select: { id: true },
      });
      cashFlowId = cf.id;
    }
    let voucherId: string | null = null;
    if (bank && incomeAcct) {
      const v = await tx.voucher.create({
        data: {
          userId,
          type: 'RECEIPT',
          voucherNo: `AUTO-INC-${row.id}`,
          date,
          narration: description,
          isAutoGenerated: true,
          entries: { create: [{ debitAccountId: bank.id, creditAccountId: incomeAcct.id, amount: amountStr, narration: description }] },
        },
        select: { id: true },
      });
      voucherId = v.id;
    }
    await tx.incomeReceipt.update({
      where: { id: row.id },
      data: { status: 'RECEIVED', receivedAmount: amountStr, receivedOn: date, bankAccountId, cashFlowId, voucherId },
    });
    return { cashFlowId, voucherId };
  });

  if (bankAccountId) {
    await applyEventToBalance(userId, bankAccountId, amountStr, 'INFLOW', date, null);
  }
  await resolveAlert(row.alertId);
  return { id: row.id, ...result, receivedAmount: serializeMoney(amount), receivedOn };
}

export async function skipReceipt(userId: string, id: string) {
  const row = await getOwned(userId, id);
  if (row.status !== 'PENDING') throw new BadRequestError('This one was already answered');
  await prisma.incomeReceipt.update({ where: { id }, data: { status: 'SKIPPED' } });
  await resolveAlert(row.alertId);
}

/** Reverse a "Yes": drop the cash flow and voucher, take the money back off the account, ask again. */
export async function undoReceipt(userId: string, id: string) {
  const row = await getOwned(userId, id);
  if (row.status !== 'RECEIVED') throw new BadRequestError('Only a received entry can be undone');
  await runInTransaction(async (tx) => {
    if (row.cashFlowId) await tx.cashFlow.deleteMany({ where: { id: row.cashFlowId } });
    if (row.voucherId) await tx.voucher.deleteMany({ where: { id: row.voucherId, userId } });
    await tx.incomeReceipt.update({
      where: { id },
      data: { status: 'PENDING', receivedAmount: null, receivedOn: null, cashFlowId: null, voucherId: null },
    });
  });
  if (row.bankAccountId && row.receivedAmount) {
    await applyEventToBalance(userId, row.bankAccountId, d(row.receivedAmount).toFixed(2), 'OUTFLOW', new Date(), null);
  }
}

// ── Notifying ────────────────────────────────────────────────────────────────

/**
 * Raise the in-app alert and the push for prompts that have not been announced
 * yet. Runs from the daily job, so the notification lands the morning a
 * salary day passes.
 */
export async function notifyPendingReceipts(userId: string): Promise<number> {
  await ensureDueReceipts(userId);
  const types = await promptedTypesFor(userId);
  const rows = await prisma.incomeReceipt.findMany({
    where: { userId, status: 'PENDING', notifiedAt: null, income: { isActive: true, type: { in: types } } },
    include: receiptInclude,
  });
  let n = 0;
  for (const r of rows) {
    const isRent = r.income.type === 'RENTAL';
    const title = isRent ? `Rent received from ${r.income.sourceName}?` : `Salary received from ${r.income.sourceName}?`;
    const body = `${formatINR(d(r.expectedAmount).toString())} was due on ${dayOf(r.dueDate)}. Tap to confirm.`;
    const alert = await prisma.alert.create({
      data: {
        userId,
        type: 'CUSTOM',
        title,
        description: body,
        triggerDate: r.dueDate,
        metadata: { kind: 'income_receipt', receiptId: r.id, link: '/income' },
      },
      select: { id: true },
    });
    await sendPushToUser(userId, { title, body, url: `/income?receipt=${r.id}`, tag: `income-${r.id}` });
    await prisma.incomeReceipt.update({ where: { id: r.id }, data: { notifiedAt: new Date(), alertId: alert.id } });
    n++;
  }
  return n;
}
