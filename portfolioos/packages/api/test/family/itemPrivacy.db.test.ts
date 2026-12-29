/**
 * Per-item family privacy (ONLY_ME), phase 1: insurance policies and loans. DB-backed, RLS-live.
 *
 * One household: A (OWNER), B (CONTRIBUTOR, every category granted), C (VIEWER, every category
 * granted). B holds two policies and two loans; one of each is marked ONLY_ME. The point of the file
 * is the LEAK MATRIX: every place a family viewer can read another member's data, checked for both
 * the OWNER role (which used to mean "sees everything") and a plain VIEWER. A surface that is not in
 * this file is a surface nobody has proved private.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Request } from 'express';
import { AssetClass } from '@prisma/client';
import { prisma } from '../../src/lib/prisma.js';
import { runAsSystem, runAsUser } from '../../src/lib/requestContext.js';
import { ForbiddenError, NotFoundError } from '../../src/lib/errors.js';
import { getDashboardNetWorth, getDashboardNetWorthForScope } from '../../src/services/analytics/dashboard.service.js';
import { getFamilyAttention, getFamilyProtection, getFamilyWealth } from '../../src/services/family/familyAggregate.service.js';
import { canRestrictItems, getHiddenItems, listMyItemShares, setItemAudience } from '../../src/services/family/itemShare.service.js';
import { resolveReportSubjects } from '../../src/services/reports/reportSubjects.js';
import { ASSET_TOOLS } from '../../src/services/mcp/tools/assets.tools.js';
import { LOAN_TOOLS } from '../../src/services/mcp/tools/loans.tools.js';
import { OVERVIEW_TOOLS } from '../../src/services/mcp/tools/overview.tools.js';
import { PLANNING_TOOLS } from '../../src/services/mcp/tools/planning.tools.js';
import type { ToolContext } from '../../src/services/mcp/tools/types.js';
import { createTestScope, type TestScope } from '../helpers/db.js';

const TIMEOUT = 120_000;
const days = (n: number) => new Date(Date.now() + n * 86_400_000);

let a: TestScope; let b: TestScope; let c: TestScope; let outsider: TestScope;
let familyId: string;
let privPolicy: string; let pubPolicy: string; let privLoan: string; let pubLoan: string;
let privPolicyDoc: string;

async function seedPolicy(userId: string, insurer: string, type: string, sum: string) {
  return runAsSystem(() => prisma.insurancePolicy.create({
    data: {
      userId, insurer, policyNumber: `${insurer}-${Math.random().toString(36).slice(2, 8)}`, type: type as never,
      policyHolder: 'Test Holder', sumAssured: sum, premiumAmount: '10000', premiumFrequency: 'ANNUAL',
      startDate: days(-365), nextPremiumDue: days(3), status: 'ACTIVE',
    },
  })).then((p) => p.id);
}
async function seedLoan(userId: string, lender: string) {
  return runAsSystem(() => prisma.loan.create({
    data: {
      userId, lenderName: lender, loanType: 'HOME', borrowerName: 'Test Borrower', principalAmount: '1000000',
      interestRate: '9.0000', tenureMonths: 120, emiAmount: '12668', emiDueDay: 1,
      disbursementDate: days(-30), firstEmiDate: days(10), status: 'ACTIVE',
    },
  })).then((l) => l.id);
}

const ctx = (userId: string, hidden?: ToolContext['hiddenItems']): ToolContext => ({
  userId, grantId: 'g', areas: ['insurance', 'loans', 'investments', 'property', 'vehicles', 'banking'], planOk: true, now: new Date(), hiddenItems: hidden,
});
const req = (callerId: string, query: Record<string, string>) =>
  ({ user: { id: callerId }, query, header: (n: string) => (n.toLowerCase() === 'x-viewing-as-family' ? familyId : undefined) }) as unknown as Request;

beforeAll(async () => {
  a = await createTestScope('ip-a'); b = await createTestScope('ip-b'); c = await createTestScope('ip-c'); outsider = await createTestScope('ip-out');
  ({ familyId } = await runAsSystem(async () => {
    const f = await prisma.family.create({ data: { name: 'Privacy Test Family', createdById: a.userId } });
    const all = {
      visibleAssetClasses: Object.values(AssetClass) as never,
      visibleCategories: ['VEHICLE', 'RENTAL', 'INSURANCE', 'LOAN', 'CREDIT_CARD', 'BANK_ACCOUNT', 'OWNED_PROPERTY', 'GOAL'],
    };
    await prisma.familyMember.create({ data: { familyId: f.id, userId: a.userId, role: 'OWNER', status: 'ACTIVE' } });
    await prisma.familyMember.create({ data: { familyId: f.id, userId: b.userId, role: 'CONTRIBUTOR', status: 'ACTIVE', ...all } });
    await prisma.familyMember.create({ data: { familyId: f.id, userId: c.userId, role: 'VIEWER', status: 'ACTIVE', ...all } });
    return { familyId: f.id };
  }));
  privPolicy = await seedPolicy(b.userId, 'Private Insurer', 'TERM', '5000000');
  pubPolicy = await seedPolicy(b.userId, 'Public Insurer', 'HEALTH', '1000000');
  privLoan = await seedLoan(b.userId, 'Private Bank');
  pubLoan = await seedLoan(b.userId, 'Public Bank');
  privPolicyDoc = await runAsSystem(() => prisma.document.create({
    data: { userId: b.userId, ownerType: 'INSURANCE_POLICY', ownerId: privPolicy, fileName: 'private-policy.pdf', mimeType: 'application/pdf', sizeBytes: 10, storageKey: `k-${Math.random()}`, externalEditKey: `e-${Math.random()}` },
  })).then((d) => d.id);
}, TIMEOUT);

afterAll(async () => {
  await runAsSystem(async () => {
    await prisma.document.deleteMany({ where: { userId: b.userId } });
    await prisma.loan.deleteMany({ where: { userId: b.userId } });
    await prisma.insurancePolicy.deleteMany({ where: { userId: b.userId } });
    await prisma.itemShare.deleteMany({ where: { userId: { in: [a.userId, b.userId, c.userId, outsider.userId] } } });
    await prisma.familyMember.deleteMany({ where: { familyId } });
    await prisma.family.deleteMany({ where: { id: familyId } });
  });
  for (const s of [a, b, c, outsider]) await s.cleanup();
}, TIMEOUT);

describe('before any restriction (nothing changes)', () => {
  it('the OWNER sees all of B\'s policies and loans, as today', async () => {
    const nw = await a.runAs(() => getDashboardNetWorthForScope(a.userId, { familyId }));
    expect(nw.insurance.activePoliciesCount).toBe(2);
    expect(nw.liabilities.loanCount).toBe(2);
    expect(await getHiddenItems(b.userId, c.userId)).toEqual({});
  }, TIMEOUT);
});

describe('service rules', () => {
  it('only the owner of an item can restrict it (a stranger and a sibling get NotFound)', async () => {
    await expect(setItemAudience(outsider.userId, 'PRO_ADVISOR', 'INSURANCE', privPolicy, 'ONLY_ME')).rejects.toBeInstanceOf(NotFoundError);
    await expect(setItemAudience(a.userId, 'PRO_ADVISOR', 'LOAN', privLoan, 'ONLY_ME')).rejects.toBeInstanceOf(NotFoundError);
    expect(await listMyItemShares(b.userId)).toEqual([]);
  }, TIMEOUT);

  it('restricting needs the privacy plan, on the caller or on the family payer', async () => {
    // B and A are both FREE here.
    await expect(setItemAudience(b.userId, 'FREE', 'INSURANCE', privPolicy, 'ONLY_ME')).rejects.toBeInstanceOf(ForbiddenError);
    expect(await canRestrictItems(b.userId, 'FREE')).toBe(false);
    // The family creator (A) on PRO_ADVISOR unlocks it for B, who is on FREE.
    await runAsSystem(() => prisma.user.update({ where: { id: a.userId }, data: { plan: 'PRO_ADVISOR', planExpiresAt: null } }));
    expect(await canRestrictItems(b.userId, 'FREE')).toBe(true);
    // A stranger on FREE is still refused.
    expect(await canRestrictItems(outsider.userId, 'FREE')).toBe(false);
  }, TIMEOUT);

  it('restrict B\'s private policy and loan', async () => {
    await setItemAudience(b.userId, 'FREE', 'INSURANCE', privPolicy, 'ONLY_ME');
    await setItemAudience(b.userId, 'FREE', 'LOAN', privLoan, 'ONLY_ME');
    expect(await getHiddenItems(b.userId, c.userId)).toEqual({ INSURANCE: [privPolicy], LOAN: [privLoan] });
    expect((await listMyItemShares(b.userId)).length).toBe(2);
  }, TIMEOUT);

  it('RLS: a sibling cannot read or write B\'s share rows directly', async () => {
    const seen = await runAsUser(c.userId, () => prisma.itemShare.findMany({ where: { userId: b.userId } }));
    expect(seen).toEqual([]);
    await expect(runAsUser(c.userId, () => prisma.itemShare.create({ data: { userId: b.userId, entityType: 'LOAN', entityId: pubLoan } }))).rejects.toBeDefined();
  }, TIMEOUT);
});

describe.each([['OWNER (A)', () => a], ['VIEWER (C)', () => c]] as const)('leak matrix as %s', (_label, who) => {
  it('net worth: private policy and loan are excluded from the household slice', async () => {
    const me = who();
    const nw = await me.runAs(() => getDashboardNetWorthForScope(me.userId, { familyId }));
    expect(nw.insurance.activePoliciesCount).toBe(1);
    expect(Number(nw.insurance.totalSumAssured)).toBe(1_000_000);
    expect(nw.liabilities.loanCount).toBe(1);
  }, TIMEOUT);

  it('protection: counts, "no cover" and the gap never assert from partial data', async () => {
    const me = who();
    const p = await me.runAs(() => getFamilyProtection(me.userId, familyId));
    const row = p.members.find((m) => m.userId === b.userId)!;
    expect(row.policyCount).toBe(1);
    expect(Number(row.healthCover)).toBe(1_000_000);
    expect(Number(row.lifeCover)).toBe(0); // the TERM policy is the private one: not counted...
    expect(row.hasNoCover).toBeNull(); //      ...and "uninsured" is NOT claimed about someone who has a policy
    expect(row.lifeCoverGap).toBeNull();
    expect(row.liabilities.loanCount).toBe(1);
    expect(row.upcomingRenewals.map((r) => r.insurer)).toEqual(['Public Insurer']);
  }, TIMEOUT);

  it('needs-attention feed: no item is built from a private policy or loan', async () => {
    const me = who();
    const f = await me.runAs(() => getFamilyAttention(me.userId, familyId));
    const blob = JSON.stringify(f);
    expect(blob).not.toContain(privPolicy);
    expect(blob).not.toContain(privLoan);
    expect(blob).not.toContain('Private Insurer');
    expect(blob).not.toContain('Private Bank');
    expect(blob).toContain(pubPolicy); // the shared one is still there
  }, TIMEOUT);

  it('family wealth builds without the private items', async () => {
    const me = who();
    const w = await me.runAs(() => getFamilyWealth(me.userId, familyId));
    expect(JSON.stringify(w)).not.toContain(privLoan);
  }, TIMEOUT);

  it('reports: a member with private items is not printed, by id or in the household report', async () => {
    const me = who();
    await expect(me.runAs(() => resolveReportSubjects(req(me.userId, { subject: b.userId })))).rejects.toBeInstanceOf(ForbiddenError);
    const fam = await me.runAs(() => resolveReportSubjects(req(me.userId, { subject: 'family' })));
    expect(fam.subjects.map((s) => s.userId)).not.toContain(b.userId);
    expect(fam.familyLabel).toMatch(/keep some items private/);
    expect(fam.familyLabel).toBe('Privacy Test Family (members who keep some items private are not included)'); // generic: no names, no counts
  }, TIMEOUT);
});

describe('the item owner is never restricted from their own data', () => {
  it('B still sees everything of their own, and in their own family view', async () => {
    const own = await b.runAs(() => getDashboardNetWorth(b.userId));
    expect(own.insurance.activePoliciesCount).toBe(2);
    expect(own.liabilities.loanCount).toBe(2);
    const inFamily = await b.runAs(() => getDashboardNetWorthForScope(b.userId, { familyId }));
    expect(inFamily.insurance.activePoliciesCount).toBe(2);
    expect(inFamily.liabilities.loanCount).toBe(2);
    const subj = await b.runAs(() => resolveReportSubjects(req(b.userId, { subject: 'self' })));
    expect(subj.subjects.map((s) => s.userId)).toEqual([b.userId]);
  }, TIMEOUT);
});

describe('AI connector tools (a member who opted in)', () => {
  const tool = (list: readonly { name: string }[], name: string) => list.find((t) => t.name === name)! as never as { run(c: ToolContext, a: object): Promise<{ data: Record<string, unknown> }> };

  it('list_insurance, list_loans and the overview drop private items for a member, keep them for the owner', async () => {
    const hidden = await getHiddenItems(b.userId, c.userId);
    const asMember = (fn: () => Promise<{ data: Record<string, unknown> }>) => runAsUser(b.userId, fn);

    const ins = await asMember(() => tool(ASSET_TOOLS, 'list_insurance').run(ctx(b.userId, hidden), {}));
    expect((ins.data.policies as Array<{ insurer: string }>).map((p) => p.insurer)).toEqual(['Public Insurer']);
    const insSelf = await asMember(() => tool(ASSET_TOOLS, 'list_insurance').run(ctx(b.userId), {}));
    expect((insSelf.data.policies as unknown[]).length).toBe(2);

    const loans = await asMember(() => tool(LOAN_TOOLS, 'list_loans').run(ctx(b.userId, hidden), {}));
    expect((loans.data.loans as Array<{ lender: string }>).map((l) => l.lender)).toEqual(['Public Bank']);

    const ov = await asMember(() => tool(OVERVIEW_TOOLS, 'get_overview').run(ctx(b.userId, hidden), {}));
    expect((ov.data.insurance as { activePolicies: number }).activePolicies).toBe(1);
    expect((ov.data.loans as { loanCount: number }).loanCount).toBe(1);
  }, TIMEOUT);

  it('list_documents: a private policy\'s papers stay private too', async () => {
    const hidden = await getHiddenItems(b.userId, c.userId);
    const withHidden = await runAsUser(b.userId, () => tool(PLANNING_TOOLS, 'list_documents').run(ctx(b.userId, hidden), {}));
    expect(JSON.stringify(withHidden.data)).not.toContain('private-policy.pdf');
    const own = await runAsUser(b.userId, () => tool(PLANNING_TOOLS, 'list_documents').run(ctx(b.userId), {}));
    expect(JSON.stringify(own.data)).toContain('private-policy.pdf');
    expect(privPolicyDoc).toBeTruthy();
  }, TIMEOUT);
});

describe('turning privacy off, and downgrades', () => {
  it('a downgrade does not expose anything: enforcement is not gated on the plan', async () => {
    await runAsSystem(() => prisma.user.update({ where: { id: a.userId }, data: { plan: 'FREE' } }));
    expect(await canRestrictItems(b.userId, 'FREE')).toBe(false); // cannot ADD restrictions any more...
    const nw = await c.runAs(() => getDashboardNetWorthForScope(c.userId, { familyId }));
    expect(nw.insurance.activePoliciesCount).toBe(1); //                ...but the existing ones still hold
    expect(nw.liabilities.loanCount).toBe(1);
  }, TIMEOUT);

  it('going back to FAMILY is always allowed, even on a lapsed plan', async () => {
    await setItemAudience(b.userId, 'FREE', 'INSURANCE', privPolicy, 'FAMILY');
    await setItemAudience(b.userId, 'FREE', 'LOAN', privLoan, 'FAMILY');
    expect(await getHiddenItems(b.userId, c.userId)).toEqual({});
    const nw = await a.runAs(() => getDashboardNetWorthForScope(a.userId, { familyId }));
    expect(nw.insurance.activePoliciesCount).toBe(2);
    expect(nw.liabilities.loanCount).toBe(2);
  }, TIMEOUT);
});
