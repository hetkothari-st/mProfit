import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { prisma } from '../../../src/lib/prisma.js';
import { createTestScope, type TestScope } from '../../helpers/db.js';
import {
  addMonths,
  dueDateFor,
  firstOfNextMonth,
  firstOfMonth,
  monthsDue,
  ensureDueReceipts,
  listPendingReceipts,
  confirmReceipt,
  skipReceipt,
  undoReceipt,
} from '../../../src/services/income/incomeReceipts.service.js';
import { createIncome, updateIncome } from '../../../src/services/income/income.service.js';
import { istCalendarDate } from '@everypaisa/shared';

describe('income receipt date math', () => {
  it('clamps the pay day to the month length', () => {
    expect(dueDateFor('2026-04', 31)).toBe('2026-04-30');
    expect(dueDateFor('2026-02', 30)).toBe('2026-02-28');
    expect(dueDateFor('2028-02', 30)).toBe('2028-02-29');
    expect(dueDateFor('2026-12', 5)).toBe('2026-12-05');
  });

  it('adds months across a year end', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
  });

  it('starts prompting next month, not this one', () => {
    expect(firstOfNextMonth('2026-12-15')).toBe('2027-01-01');
    expect(firstOfNextMonth('2026-01-31')).toBe('2026-02-01');
    expect(firstOfMonth('2026-12-15')).toBe('2026-12-01');
  });

  it('asks nothing before the first prompt month', () => {
    // Added 10 Dec, pay day 28: 28 Dec has not come and prompts start Jan anyway.
    expect(monthsDue('2027-01-01', 28, '2026-12-28')).toEqual([]);
    expect(monthsDue('2027-01-01', 28, '2027-01-27')).toEqual([]);
    expect(monthsDue('2027-01-01', 28, '2027-01-28')).toEqual(['2027-01']);
  });

  it('waits for the pay day inside the month', () => {
    expect(monthsDue('2026-11-01', 20, '2026-12-10')).toEqual(['2026-11']);
    expect(monthsDue('2026-11-01', 20, '2026-12-20')).toEqual(['2026-11', '2026-12']);
  });

  it('never reaches back more than one month', () => {
    expect(monthsDue('2025-01-01', 1, '2026-12-05')).toEqual(['2026-11', '2026-12']);
    expect(monthsDue(null, 1, '2026-12-05')).toEqual(['2026-11', '2026-12']);
  });
});

