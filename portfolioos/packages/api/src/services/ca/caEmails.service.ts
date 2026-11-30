import type { Request } from 'express';
import { formatDateIST, formatINR } from '@everypaisa/shared';
import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';
import { prisma, runInTransaction } from '../../lib/prisma.js';
import { ForbiddenError, NotFoundError } from '../../lib/errors.js';
import { sendEmail } from '../notifications/email.service.js';
import {
  renderDocumentRequestEmail,
  renderInvoiceEmail,
  renderStaffInviteEmail,
} from '../notifications/caPracticeEmail.template.js';
import { actsForClient } from './caAccess.service.js';
import { recordCaAudit } from './caAudit.service.js';
import { getInvoice, renderInvoicePdf } from './caInvoice.service.js';

/**
 * The emails a CA's practice sends from inside the app: a staff invitation, a
 * request for a document, and an invoice.
 *
 * Each is sent AFTER the thing it announces already exists, and a failed send
 * never undoes it: the staff link is still shown, the request still sits in
 * the client's inbox, the invoice PDF can still be downloaded. What comes back
 * says plainly whether the email went and, if not, what to do instead.
 *
 * They leave our SMTP domain, so each is bounded the same way the client
 * invitation is: fixed wording the sender cannot edit away, replies going to
 * the person who sent it, and a modest hourly cap per sender. An invoice goes
 * only to the address already on record for that client, never one typed in.
 */

export interface EmailOutcome {
  emailed: boolean;
  /** Where it went, or would have gone; null when there was nowhere to send it. */
  to: string | null;
  /** In words the sender can act on; null when it went. */
  note: string | null;
}

const MAX_STAFF_INVITES_PER_HOUR = 20;
const MAX_DOCUMENT_REQUESTS_PER_HOUR = 30;
const MAX_INVOICE_EMAILS_PER_HOUR = 20;
const MAX_EMAILS_PER_INVOICE = 5;

const hourAgo = () => new Date(Date.now() - 60 * 60 * 1000);
const base = () => env.FRONTEND_URL.replace(/\/$/, '');
const logo = () => `${base()}/brand/everypaisa-mark.png`;

async function sender(userId: string): Promise<{ name: string; email: string }> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true } });
  if (!user) throw new NotFoundError('User not found.');
  return { name: user.name || user.email, email: user.email };
}

/** Send, and turn every way it can fail into one outcome. Never throws. */
async function deliver(
  mail: Parameters<typeof sendEmail>[0],
  failureNote: string,
): Promise<{ ok: true } | { ok: false; note: string }> {
  try {
    const result = await sendEmail(mail);
    if (result.sent) return { ok: true };
    logger.warn({ to: mail.to, reason: result.reason }, '[ca] practice email not sent');
  } catch (err) {
    logger.error({ err, to: mail.to }, '[ca] practice email failed');
  }
  return { ok: false, note: failureNote };
}

// ─── Staff invitation ─────────────────────────────────────────────────

export async function emailStaffInvite(
  ownerId: string,
  seat: { id: string; name: string; invitedEmail: string; inviteExpiresAt: string | null },
  token: string,
): Promise<EmailOutcome> {
  const failure = 'The email could not be sent just now. Copy the link and send it yourself.';
  const touched = await prisma.firmSeat.count({ where: { firmOwnerId: ownerId, updatedAt: { gte: hourAgo() } } });
  if (touched > MAX_STAFF_INVITES_PER_HOUR) {
    return {
      emailed: false,
      to: seat.invitedEmail,
      note: 'You have sent a lot of invitations in the last hour. Copy the link and send it yourself, or try again shortly.',
    };
  }
  const firm = await sender(ownerId);
  const mail = renderStaffInviteEmail({
    logoUrl: logo(),
    staffName: seat.name,
    firm,
    acceptUrl: `${base()}/firm-invite/${token}`,
    expiresOn: seat.inviteExpiresAt ? formatDateIST(seat.inviteExpiresAt) : '',
  });
  const r = await deliver(
    { to: seat.invitedEmail, subject: mail.subject, html: mail.html, text: mail.text, replyTo: firm.email },
    failure,
  );
  return r.ok ? { emailed: true, to: seat.invitedEmail, note: null } : { emailed: false, to: seat.invitedEmail, note: r.note };
}

// ─── Document request ─────────────────────────────────────────────────

