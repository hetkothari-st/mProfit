/**
 * Per-item family privacy, phase 3: bank accounts (option B, per-item-sharing-spec.md section 15).
 * DB-backed, RLS-live.
 *
 * Hiding a bank account from a viewer also hides the owner's CASH holdings and transactions from that
 * viewer, because a statement import mirrors accounts as CASH rows keyed by bank name, not by account.
 *
 * Household: A (OWNER, pays PRO_ADVISOR), B (CONTRIBUTOR, owns the accounts and the cash), C and D
 * (VIEWERs). Every assertion is made from a named viewer's side.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Request } from 'express';
import { AssetClass } from '@prisma/client';
import { prisma } from '../../src/lib/prisma.js';
import { runAsSystem } from '../../src/lib/requestContext.js';
import { ForbiddenError, NotFoundError } from '../../src/lib/errors.js';
import { getDashboardNetWorthForScope } from '../../src/services/analytics/dashboard.service.js';
import { getFamilyMemberDetail } from '../../src/services/family/familyAggregate.service.js';
import { getHiddenItems, listMyItemShares, setItemAudience } from '../../src/services/family/itemShare.service.js';
import { deleteAccount } from '../../src/services/banking/bankAccounts.service.js';
import { getAssetAllocation, getCashFlows, getPortfolioHoldings, getPortfolioSummary, listPortfoliosForScope } from '../../src/services/holdings/portfolio.service.js';
import { listTransactions } from '../../src/services/holdings/transaction.service.js';
import { resolveReportSubjects } from '../../src/services/reports/reportSubjects.js';
import { CONNECTOR_TOOLS } from '../../src/services/mcp/tools/index.js';
import type { ToolContext } from '../../src/services/mcp/tools/types.js';
import { createTestScope, type TestScope } from '../helpers/db.js';

const TIMEOUT = 120_000;

let a: TestScope; let b: TestScope; let c: TestScope; let d: TestScope;
let familyId: string;
let acc1: string; let acc2: string;

// B's money: acc1 50,000 + acc2 70,000 in banks; 90,000 of CASH mirrored from a statement; a 100,000 FD.
const mkAccount = (bankName: string, last4: string, balance: string) => runAsSystem(() => prisma.bankAccount.create({
  data: { userId: b.userId, bankName, accountType: 'SAVINGS', accountHolder: 'B', last4, currentBalance: balance, status: 'ACTIVE' },
})).then((x) => x.id);

const dash = async (viewer: TestScope) =>
  viewer.runAs(() => getDashboardNetWorthForScope(viewer.userId, { familyId }));
const bankSeenBy = async (viewer: TestScope) => {
  const r = await dash(viewer);
  return { count: r.bankAccounts.count, value: Number(r.bankAccounts.totalValue), invested: Number(r.portfolio.currentValue) };
};
const req = (callerId: string, query: Record<string, string>) =>
  ({ user: { id: callerId }, query, header: (n: string) => (n.toLowerCase() === 'x-viewing-as-family' ? familyId : undefined) }) as unknown as Request;

beforeAll(async () => {
  a = await createTestScope('bk-a'); b = await createTestScope('bk-b'); c = await createTestScope('bk-c'); d = await createTestScope('bk-d');
  ({ familyId } = await runAsSystem(async () => {
    await prisma.user.update({ where: { id: a.userId }, data: { plan: 'PRO_ADVISOR', planExpiresAt: null } });
    const f = await prisma.family.create({ data: { name: 'Bank Privacy Family', createdById: a.userId } });
    const all = { visibleAssetClasses: Object.values(AssetClass) as never, visibleCategories: ['VEHICLE', 'RENTAL', 'INSURANCE', 'LOAN', 'CREDIT_CARD', 'BANK_ACCOUNT', 'OWNED_PROPERTY', 'GOAL'] };
    await prisma.familyMember.create({ data: { familyId: f.id, userId: a.userId, role: 'OWNER', status: 'ACTIVE' } });
    for (const [s, role] of [[b, 'CONTRIBUTOR'], [c, 'VIEWER'], [d, 'VIEWER']] as const) {
      await prisma.familyMember.create({ data: { familyId: f.id, userId: s.userId, role, status: 'ACTIVE', ...all } });
    }
    return { familyId: f.id };
  }));
  acc1 = await mkAccount('Alpha Bank', '1111', '50000');
  acc2 = await mkAccount('Beta Bank', '2222', '70000');
  await runAsSystem(async () => {
    const base = { portfolioId: b.portfolioId, tradeDate: new Date('2025-01-01'), quantity: '1' };
    await prisma.transaction.create({ data: { ...base, assetClass: 'CASH', transactionType: 'DEPOSIT', assetName: 'Alpha Bank (xxxx1111)', assetKey: 'name:alpha-bank-1111', price: '90000', grossAmount: '90000', netAmount: '90000' } });
    await prisma.transaction.create({ data: { ...base, assetClass: 'FIXED_DEPOSIT', transactionType: 'DEPOSIT', assetName: 'Some FD', assetKey: 'name:some-fd', price: '100000', grossAmount: '100000', netAmount: '100000' } });
    await prisma.holdingProjection.create({ data: { portfolioId: b.portfolioId, assetKey: 'name:alpha-bank-1111', assetClass: 'CASH', assetName: 'Alpha Bank (xxxx1111)', quantity: '1', avgCostPrice: '90000', totalCost: '90000', sourceTxCount: 1 } });
    await prisma.holdingProjection.create({ data: { portfolioId: b.portfolioId, assetKey: 'name:some-fd', assetClass: 'FIXED_DEPOSIT', assetName: 'Some FD', quantity: '1', avgCostPrice: '100000', totalCost: '100000', sourceTxCount: 1 } });
    await prisma.cashFlow.create({ data: { portfolioId: b.portfolioId, date: new Date('2025-01-02'), type: 'INFLOW', amount: '5000', description: 'to Alpha', bankAccountId: acc1 } });
    await prisma.cashFlow.create({ data: { portfolioId: b.portfolioId, date: new Date('2025-01-03'), type: 'INFLOW', amount: '7000', description: 'unattributed' } });
  });
}, TIMEOUT);

afterAll(async () => {
  await runAsSystem(async () => {
    await prisma.cashFlow.deleteMany({ where: { portfolioId: b.portfolioId } });
    await prisma.holdingProjection.deleteMany({ where: { portfolioId: b.portfolioId } });
    await prisma.transaction.deleteMany({ where: { portfolioId: b.portfolioId } });
    await prisma.bankAccount.deleteMany({ where: { userId: b.userId } });
    await prisma.itemShare.deleteMany({ where: { userId: { in: [a.userId, b.userId, c.userId, d.userId] } } });
    await prisma.familyMember.deleteMany({ where: { familyId } });
    await prisma.family.deleteMany({ where: { id: familyId } });
  });
  for (const s of [a, b, c, d]) await s.cleanup();
}, TIMEOUT);

describe('bank accounts and cash are shared until restricted', () => {
  it('baseline: every viewer sees both accounts and the cash', async () => {
    for (const v of [a, c, d]) {
      expect(await bankSeenBy(v)).toEqual({ count: 2, value: 120000, invested: 190000 });
    }
  }, TIMEOUT);
});

describe('ONLY_ME on one account: the account and ALL of that owner\'s cash leave every other view', () => {
  it('only the owner of an account can restrict it', async () => {
    await expect(setItemAudience(a.userId, 'PRO_ADVISOR', 'BANK_ACCOUNT', acc1, 'ONLY_ME')).rejects.toBeInstanceOf(NotFoundError);
    expect(await listMyItemShares(b.userId)).toEqual([]);
  }, TIMEOUT);

  it('net worth: account gone, cash gone, the shared account and the FD stay', async () => {
    await setItemAudience(b.userId, 'FREE', 'BANK_ACCOUNT', acc1, 'ONLY_ME'); // B is on FREE; A pays PRO_ADVISOR
    for (const v of [a, c, d]) {
      expect(await bankSeenBy(v)).toEqual({ count: 1, value: 70000, invested: 100000 });
    }
    expect(await getHiddenItems(b.userId, a.userId)).toEqual({ BANK_ACCOUNT: [acc1] });
  }, TIMEOUT);

  it('the owner still sees everything of their own', async () => {
    expect(await bankSeenBy(b)).toEqual({ count: 2, value: 120000, invested: 190000 });
  }, TIMEOUT);

  it('holdings of the portfolio, by id: no CASH row, FD still there', async () => {
    const asA = await a.runAs(() => getPortfolioHoldings(a.userId, b.portfolioId));
    expect(asA.map((h) => h.assetClass)).toEqual(['FIXED_DEPOSIT']);
    const asB = await b.runAs(() => getPortfolioHoldings(b.userId, b.portfolioId));
    expect(asB.map((h) => h.assetClass).sort()).toEqual(['CASH', 'FIXED_DEPOSIT']);
  }, TIMEOUT);

  it('allocation and summary leave cash out, and the rate that folds cash in is withheld', async () => {
    // By id, only the family OWNER can open a peer's personal portfolio today (a VIEWER is refused before any of this).
    const alloc = await a.runAs(() => getAssetAllocation(a.userId, b.portfolioId));
    expect(alloc.map((x) => x.assetClass)).toEqual(['FIXED_DEPOSIT']);
    const sumA = await a.runAs(() => getPortfolioSummary(a.userId, b.portfolioId));
    expect(Number(sumA.currentValue)).toBe(100000);
    expect(sumA.holdingCount).toBe(1);
    expect(sumA.xirr).toBeNull();
    const sumB = await b.runAs(() => getPortfolioSummary(b.userId, b.portfolioId));
    expect(Number(sumB.currentValue)).toBe(190000); // not served from a cache entry made for another viewer
    expect(sumB.holdingCount).toBe(2);
  }, TIMEOUT);

  it('the portfolio list: value and counts leave cash out', async () => {
    const row = async (v: TestScope) =>
      (await v.runAs(() => listPortfoliosForScope(v.userId, familyId))).find((p) => p.id === b.portfolioId)!;
    const asD = await row(d);
    expect(Number(asD.currentValue)).toBe(100000);
    expect(asD.holdingCount).toBe(1);
    expect(asD.transactionCount).toBe(1);
    const asB = await row(b);
    expect(Number(asB.currentValue)).toBe(190000);
    expect(asB.transactionCount).toBe(2);
  }, TIMEOUT);

  it('transactions: no CASH statement line, even when asked for CASH by name', async () => {
    const asA = await a.runAs(() => listTransactions(a.userId, {} as never, familyId));
    expect(asA.items.map((t) => t.assetClass)).toEqual(['FIXED_DEPOSIT']);
    const asked = await a.runAs(() => listTransactions(a.userId, { assetClass: 'CASH' } as never, familyId));
    expect(asked.items).toEqual([]);
    const asB = await b.runAs(() => listTransactions(b.userId, {} as never, familyId));
    expect(asB.items.map((t) => t.assetClass).sort()).toEqual(['CASH', 'FIXED_DEPOSIT']);
  }, TIMEOUT);

  it('cash flows booked against an account are hidden with it', async () => {
    const asA = await a.runAs(() => getCashFlows(a.userId, b.portfolioId));
    expect(asA.map((f) => f.description)).toEqual(['unattributed']);
    const asB = await b.runAs(() => getCashFlows(b.userId, b.portfolioId));
    expect(asB).toHaveLength(2);
  }, TIMEOUT);

  it('the member page: holdings leave cash out and the slice counts as restricted', async () => {
    const detail = await a.runAs(() => getFamilyMemberDetail(a.userId, familyId, b.userId));
    expect(detail.holdings.map((h) => h.assetClass)).toEqual(['FIXED_DEPOSIT']);
    expect(detail.assetClassesRestricted).toBe(true);
  }, TIMEOUT);

  it('reports: the member is withheld from a viewer who cannot see everything', async () => {
    const forA = await a.runAs(() => resolveReportSubjects(req(a.userId, { subject: 'family' })));
    expect(forA.subjects.map((s) => s.userId)).not.toContain(b.userId);
    await expect(a.runAs(() => resolveReportSubjects(req(a.userId, { subject: b.userId })))).rejects.toBeInstanceOf(ForbiddenError);
  }, TIMEOUT);

  it('the AI connector: the account is not listed, cash is not in holdings', async () => {
    const hiddenItems = await getHiddenItems(b.userId, a.userId);
    const ctx = { userId: b.userId, grantId: 'g', areas: [], planOk: true, now: new Date(), hiddenItems } as unknown as ToolContext;
    const tool = (name: string) => CONNECTOR_TOOLS.find((t) => t.name === name)!;
    const banks = await b.runAs(() => tool('list_bank_accounts').run(ctx, {} as never));
    expect((banks.data.accounts as Array<{ account: string }>).map((x) => x.account)).toEqual(['XXXX2222']);
    const held = await b.runAs(() => tool('list_holdings').run(ctx, {} as never));
    expect((held.data.holdings as Array<{ assetClass: string }>).map((h) => h.assetClass)).toEqual(['FIXED_DEPOSIT']);
    const own = { ...ctx, hiddenItems: undefined } as ToolContext; // the owner asking about themselves
    const heldOwn = await b.runAs(() => tool('list_holdings').run(own, {} as never));
    expect((heldOwn.data.holdings as Array<{ assetClass: string }>).map((h) => h.assetClass).sort()).toEqual(['CASH', 'FIXED_DEPOSIT']);
  }, TIMEOUT);
});

describe('SPECIFIC people: depends on who is looking', () => {
  it('shared with C only: C sees the account and the cash, the OWNER and D do not', async () => {
    await setItemAudience(b.userId, 'FREE', 'BANK_ACCOUNT', acc1, 'SPECIFIC', [c.userId]);
    expect(await bankSeenBy(c)).toEqual({ count: 2, value: 120000, invested: 190000 });
    expect(await bankSeenBy(a)).toEqual({ count: 1, value: 70000, invested: 100000 });
    expect(await bankSeenBy(d)).toEqual({ count: 1, value: 70000, invested: 100000 });
    const txC = await c.runAs(() => listTransactions(c.userId, {} as never, familyId));
    expect(txC.items.map((t) => t.assetClass).sort()).toEqual(['CASH', 'FIXED_DEPOSIT']);
    const txD = await d.runAs(() => listTransactions(d.userId, {} as never, familyId));
    expect(txD.items.map((t) => t.assetClass)).toEqual(['FIXED_DEPOSIT']);
    const listC = (await c.runAs(() => listPortfoliosForScope(c.userId, familyId))).find((p) => p.id === b.portfolioId)!;
    expect(Number(listC.currentValue)).toBe(190000);
    const listD = (await d.runAs(() => listPortfoliosForScope(d.userId, familyId))).find((p) => p.id === b.portfolioId)!;
    expect(Number(listD.currentValue)).toBe(100000);
    // Granted to the OWNER instead: opening the portfolio by id then shows the cash.
    await setItemAudience(b.userId, 'FREE', 'BANK_ACCOUNT', acc1, 'SPECIFIC', [a.userId]);
    const holdingsA = await a.runAs(() => getPortfolioHoldings(a.userId, b.portfolioId));
    expect(holdingsA.map((h) => h.assetClass).sort()).toEqual(['CASH', 'FIXED_DEPOSIT']);
  }, TIMEOUT);
});

describe('cash stays hidden while ANY account is restricted, and comes back when none is', () => {
  it('a second restricted account changes nothing; opening one of two keeps cash hidden', async () => {
    await setItemAudience(b.userId, 'FREE', 'BANK_ACCOUNT', acc1, 'ONLY_ME');
    await setItemAudience(b.userId, 'FREE', 'BANK_ACCOUNT', acc2, 'ONLY_ME');
    expect(await bankSeenBy(a)).toEqual({ count: 0, value: 0, invested: 100000 });
    await setItemAudience(b.userId, 'FREE', 'BANK_ACCOUNT', acc2, 'FAMILY');
    expect(await bankSeenBy(a)).toEqual({ count: 1, value: 70000, invested: 100000 }); // acc1 still private, so cash still hidden
  }, TIMEOUT);

  it('deleting the private account lifts the hold on cash (its share row goes with it)', async () => {
    await b.runAs(() => deleteAccount(b.userId, acc1));
    expect(await runAsSystem(() => prisma.itemShare.count({ where: { userId: b.userId, entityType: 'BANK_ACCOUNT' } }))).toBe(0);
    expect(await bankSeenBy(a)).toEqual({ count: 1, value: 70000, invested: 190000 });
  }, TIMEOUT);

  it('back to FAMILY is never plan-gated, and an unrestricted household is unchanged', async () => {
    acc1 = await mkAccount('Alpha Bank', '1111', '50000');
    await setItemAudience(b.userId, 'FREE', 'BANK_ACCOUNT', acc1, 'ONLY_ME');
    await runAsSystem(() => prisma.user.update({ where: { id: a.userId }, data: { plan: 'FREE' } }));
    await expect(setItemAudience(b.userId, 'FREE', 'BANK_ACCOUNT', acc2, 'ONLY_ME')).rejects.toBeInstanceOf(ForbiddenError);
    expect(await bankSeenBy(a)).toEqual({ count: 1, value: 70000, invested: 100000 }); // existing restriction survives a downgrade
    await setItemAudience(b.userId, 'FREE', 'BANK_ACCOUNT', acc1, 'FAMILY');
    expect(await bankSeenBy(a)).toEqual({ count: 2, value: 120000, invested: 190000 });
  }, TIMEOUT);
});