describe('income receipts (database)', () => {
  let scope: TestScope;
  let bankId: string;
  let incomeId: string;

  beforeAll(async () => {
    scope = await createTestScope('income-receipts');
    await scope.runAs(async () => {
      const bank = await prisma.bankAccount.create({
        data: { userId: scope.userId, bankName: 'Test Bank', accountType: 'SALARY', accountHolder: 'Test', last4: '1234', currentBalance: '1000.00' },
      });
      bankId = bank.id;
      const inc = await createIncome(scope.userId, {
        type: 'SALARY', sourceName: 'Acme Ltd', monthlyAmount: '50000', payDay: 1, bankAccountId: bankId,
      });
      incomeId = inc.id;
      // A new entry starts next month; pull it back so the test has prompts to answer.
      await prisma.income.update({ where: { id: incomeId }, data: { promptsFrom: new Date('2000-01-01T00:00:00Z') } });
    });
  });

  afterAll(async () => {
    await scope.cleanup();
  });

  it('a newly added salary does not prompt until next month', async () => {
    await scope.runAs(async () => {
      const fresh = await createIncome(scope.userId, { type: 'SALARY', sourceName: 'Fresh Co', monthlyAmount: '1000', payDay: 1 });
      const row = await prisma.income.findUniqueOrThrow({ where: { id: fresh.id } });
      expect(row.promptsFrom!.toISOString().slice(0, 10) > istCalendarDate(new Date())).toBe(true);
      await prisma.income.delete({ where: { id: fresh.id } });
    });
  });

  it('creates prompts idempotently and lists them', async () => {
    await scope.runAs(async () => {
      const first = await ensureDueReceipts(scope.userId);
      expect(first).toBeGreaterThan(0);
      expect(await ensureDueReceipts(scope.userId)).toBe(0);
      const pending = await listPendingReceipts(scope.userId);
      expect(pending.length).toBe(first);
      expect(pending[0]!.sourceName).toBe('Acme Ltd');
      expect(pending[0]!.expectedAmount).toBe('50000.0000');
      expect(pending[0]!.bankAccountId).toBe(bankId);
    });
  });

  it('Yes records a cash flow, a voucher and the bank balance; Undo reverses them', async () => {
    await scope.runAs(async () => {
      const [one] = await listPendingReceipts(scope.userId);
      const res = await confirmReceipt(scope.userId, one!.id, { amount: '49500' });
      expect(res.cashFlowId).toBeTruthy();
      expect(res.voucherId).toBeTruthy();

      const cf = await prisma.cashFlow.findUniqueOrThrow({ where: { id: res.cashFlowId! } });
      expect(cf.type).toBe('INFLOW');
      expect(cf.amount.toString()).toBe('49500');
      expect(cf.bankAccountId).toBe(bankId);

      const v = await prisma.voucher.findUniqueOrThrow({ where: { id: res.voucherId! }, include: { entries: { include: { debitAccount: true, creditAccount: true } } } });
      expect(v.type).toBe('RECEIPT');
      expect(v.entries[0]!.debitAccount.code).toBe('1001');
      expect(v.entries[0]!.creditAccount.code).toBe('4009');
      expect(v.entries[0]!.amount.toString()).toBe('49500');

      const bank = await prisma.bankAccount.findUniqueOrThrow({ where: { id: bankId } });
      expect(bank.currentBalance!.toString()).toBe('50500');

      await expect(confirmReceipt(scope.userId, one!.id)).rejects.toThrow(/already answered/);

      await undoReceipt(scope.userId, one!.id);
      expect(await prisma.cashFlow.count({ where: { id: res.cashFlowId! } })).toBe(0);
      expect(await prisma.voucher.count({ where: { id: res.voucherId! } })).toBe(0);
      const after = await prisma.bankAccount.findUniqueOrThrow({ where: { id: bankId } });
      expect(after.currentBalance!.toString()).toBe('1000');
      const back = await prisma.incomeReceipt.findUniqueOrThrow({ where: { id: one!.id } });
      expect(back.status).toBe('PENDING');
    });
  });

  it('Skip closes the month without recording anything', async () => {
    await scope.runAs(async () => {
      const before = await prisma.cashFlow.count({ where: { portfolioId: scope.portfolioId } });
      const pending = await listPendingReceipts(scope.userId);
      for (const p of pending) await skipReceipt(scope.userId, p.id);
      expect(await listPendingReceipts(scope.userId)).toEqual([]);
      expect(await prisma.cashFlow.count({ where: { portfolioId: scope.portfolioId } })).toBe(before);
    });
  });

  it('refuses a future received date and a non-positive amount', async () => {
    await scope.runAs(async () => {
      const row = await prisma.incomeReceipt.findFirstOrThrow({ where: { userId: scope.userId } });
      await prisma.incomeReceipt.update({ where: { id: row.id }, data: { status: 'PENDING' } });
      await expect(confirmReceipt(scope.userId, row.id, { receivedOn: '2999-01-01' })).rejects.toThrow(/future/);
      await expect(confirmReceipt(scope.userId, row.id, { amount: '0' })).rejects.toThrow(/more than zero/);
    });
  });

  it('leaves rent out when the Rental module already tracks a tenancy', async () => {
    await scope.runAs(async () => {
      const rent = await createIncome(scope.userId, { type: 'RENTAL', sourceName: 'Flat rent', monthlyAmount: '20000', payDay: 1 });
      await prisma.income.update({ where: { id: rent.id }, data: { promptsFrom: new Date('2000-01-01T00:00:00Z') } });
      expect((await listPendingReceipts(scope.userId)).some((p) => p.sourceName === 'Flat rent')).toBe(true);

      const prop = await prisma.rentalProperty.create({
        data: { userId: scope.userId, name: 'Flat', propertyType: 'RESIDENTIAL' },
      });
      await prisma.tenancy.create({
        data: { propertyId: prop.id, tenantName: 'T', startDate: new Date('2026-01-01T00:00:00Z'), monthlyRent: '20000' },
      });
      expect((await listPendingReceipts(scope.userId)).some((p) => p.sourceName === 'Flat rent')).toBe(false);

      await prisma.tenancy.deleteMany({ where: { propertyId: prop.id } });
      await prisma.rentalProperty.delete({ where: { id: prop.id } });
      await prisma.income.delete({ where: { id: rent.id } });
    });
  });

  it('can start this month on request, at creation or later', async () => {
    await scope.runAs(async () => {
      const today = istCalendarDate(new Date());
      const thisMonth = `${today.slice(0, 7)}-01`;
      const next = new Date(`${firstOfNextMonth(today)}T00:00:00Z`);

      const a = await createIncome(scope.userId, { type: 'SALARY', sourceName: 'Now Co', monthlyAmount: '1000', payDay: 1, startThisMonth: true });
      expect(a.promptsFrom).toBe(thisMonth);
      const b = await createIncome(scope.userId, { type: 'SALARY', sourceName: 'Later Co', monthlyAmount: '1000', payDay: 1 });
      expect(b.promptsFrom).toBe(next.toISOString().slice(0, 10));
      const c = await updateIncome(scope.userId, b.id, { startThisMonth: true });
      expect(c.promptsFrom).toBe(thisMonth);

      // payDay 1 has passed in any month, so this month's prompt exists.
      const pending = await listPendingReceipts(scope.userId);
      expect(pending.some((p) => p.sourceName === 'Now Co' && p.forMonth === today.slice(0, 7))).toBe(true);

      await prisma.income.deleteMany({ where: { id: { in: [a.id, b.id] } } });
    });
  });

  it('announces a due prompt once, with an in-app alert', async () => {
    await scope.runAs(async () => {
      const inc = await createIncome(scope.userId, { type: 'SALARY', sourceName: 'Alert Co', monthlyAmount: '1000', payDay: 1, startThisMonth: true });
      await listPendingReceipts(scope.userId);
      await listPendingReceipts(scope.userId);
      const alerts = await prisma.alert.findMany({ where: { userId: scope.userId, title: { contains: 'Alert Co' } } });
      expect(alerts.length).toBe(1);
      expect((alerts[0]!.metadata as { kind?: string }).kind).toBe('income_receipt');
      await prisma.income.delete({ where: { id: inc.id } });
    });
  });
});
