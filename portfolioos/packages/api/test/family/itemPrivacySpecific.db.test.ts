/**
 * Per-item family privacy, phase 2: SPECIFIC people, bulk apply, and grant cleanup. DB-backed, RLS-live.
 *
 * Household: A (OWNER, pays PRO_ADVISOR), B (CONTRIBUTOR, the item owner), C and D (VIEWERs), and an
 * outsider in no family. "Hidden" now depends on who is looking, so every visibility assertion is
 * made from a named viewer's side.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Request } from 'express';
import { AssetClass } from '@prisma/client';
import { prisma } from '../../src/lib/prisma.js';
import { runAsSystem } from '../../src/lib/requestContext.js';
import { BadRequestError, ForbiddenError } from '../../src/lib/errors.js';
import { getDashboardNetWorthForScope } from '../../src/services/analytics/dashboard.service.js';
import { getFamilyProtection } from '../../src/services/family/familyAggregate.service.js';
import { bulkSetAudience, getHiddenItems, getItemAudience, listMyItemShares, setItemAudience } from '../../src/services/family/itemShare.service.js';
import { leaveFamily } from '../../src/services/family/family.service.js';
import { resolveReportSubjects } from '../../src/services/reports/reportSubjects.js';
import { createTestScope, type TestScope } from '../helpers/db.js';

const TIMEOUT = 120_000;
const days = (n: number) => new Date(Date.now() + n * 86_400_000);

let a: TestScope; let b: TestScope; let c: TestScope; let d: TestScope; let outsider: TestScope;
let familyId: string;
let pol1: string; let pol2: string; let loan1: string; let loan2: string;

const mkPolicy = (insurer: string) => runAsSystem(() => prisma.insurancePolicy.create({
  data: { userId: b.userId, insurer, policyNumber: `${insurer}-${Math.random().toString(36).slice(2, 8)}`, type: 'HEALTH' as never, policyHolder: 'H', sumAssured: '1000000', premiumAmount: '10000', premiumFrequency: 'ANNUAL', startDate: days(-365), nextPremiumDue: days(40), status: 'ACTIVE' },
})).then((p) => p.id);
const mkLoan = (lender: string) => runAsSystem(() => prisma.loan.create({
  data: { userId: b.userId, lenderName: lender, loanType: 'HOME', borrowerName: 'B', principalAmount: '1000000', interestRate: '9.0000', tenureMonths: 120, emiAmount: '12668', emiDueDay: 1, disbursementDate: days(-30), firstEmiDate: days(10), status: 'ACTIVE' },
})).then((l) => l.id);

const policiesSeenBy = async (viewer: TestScope) =>
  (await viewer.runAs(() => getDashboardNetWorthForScope(viewer.userId, { familyId }))).insurance.activePoliciesCount;
const loansSeenBy = async (viewer: TestScope) =>
  (await viewer.runAs(() => getDashboardNetWorthForScope(viewer.userId, { familyId }))).liabilities.loanCount;
const req = (callerId: string, query: Record<string, string>) =>
  ({ user: { id: callerId }, query, header: (n: string) => (n.toLowerCase() === 'x-viewing-as-family' ? familyId : undefined) }) as unknown as Request;

beforeAll(async () => {
  a = await createTestScope('sp-a'); b = await createTestScope('sp-b'); c = await createTestScope('sp-c'); d = await createTestScope('sp-d'); outsider = await createTestScope('sp-out');
  ({ familyId } = await runAsSystem(async () => {
    await prisma.user.update({ where: { id: a.userId }, data: { plan: 'PRO_ADVISOR', planExpiresAt: null } });
    const f = await prisma.family.create({ data: { name: 'Specific Test Family', createdById: a.userId } });
    const all = { visibleAssetClasses: Object.values(AssetClass) as never, visibleCategories: ['VEHICLE', 'RENTAL', 'INSURANCE', 'LOAN', 'CREDIT_CARD', 'BANK_ACCOUNT', 'OWNED_PROPERTY', 'GOAL'] };
    await prisma.familyMember.create({ data: { familyId: f.id, userId: a.userId, role: 'OWNER', status: 'ACTIVE' } });
    for (const [s, role] of [[b, 'CONTRIBUTOR'], [c, 'VIEWER'], [d, 'VIEWER']] as const) {
      await prisma.familyMember.create({ data: { familyId: f.id, userId: s.userId, role, status: 'ACTIVE', ...all } });
    }
    return { familyId: f.id };
  }));
  pol1 = await mkPolicy('Insurer One'); pol2 = await mkPolicy('Insurer Two');
  loan1 = await mkLoan('Bank One'); loan2 = await mkLoan('Bank Two');
}, TIMEOUT);

afterAll(async () => {
  await runAsSystem(async () => {
    await prisma.loan.deleteMany({ where: { userId: b.userId } });
    await prisma.insurancePolicy.deleteMany({ where: { userId: b.userId } });
    await prisma.itemShare.deleteMany({ where: { userId: { in: [a.userId, b.userId, c.userId, d.userId, outsider.userId] } } });
    await prisma.familyMember.deleteMany({ where: { familyId } });
    await prisma.family.deleteMany({ where: { id: familyId } });
  });
  for (const s of [a, b, c, d, outsider]) await s.cleanup();
}, TIMEOUT);

describe('SPECIFIC people: visibility depends on who is looking', () => {
  it('rejects bad lists, loudly', async () => {
    await expect(setItemAudience(b.userId, 'FREE', 'INSURANCE', pol1, 'SPECIFIC', [])).rejects.toBeInstanceOf(BadRequestError);
    await expect(setItemAudience(b.userId, 'FREE', 'INSURANCE', pol1, 'SPECIFIC', [b.userId])).rejects.toBeInstanceOf(BadRequestError); // only themselves
    await expect(setItemAudience(b.userId, 'FREE', 'INSURANCE', pol1, 'SPECIFIC', [outsider.userId])).rejects.toBeInstanceOf(BadRequestError); // not in the family
    await expect(setItemAudience(b.userId, 'FREE', 'INSURANCE', pol1, 'SPECIFIC', [c.userId, 'no-such-user'])).rejects.toBeInstanceOf(BadRequestError); // one bad id fails all
    expect(await listMyItemShares(b.userId)).toEqual([]);
  }, TIMEOUT);

  it('shared with C only: C sees it, the OWNER and D do not, B always does', async () => {
    const saved = await setItemAudience(b.userId, 'FREE', 'INSURANCE', pol1, 'SPECIFIC', [c.userId]);
    expect(saved).toMatchObject({ audience: 'SPECIFIC', granteeUserIds: [c.userId] });
    expect(await policiesSeenBy(c)).toBe(2);
    expect(await policiesSeenBy(a)).toBe(1);
    expect(await policiesSeenBy(d)).toBe(1);
    expect(await policiesSeenBy(b)).toBe(2);
    expect(await getHiddenItems(b.userId, c.userId)).toEqual({});
    expect(await getHiddenItems(b.userId, a.userId)).toEqual({ INSURANCE: [pol1] });
    expect(await getHiddenItems(b.userId, null)).toEqual({ INSURANCE: [pol1] }); // nobody in particular sees nothing restricted
  }, TIMEOUT);

  it('protection rows follow the same viewer rule', async () => {
    const asC = await c.runAs(() => getFamilyProtection(c.userId, familyId));
    expect(asC.members.find((m) => m.userId === b.userId)!.policyCount).toBe(2);
    const asD = await d.runAs(() => getFamilyProtection(d.userId, familyId));
    expect(asD.members.find((m) => m.userId === b.userId)!.policyCount).toBe(1);
  }, TIMEOUT);

  it('replacing the list moves access', async () => {
    await setItemAudience(b.userId, 'FREE', 'INSURANCE', pol1, 'SPECIFIC', [d.userId]);
    expect(await policiesSeenBy(c)).toBe(1);
    expect(await policiesSeenBy(d)).toBe(2);
    expect((await getItemAudience(b.userId, 'INSURANCE', pol1)).granteeUserIds).toEqual([d.userId]);
  }, TIMEOUT);

  it('reports: a member is withheld only from viewers who are not on the list', async () => {
    const forD = await d.runAs(() => resolveReportSubjects(req(d.userId, { subject: 'family' })));
    expect(forD.subjects.map((s) => s.userId)).toContain(b.userId); // D can see everything B restricted
    const forC = await c.runAs(() => resolveReportSubjects(req(c.userId, { subject: 'family' })));
    expect(forC.subjects.map((s) => s.userId)).not.toContain(b.userId);
    await expect(c.runAs(() => resolveReportSubjects(req(c.userId, { subject: b.userId })))).rejects.toBeInstanceOf(ForbiddenError);
  }, TIMEOUT);

  it('SPECIFIC is gated like ONLY_ME, back to FAMILY never is', async () => {
    await runAsSystem(() => prisma.user.update({ where: { id: a.userId }, data: { plan: 'FREE' } }));
    await expect(setItemAudience(b.userId, 'FREE', 'INSURANCE', pol2, 'SPECIFIC', [c.userId])).rejects.toBeInstanceOf(ForbiddenError);
    expect(await policiesSeenBy(a)).toBe(1); // the existing restriction still holds after the "downgrade"
    await setItemAudience(b.userId, 'FREE', 'INSURANCE', pol1, 'FAMILY');
    expect(await policiesSeenBy(a)).toBe(2);
    await runAsSystem(() => prisma.user.update({ where: { id: a.userId }, data: { plan: 'PRO_ADVISOR' } }));
  }, TIMEOUT);
});

describe('bulk apply', () => {
  it('makes every loan private, then shares them with one person, then reopens them', async () => {
    expect(await loansSeenBy(a)).toBe(2);
    expect(await bulkSetAudience(b.userId, 'FREE', 'LOAN', 'ONLY_ME')).toEqual({ count: 2 });
    expect(await loansSeenBy(a)).toBe(0);
    expect(await loansSeenBy(c)).toBe(0);
    expect(await loansSeenBy(b)).toBe(2);
    expect(await bulkSetAudience(b.userId, 'FREE', 'LOAN', 'SPECIFIC', [c.userId])).toEqual({ count: 2 });
    expect(await loansSeenBy(c)).toBe(2);
    expect(await loansSeenBy(a)).toBe(0);
    expect(await bulkSetAudience(b.userId, 'FREE', 'LOAN', 'FAMILY')).toEqual({ count: 2 });
    expect(await loansSeenBy(a)).toBe(2);
    expect((await listMyItemShares(b.userId)).filter((r) => r.entityType === 'LOAN')).toEqual([]);
  }, TIMEOUT);

  it('only touches the caller\'s own items and needs the plan to restrict', async () => {
    expect(await bulkSetAudience(outsider.userId, 'PRO_ADVISOR', 'LOAN', 'ONLY_ME')).toEqual({ count: 0 });
    expect(await loansSeenBy(a)).toBe(2); // B's loans untouched
    await runAsSystem(() => prisma.user.update({ where: { id: a.userId }, data: { plan: 'FREE' } }));
    await expect(bulkSetAudience(b.userId, 'FREE', 'LOAN', 'ONLY_ME')).rejects.toBeInstanceOf(ForbiddenError);
    await runAsSystem(() => prisma.user.update({ where: { id: a.userId }, data: { plan: 'PRO_ADVISOR' } }));
  }, TIMEOUT);

  it('lists restricted items with a label, for the overview', async () => {
    await setItemAudience(b.userId, 'FREE', 'LOAN', loan1, 'ONLY_ME');
    const rows = await listMyItemShares(b.userId);
    expect(rows).toContainEqual(expect.objectContaining({ entityType: 'LOAN', entityId: loan1, audience: 'ONLY_ME', label: 'Bank One' }));
    await setItemAudience(b.userId, 'FREE', 'LOAN', loan1, 'FAMILY');
  }, TIMEOUT);
});

describe('leaving a family clears grants (no silent regain on re-join)', () => {
  it('C leaves, is re-added, and does NOT see what was once shared with them', async () => {
    await setItemAudience(b.userId, 'FREE', 'INSURANCE', pol2, 'SPECIFIC', [c.userId, d.userId]);
    expect(await policiesSeenBy(c)).toBe(2);
    await c.runAs(() => leaveFamily(c.userId, familyId));
    expect((await getItemAudience(b.userId, 'INSURANCE', pol2)).granteeUserIds).toEqual([d.userId]); // D untouched
    await runAsSystem(() => prisma.familyMember.update({ where: { familyId_userId: { familyId, userId: c.userId } }, data: { status: 'ACTIVE' } }));
    expect(await policiesSeenBy(c)).toBe(1);
    expect(await policiesSeenBy(d)).toBe(2);
  }, TIMEOUT);
});
