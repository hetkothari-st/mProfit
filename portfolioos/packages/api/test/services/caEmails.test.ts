import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';

const sendEmail = vi.hoisted(() => vi.fn());
vi.mock('../../src/services/notifications/email.service.js', async (orig) => ({
  ...(await orig<typeof import('../../src/services/notifications/email.service.js')>()),
  sendEmail,
}));

import { createTestScope, prisma, type TestScope } from '../helpers/db.js';
import { runAsSystem, runAsUser } from '../../src/lib/requestContext.js';
import { inviteProfessional, acceptProfessionalInvitation } from '../../src/services/ca/caAccess.service.js';
import { inviteStaff, resendStaffInvite } from '../../src/services/ca/caFirmSeats.service.js';
import { requestDocument } from '../../src/services/ca/caDocumentRequests.service.js';
import { savePracticeProfile, createInvoice, cancelInvoice } from '../../src/services/ca/caInvoice.service.js';
import { emailStaffInvite, emailDocumentRequest, emailInvoice } from '../../src/services/ca/caEmails.service.js';

/**
 * Practice emails: a staff invitation, a request for a document, an invoice.
 * The mailer is mocked; what is checked is who it goes to, what it says, what
 * it must not say, and the limits.
 */

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});
beforeEach(() => {
  sendEmail.mockReset().mockResolvedValue({ sent: true, messageId: 'm1' });
});

async function person(label: string, name?: string): Promise<TestScope & { email: string }> {
  const scope = await createTestScope(label);
  cleanups.push(scope.cleanup);
  if (name) await runAsSystem(() => prisma.user.update({ where: { id: scope.userId }, data: { name } }));
  const user = await runAsSystem(() =>
    prisma.user.findUniqueOrThrow({ where: { id: scope.userId }, select: { email: true } }),
  );
  return { ...scope, email: user.email };
}

async function grant(client: TestScope, ca: TestScope & { email: string }): Promise<string> {
  const { client: row, token } = await runAsUser(client.userId, () =>
    inviteProfessional(client.userId, { name: 'Our CA', email: ca.email }),
  );
  cleanups.push(async () => {
    await runAsSystem(async () => {
      await prisma.invoice.deleteMany({ where: { clientId: row.id } });
      await prisma.practiceProfile.deleteMany({ where: { userId: ca.userId } });
      await prisma.documentRequest.deleteMany({ where: { clientId: row.id } });
      await prisma.alert.deleteMany({ where: { userId: client.userId } });
      await prisma.caAuditLog.deleteMany({ where: { clientId: row.id } });
      await prisma.client.deleteMany({ where: { id: row.id } });
    });
  });
  await runAsUser(ca.userId, () => acceptProfessionalInvitation(ca.userId, ca.email, token));
  return row.id;
}

const lastMail = () => sendEmail.mock.calls.at(-1)![0] as {
  to: string; subject: string; html: string; text?: string; replyTo?: string;
  attachments?: Array<{ filename: string; content: Buffer; contentType: string }>;
};

