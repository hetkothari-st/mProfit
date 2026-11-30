import { describe, it, expect, afterEach, vi } from 'vitest';
import { createTestScope, prisma, runAsVerified, type TestScope } from '../helpers/db.js';
import { runAsSystem, runAsUser } from '../../src/lib/requestContext.js';
import { inviteProfessional, acceptProfessionalInvitation } from '../../src/services/ca/caAccess.service.js';

// The PDF layer is out of scope here (it needs a real AIS, which we do not
// have); what is tested is access, idempotency, audit and the books comparison.
const text = vi.hoisted(() => ({ current: '' }));
vi.mock('../../src/lib/decryptIfNeeded.js', () => ({
  decryptIfNeeded: vi.fn(async (_b: Buffer, opts: { extraPasswords?: string[] }) =>
    text.current === 'LOCKED' && !(opts.extraPasswords ?? []).includes('right')
      ? { ok: false, kind: 'pdf', mime: 'application/pdf', requiresPassword: true, passwordsTried: 0 }
      : { ok: true, kind: 'pdf', mime: 'application/pdf', buffer: Buffer.from('x'), text: text.current === 'LOCKED' ? SYNTHETIC : text.current, usedPassword: null },
  ),
}));

import { deleteAis, getAis, importAis, listAis } from '../../src/services/ca/ais/caAis.service.js';

// Synthetic, PII-free (see test/ca/aisParser.test.ts).
const SYNTHETIC = `
Annual Information Statement (AIS)
Financial Year 2025-26
Part B1: Information relating to TDS/TCS
Information Code Description Source Amount Paid/Credited Tax Deducted Tax Deposited
1 TDS-194A Interest other than interest on securities TESTBANK LIMITED (ABCD12345E) 10,000.00 1,000.00 1,000.00
Part B2: SFT
Part B3: Tax Payments
Part B4: Demand and Refund
`;

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function person(label: string): Promise<TestScope & { email: string }> {
  const scope = await createTestScope(label);
  cleanups.push(scope.cleanup);
  const user = await runAsSystem(() => prisma.user.findUniqueOrThrow({ where: { id: scope.userId }, select: { email: true } }));
  return { ...scope, email: user.email };
}

async function grant(client: TestScope, ca: TestScope & { email: string }, edit?: boolean): Promise<string> {
  const { client: row, token } = await runAsUser(client.userId, () =>
    inviteProfessional(client.userId, { name: 'Our CA', email: ca.email }),
  );
  cleanups.push(async () => {
    await runAsSystem(async () => {
      await prisma.aisStatement.deleteMany({ where: { clientId: row.id } });
      await prisma.caAuditLog.deleteMany({ where: { clientId: row.id } });
      await prisma.client.deleteMany({ where: { id: row.id } });
    });
  });
  await runAsUser(ca.userId, () => acceptProfessionalInvitation(ca.userId, ca.email, token));
  // Grants default to view-only; the import needs the imports right.
  await runAsSystem(() => prisma.client.update({ where: { id: row.id }, data: { canEditImports: edit !== false } }));
  return row.id;
}

const PDF = (n: string) => Buffer.from(`%PDF-1.4 ${n}`);