export async function emailDocumentRequest(callerId: string, requestId: string): Promise<EmailOutcome> {
  const request = await prisma.documentRequest.findUnique({
    where: { id: requestId },
    include: {
      client: {
        select: {
          id: true,
          advisorId: true,
          name: true,
          email: true,
          kind: true,
          initiatedBy: true,
          clientUser: { select: { name: true, email: true } },
        },
      },
    },
  });
  if (!request || !(await actsForClient(callerId, request.client))) {
    throw new ForbiddenError('That request is not yours.');
  }
  const stillInbox = 'The email could not be sent. They will still see the request in their inbox.';

  const to = clientAddress(request.client);
  if (!to) return { emailed: false, to: null, note: 'This client has no email on record. They will still see the request in their inbox.' };

  const sent = await prisma.documentRequest.count({
    where: { requestedByUserId: callerId, createdAt: { gte: hourAgo() } },
  });
  if (sent > MAX_DOCUMENT_REQUESTS_PER_HOUR) {
    return { emailed: false, to, note: 'You have sent a lot of requests in the last hour, so this one was not emailed. They will still see it in their inbox.' };
  }

  const advisor = await sender(callerId);
  const mail = renderDocumentRequestEmail({
    logoUrl: logo(),
    clientName: displayName(request.client),
    advisor,
    title: request.title,
    financialYear: request.financialYear,
    neededBy: request.dueDate ? formatDateIST(request.dueDate) : null,
    note: request.note,
    openUrl: `${base()}/settings/professional-access`,
  });
  const r = await deliver(
    { to, subject: mail.subject, html: mail.html, text: mail.text, replyTo: advisor.email },
    stillInbox,
  );
  return r.ok ? { emailed: true, to, note: null } : { emailed: false, to, note: r.note };
}

// ─── Invoice ──────────────────────────────────────────────────────────

export async function emailInvoice(callerId: string, invoiceId: string, req?: Request): Promise<EmailOutcome> {
  const dto = await getInvoice(callerId, invoiceId); // refuses an invoice that is not the caller's
  const row = await prisma.invoice.findUniqueOrThrow({
    where: { id: invoiceId },
    select: {
      emailCount: true,
      client: {
        select: {
          id: true, userId: true, name: true, email: true, kind: true, initiatedBy: true,
          clientUser: { select: { name: true, email: true } },
        },
      },
    },
  });
  const pdfNote = 'The email could not be sent just now. Download the PDF and send it yourself.';

  if (dto.status === 'CANCELLED') return { emailed: false, to: null, note: 'This invoice is cancelled, so it was not emailed.' };
  const to = clientAddress(row.client);
  if (!to) return { emailed: false, to: null, note: 'This client has no email on record. Download the PDF and send it yourself.' };
  if (row.emailCount >= MAX_EMAILS_PER_INVOICE) {
    return { emailed: false, to, note: `This invoice has already been emailed ${MAX_EMAILS_PER_INVOICE} times. Download the PDF and send it yourself.` };
  }
  const lately = await prisma.invoice.count({ where: { advisorId: callerId, lastEmailedAt: { gte: hourAgo() } } });
  if (lately >= MAX_INVOICE_EMAILS_PER_HOUR) {
    return { emailed: false, to, note: 'You have emailed a lot of invoices in the last hour. Try again shortly.' };
  }

  const advisor = await sender(callerId);
  const pdf = await renderInvoicePdf(dto);
  const mail = renderInvoiceEmail({
    logoUrl: logo(),
    clientName: displayName(row.client),
    firm: { name: dto.seller.firmName, email: advisor.email },
    number: dto.number,
    total: formatINR(dto.total),
    date: formatDateIST(dto.invoiceDate),
    senderName: advisor.name,
  });
  const r = await deliver(
    {
      to,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      replyTo: advisor.email,
      attachments: [{ filename: `${dto.number.replace(/\//g, '-')}.pdf`, content: pdf, contentType: 'application/pdf' }],
    },
    pdfNote,
  );
  if (!r.ok) return { emailed: false, to, note: r.note };

  // Written after the fact: the mail has gone and a rollback could not recall it.
  await runInTransaction(async (tx) => {
    await tx.invoice.update({
      where: { id: invoiceId },
      data: { emailCount: { increment: 1 }, lastEmailedAt: new Date(), lastEmailedTo: to },
    });
    if (row.client.userId) {
      await recordCaAudit(
        tx,
        { actorUserId: callerId, subjectUserId: row.client.userId, clientId: row.client.id, req },
        {
          action: 'INVOICE_EMAILED',
          resourceType: 'Invoice',
          resourceId: invoiceId,
          summary: `Your CA emailed you invoice ${dto.number}.`,
        },
      );
    }
  });
  return { emailed: true, to, note: null };
}

// ─── Who a client is, and where to write to them ──────────────────────

type ClientLike = {
  name: string;
  email: string | null;
  kind: 'SHADOW' | 'INVITED';
  clientUser: { name: string | null; email: string } | null;
};

/**
 * The address on record for a client. A record the CA keeps (SHADOW) sits on a
 * placeholder user nobody reads, so only the address the CA typed counts there;
 * a real client is written to at their own account address.
 */
export function clientAddress(c: ClientLike): string | null {
  if (c.kind === 'SHADOW') return c.email?.trim() || null;
  return c.clientUser?.email ?? (c.email?.trim() || null);
}

function displayName(c: ClientLike): string {
  return c.kind === 'SHADOW' ? c.name : c.clientUser?.name || c.name;
}