describe('staff invitation email', () => {
  it('goes to the invited address with the join link, replying to the CA', async () => {
    const ca = await person('em-st-ca', 'Iyer & Co.');
    const { seat, token } = await runAsUser(ca.userId, () => inviteStaff(ca.userId, { name: 'Ramesh Kumar', email: 'ramesh@example.test' }));
    cleanups.push(() => runAsSystem(() => prisma.firmSeat.deleteMany({ where: { id: seat.id } })).then(() => undefined));

    const out = await runAsUser(ca.userId, () => emailStaffInvite(ca.userId, seat, token));
    expect(out).toMatchObject({ emailed: true, to: 'ramesh@example.test' });
    const m = lastMail();
    expect(m.to).toBe('ramesh@example.test');
    expect(m.replyTo).toBe(ca.email);
    expect(m.subject).toContain('Iyer & Co.');
    expect(m.html).toContain(`/firm-invite/${token}`);
    expect(m.html).toContain('Hi Ramesh');
    // The fixed parts that make it verifiable are always there.
    expect(m.html).toMatch(/you can ignore it/i);
  });

  it('escapes names and cannot be turned into extra headers', async () => {
    const ca = await person('em-st-esc', 'Evil <script>alert(1)</script>\r\nBcc: x@y.z');
    const { seat, token } = await runAsUser(ca.userId, () => inviteStaff(ca.userId, { name: 'Bob <b>', email: 'bob@example.test' }));
    cleanups.push(() => runAsSystem(() => prisma.firmSeat.deleteMany({ where: { id: seat.id } })).then(() => undefined));
    await runAsUser(ca.userId, () => emailStaffInvite(ca.userId, seat, token));
    const m = lastMail();
    expect(m.html).not.toContain('<script>');
    expect(m.html).not.toContain('<b>');
    expect(m.subject).not.toMatch(/[\r\n]/);
  });

  it('says so, without failing, when the mail could not be sent', async () => {
    sendEmail.mockResolvedValue({ sent: false, reason: 'smtp_not_configured' });
    const ca = await person('em-st-fail');
    const { seat, token } = await runAsUser(ca.userId, () => inviteStaff(ca.userId, { name: 'Ramesh', email: 'r@example.test' }));
    cleanups.push(() => runAsSystem(() => prisma.firmSeat.deleteMany({ where: { id: seat.id } })).then(() => undefined));
    const out = await runAsUser(ca.userId, () => emailStaffInvite(ca.userId, seat, token));
    expect(out.emailed).toBe(false);
    expect(out.note).toMatch(/copy the link/i);
  });

  it('a resend makes a new link and retires the old one', async () => {
    const ca = await person('em-st-resend');
    const first = await runAsUser(ca.userId, () => inviteStaff(ca.userId, { name: 'Ramesh', email: 'r2@example.test' }));
    cleanups.push(() => runAsSystem(() => prisma.firmSeat.deleteMany({ where: { id: first.seat.id } })).then(() => undefined));
    const again = await runAsUser(ca.userId, () => resendStaffInvite(ca.userId, first.seat.id));
    expect(again.token).not.toBe(first.token);
    const row = await runAsSystem(() => prisma.firmSeat.findUniqueOrThrow({ where: { id: first.seat.id } }));
    expect(row.inviteTokenHash).not.toBeNull();
    expect(row.inviteExpiresAt!.getTime()).toBeGreaterThan(Date.now());
    await expect(runAsUser(ca.userId, () => resendStaffInvite(ca.userId, 'nope'))).rejects.toThrow();
  });

  it('stops after twenty in an hour', async () => {
    const ca = await person('em-st-limit');
    const ids: string[] = [];
    for (let i = 0; i < 21; i++) {
      const r = await runAsUser(ca.userId, () => inviteStaff(ca.userId, { name: `S${i}`, email: `s${i}-lim@example.test` }));
      ids.push(r.seat.id);
      if (i === 20) {
        const out = await runAsUser(ca.userId, () => emailStaffInvite(ca.userId, r.seat, r.token));
        expect(out.emailed).toBe(false);
        expect(out.note).toMatch(/lot of|shortly/i);
      }
    }
    cleanups.push(() => runAsSystem(() => prisma.firmSeat.deleteMany({ where: { id: { in: ids } } })).then(() => undefined));
  });
});