describe('AIS import', () => {
  it('imports once, audits it, and treats the same file again as the same statement', async () => {
    const ca = await person('ais-ca');
    const asha = await person('ais-asha');
    const clientId = await grant(asha, ca);
    text.current = SYNTHETIC;

    const first = await runAsVerified(ca.userId, () => importAis(ca.userId, clientId, { buffer: PDF('a'), fileName: 'ais.pdf' }));
    expect(first.duplicate).toBe(false);
    const again = await runAsVerified(ca.userId, () => importAis(ca.userId, clientId, { buffer: PDF('a'), fileName: 'ais.pdf' }));
    expect(again).toEqual({ id: first.id, duplicate: true });

    const list = await runAsVerified(ca.userId, () => listAis(ca.userId, clientId));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ financialYear: '2025-26', rows: 1, unreadRows: 0, parserVersion: 'ais.pdf.v1' });

    const audit = await runAsSystem(() => prisma.caAuditLog.findMany({ where: { clientId, action: 'AIS_IMPORTED' } }));
    expect(audit).toHaveLength(1);
    expect(audit[0]!.summary).toMatch(/FY 2025-26/);
  });

  it('keeps the statement from the client and from other CAs', async () => {
    const ca = await person('ais-ca2');
    const other = await person('ais-other');
    const asha = await person('ais-asha2');
    const clientId = await grant(asha, ca);
    text.current = SYNTHETIC;
    const { id } = await runAsVerified(ca.userId, () => importAis(ca.userId, clientId, { buffer: PDF('b'), fileName: 'ais.pdf' }));

    expect(await runAsUser(asha.userId, () => prisma.aisStatement.count())).toBe(0);
    expect(await runAsUser(other.userId, () => prisma.aisStatement.count())).toBe(0);
    await expect(runAsVerified(other.userId, () => getAis(other.userId, clientId, id))).rejects.toThrow(/not yours/i);
    await expect(runAsVerified(other.userId, () => importAis(other.userId, clientId, { buffer: PDF('c'), fileName: 'x.pdf' }))).rejects.toThrow(/not yours/i);
  });

  it('refuses a CA who has view-only access', async () => {
    const ca = await person('ais-ca3');
    const asha = await person('ais-asha3');
    const clientId = await grant(asha, ca, false);
    text.current = SYNTHETIC;
    await expect(runAsVerified(ca.userId, () => importAis(ca.userId, clientId, { buffer: PDF('d'), fileName: 'x.pdf' }))).rejects.toThrow(/view-only/i);
  });

  it('asks for the password, then opens the PDF with it', async () => {
    const ca = await person('ais-ca4');
    const asha = await person('ais-asha4');
    const clientId = await grant(asha, ca);
    text.current = 'LOCKED';
    await expect(runAsVerified(ca.userId, () => importAis(ca.userId, clientId, { buffer: PDF('e'), fileName: 'x.pdf' }))).rejects.toThrow(/password protected/i);
    await expect(runAsVerified(ca.userId, () => importAis(ca.userId, clientId, { buffer: PDF('e'), fileName: 'x.pdf', password: 'wrong' }))).rejects.toThrow(/did not open/i);
    const ok = await runAsVerified(ca.userId, () => importAis(ca.userId, clientId, { buffer: PDF('e'), fileName: 'x.pdf', password: 'right' }));
    expect(ok.duplicate).toBe(false);
  });

  it('refuses a PDF that is not an AIS, and one whose year cannot be read', async () => {
    const ca = await person('ais-ca5');
    const asha = await person('ais-asha5');
    const clientId = await grant(asha, ca);
    text.current = 'Form 16 salary certificate '.repeat(10);
    await expect(runAsVerified(ca.userId, () => importAis(ca.userId, clientId, { buffer: PDF('f'), fileName: 'x.pdf' }))).rejects.toThrow(/does not look like/i);
    text.current = SYNTHETIC.replace('Financial Year 2025-26', 'Year');
    await expect(runAsVerified(ca.userId, () => importAis(ca.userId, clientId, { buffer: PDF('g'), fileName: 'x.pdf' }))).rejects.toThrow(/financial year/i);
    const ok = await runAsVerified(ca.userId, () => importAis(ca.userId, clientId, { buffer: PDF('g'), fileName: 'x.pdf', financialYear: '2025-26' }));
    expect(ok.duplicate).toBe(false);
  });

  it('compares AIS interest with the books for the same year, and deletes on request', async () => {
    const ca = await person('ais-ca6');
    const asha = await person('ais-asha6');
    const clientId = await grant(asha, ca);
    text.current = SYNTHETIC;
    const { id } = await runAsVerified(ca.userId, () => importAis(ca.userId, clientId, { buffer: PDF('h'), fileName: 'x.pdf' }));

    const portfolio = await runAsSystem(() => prisma.portfolio.create({ data: { userId: asha.userId, name: 'AIS test' } }));
    cleanups.push(() => runAsSystem(async () => {
      await prisma.transaction.deleteMany({ where: { portfolioId: portfolio.id } });
      await prisma.portfolio.delete({ where: { id: portfolio.id } });
    }));
    const t = (date: string, amt: string) => ({
      portfolioId: portfolio.id, assetClass: 'FIXED_DEPOSIT' as const, transactionType: 'INTEREST_RECEIVED' as const,
      assetName: 'TEST FD', assetKey: 'name:test-fd', tradeDate: new Date(`${date}T00:00:00Z`),
      quantity: '1', price: amt, grossAmount: amt, netAmount: amt,
    });
    await runAsSystem(() => prisma.transaction.createMany({ data: [t('2025-06-30', '6000.00'), t('2026-03-31', '3000.00'), t('2026-04-01', '777.00')] }));

    const got = await runAsVerified(ca.userId, () => getAis(ca.userId, clientId, id));
    // 9,000 in FY 2025-26 (the 1 April 2026 receipt belongs to the next year).
    expect(got.reconciliation.lines).toEqual([
      { head: 'INTEREST', aisAmount: '10000.00', booksAmount: '9000.00', difference: '1000.00', status: 'AIS_HIGHER' },
    ]);

    await runAsVerified(ca.userId, () => deleteAis(ca.userId, clientId, id));
    expect(await runAsVerified(ca.userId, () => listAis(ca.userId, clientId))).toEqual([]);
  });
});