describe('document request email', () => {
  it('goes to the client’s account address, naming the CA and the document', async () => {
    const ca = await person('em-dr-ca', 'Ramesh Iyer');
    const asha = await person('em-dr-asha', 'Asha Verma');
    const clientId = await grant(asha, ca);
    const req = await runAsUser(ca.userId, () =>
      requestDocument(ca.userId, clientId, { title: 'Form 16', financialYear: '2025-26', dueDate: '2026-06-15', note: 'From <b>HR</b>' }),
    );
    const out = await runAsUser(ca.userId, () => emailDocumentRequest(ca.userId, req.id));
    expect(out).toMatchObject({ emailed: true, to: asha.email });
    const m = lastMail();
    expect(m.to).toBe(asha.email);
    expect(m.replyTo).toBe(ca.email);
    expect(m.subject).toContain('Form 16');
    expect(m.subject).toContain('Ramesh Iyer');
    expect(m.html).toContain('Form 16');
    expect(m.html).toContain('FY 2025-26');
    expect(m.html).toContain('15/06/2026');
    expect(m.html).toContain('/settings/professional-access');
    expect(m.html).not.toContain('<b>HR</b>'); // the CA's note is text, never HTML
  });

  it('does not email a request that is not the caller’s', async () => {
    const ca = await person('em-dr-own-ca');
    const other = await person('em-dr-own-other');
    const asha = await person('em-dr-own-asha');
    const clientId = await grant(asha, ca);
    const req = await runAsUser(ca.userId, () => requestDocument(ca.userId, clientId, { title: 'Form 16' }));
    await expect(runAsUser(other.userId, () => emailDocumentRequest(other.userId, req.id))).rejects.toThrow();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('never fails the request when the mail fails', async () => {
    sendEmail.mockRejectedValue(new Error('smtp down'));
    const ca = await person('em-dr-fail-ca');
    const asha = await person('em-dr-fail-asha');
    const clientId = await grant(asha, ca);
    const req = await runAsUser(ca.userId, () => requestDocument(ca.userId, clientId, { title: 'Form 16' }));
    const out = await runAsUser(ca.userId, () => emailDocumentRequest(ca.userId, req.id));
    expect(out.emailed).toBe(false);
    expect(out.note).toMatch(/inbox/i);
  });
});

describe('invoice email', () => {
  async function invoiceFor(label: string) {
    const ca = await person(`${label}-ca`, 'Ramesh Iyer');
    const asha = await person(`${label}-asha`, 'Asha Verma');
    const clientId = await grant(asha, ca);
    await runAsUser(ca.userId, () =>
      savePracticeProfile(ca.userId, { firmName: 'Iyer & Co.', address: 'Pune', stateCode: '27', gstin: null }),
    );
    const inv = await runAsUser(ca.userId, () =>
      createInvoice(ca.userId, { clientId, invoiceDate: '2026-07-20', buyerName: 'Asha Verma', lines: [{ description: 'ITR filing', amount: '5000' }] }),
    );
    return { ca, asha, clientId, inv };
  }

  it('sends the PDF to the client’s address on record, and records it', async () => {
    const { ca, asha, inv } = await invoiceFor('em-iv');
    const out = await runAsUser(ca.userId, () => emailInvoice(ca.userId, inv.id));
    expect(out).toMatchObject({ emailed: true, to: asha.email });
    const m = lastMail();
    expect(m.to).toBe(asha.email);
    expect(m.replyTo).toBe(ca.email);
    expect(m.subject).toBe(`Invoice ${inv.number} from Iyer & Co.`);
    expect(m.attachments).toHaveLength(1);
    expect(m.attachments![0]!.contentType).toBe('application/pdf');
    expect(m.attachments![0]!.content.subarray(0, 5).toString()).toBe('%PDF-');
    expect(m.attachments![0]!.filename).toBe(`${inv.number.replace(/\//g, '-')}.pdf`);

    const row = await runAsSystem(() => prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } }));
    expect(row.emailCount).toBe(1);
    expect(row.lastEmailedTo).toBe(asha.email);
    expect(row.lastEmailedAt).not.toBeNull();
    const trail = await runAsSystem(() => prisma.caAuditLog.findMany({ where: { clientId: inv.clientId, action: 'INVOICE_EMAILED' } }));
    expect(trail).toHaveLength(1);
  });

  it('counts only emails that went out, and stops at five per invoice', async () => {
    const { ca, inv } = await invoiceFor('em-iv-cap');
    sendEmail.mockResolvedValueOnce({ sent: false, reason: 'boom' });
    const failed = await runAsUser(ca.userId, () => emailInvoice(ca.userId, inv.id));
    expect(failed.emailed).toBe(false);
    expect((await runAsSystem(() => prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } }))).emailCount).toBe(0);

    for (let i = 0; i < 5; i++) await runAsUser(ca.userId, () => emailInvoice(ca.userId, inv.id));
    const sixth = await runAsUser(ca.userId, () => emailInvoice(ca.userId, inv.id));
    expect(sixth.emailed).toBe(false);
    expect(sixth.note).toMatch(/5 times/);
    expect(sendEmail).toHaveBeenCalledTimes(6); // 1 failed + 5 sent; the sixth never tried
  });

  it('refuses a cancelled invoice and someone else’s', async () => {
    const { ca, inv } = await invoiceFor('em-iv-ref');
    const other = await person('em-iv-ref-other');
    await expect(runAsUser(other.userId, () => emailInvoice(other.userId, inv.id))).rejects.toThrow();
    await runAsUser(ca.userId, () => cancelInvoice(ca.userId, inv.id));
    const out = await runAsUser(ca.userId, () => emailInvoice(ca.userId, inv.id));
    expect(out.emailed).toBe(false);
    expect(out.note).toMatch(/cancelled/i);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('says when the client has no email on record, instead of sending anywhere', async () => {
    const ca = await person('em-iv-noemail-ca');
    const placeholder = await person('em-iv-noemail-user');
    const record = await runAsSystem(() =>
      prisma.client.create({ data: { advisorId: ca.userId, userId: placeholder.userId, name: 'Kept record', kind: 'SHADOW', status: 'ACTIVE' } }),
    );
    cleanups.push(async () => {
      await runAsSystem(async () => {
        await prisma.invoice.deleteMany({ where: { clientId: record.id } });
        await prisma.practiceProfile.deleteMany({ where: { userId: ca.userId } });
        await prisma.client.deleteMany({ where: { id: record.id } });
      });
    });
    await runAsUser(ca.userId, () => savePracticeProfile(ca.userId, { firmName: 'Iyer', address: 'Pune', stateCode: '27', gstin: null }));
    const inv = await runAsUser(ca.userId, () =>
      createInvoice(ca.userId, { clientId: record.id, invoiceDate: '2026-07-20', buyerName: 'Kept', lines: [{ description: 'x', amount: '100' }] }),
    );
    const out = await runAsUser(ca.userId, () => emailInvoice(ca.userId, inv.id));
    expect(out).toMatchObject({ emailed: false, to: null });
    expect(out.note).toMatch(/no email/i);
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
