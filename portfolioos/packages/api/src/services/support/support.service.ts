import type { Prisma, SupportAuthor as DbAuthor, SupportStatus as DbStatus, SupportTopic as DbTopic } from '@prisma/client';
import {
  SUPPORT_MAX_PER_HOUR,
  type AdminSupportThreadDTO,
  type AdminSupportTicketDTO,
  type CreateSupportTicketRequest,
  type SupportMessageDTO,
  type SupportThreadDTO,
  type SupportTicketDTO,
} from '@everypaisa/shared';
import { prisma } from '../../lib/prisma.js';
import { runAsSystem, runAsUser } from '../../lib/requestContext.js';
import { logger } from '../../lib/logger.js';
import { env } from '../../config/env.js';
import { NotFoundError, TooManyRequestsError } from '../../lib/errors.js';
import { sendEmail } from '../notifications/email.service.js';
import { sendPushToUser } from '../notifications/webPush.service.js';
import { buildSupportEmail, ticketRef } from './supportEmail.template.js';
import { buildTeamReplyEmail, buildTicketReceiptEmail, buildUserActivityEmail } from './supportEmailBuilders.js';

const HOUR_MS = 3_600_000;
/** A user can follow up on their requests this many times per hour, so a loop cannot flood the inbox. */
const MAX_REPLIES_PER_HOUR = 20;

type Row = Prisma.SupportTicketGetPayload<Record<string, never>>;
type MessageRow = Prisma.SupportMessageGetPayload<Record<string, never>>;

export function ticketLink(ticketId: string): string {
  return `${env.FRONTEND_URL.replace(/\/$/, '')}/support?ticket=${ticketId}`;
}

/** The ticket as its owner sees it: never the team's private note. */
export function toTicketDTO(t: Row): SupportTicketDTO {
  return {
    id: t.id,
    ref: ticketRef(t.id),
    topic: t.topic,
    subject: t.subject,
    message: t.message,
    status: t.status,
    pagePath: t.pagePath,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    resolvedAt: t.resolvedAt ? t.resolvedAt.toISOString() : null,
    resolvedBy: t.resolvedBy,
    lastMessageAt: t.lastMessageAt.toISOString(),
    lastAuthor: t.lastAuthor,
    unread: t.lastAuthor === 'TEAM' && (!t.userSeenAt || t.userSeenAt < t.lastMessageAt),
  };
}

export function toMessageDTO(m: MessageRow): SupportMessageDTO {
  return { id: m.id, author: m.author, source: m.source, body: m.body, createdAt: m.createdAt.toISOString() };
}

/** Only a path: no query string or fragment (those can carry ids or tokens), and bounded in length. */
export function cleanPagePath(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const path = raw.split(/[?#]/)[0]!.trim();
  if (!path.startsWith('/') || path.startsWith('//')) return null;
  return path.slice(0, 120);
}

/** Best effort: a mail failure is logged, never thrown, because the message itself is already saved. */
async function mail(
  to: string,
  content: { subject: string; html: string; text: string },
  replyTo?: string,
): Promise<boolean> {
  try {
    const res = await sendEmail({ to, replyTo, ...content });
    if (!res.sent) logger.warn({ reason: res.reason }, '[support] email not sent');
    return res.sent === true;
  } catch (err) {
    logger.error({ err }, '[support] email failed');
    return false;
  }
}

export async function createTicket(
  userId: string,
  input: CreateSupportTicketRequest,
  now: Date = new Date(),
): Promise<SupportTicketDTO> {
  const recent = await prisma.supportTicket.count({
    where: { userId, createdAt: { gte: new Date(now.getTime() - HOUR_MS) } },
  });
  if (recent >= SUPPORT_MAX_PER_HOUR) {
    throw new TooManyRequestsError(
      'You have sent several requests in the last hour. Please wait a little, or add to a request you already sent by replying to it.',
    );
  }

  const ticket = await prisma.supportTicket.create({
    data: {
      userId,
      topic: input.topic as DbTopic,
      subject: input.subject.trim(),
      message: input.message.trim(),
      pagePath: cleanPagePath(input.pagePath),
      userSeenAt: now,
    },
  });

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true } });
  let delivered = false;
  if (user) {
    // To the team. Replying to this email lands in the support inbox, where it is added to the ticket.
    delivered = await mail(
      env.SUPPORT_EMAIL,
      buildSupportEmail({
        ticketId: ticket.id,
        topic: input.topic,
        subject: ticket.subject,
        message: ticket.message,
        pagePath: ticket.pagePath,
        from: user,
      }),
      env.SUPPORT_EMAIL,
    );
    // To the user: proof it arrived and the reference to quote.
    await mail(
      user.email,
      buildTicketReceiptEmail({ ticketId: ticket.id, subject: ticket.subject, link: ticketLink(ticket.id) }),
      env.SUPPORT_EMAIL,
    );
  }
  if (delivered) {
    await prisma.supportTicket.update({ where: { id: ticket.id }, data: { emailDelivered: true } });
  }
  return toTicketDTO(ticket);
}

export async function listMyTickets(userId: string): Promise<SupportTicketDTO[]> {
  const rows = await prisma.supportTicket.findMany({
    where: { userId },
    orderBy: { lastMessageAt: 'desc' },
    take: 100,
  });
  return rows.map(toTicketDTO);
}

async function ownTicket(userId: string, id: string): Promise<Row> {
  const t = await prisma.supportTicket.findFirst({ where: { id, userId } });
  if (!t) throw new NotFoundError('Support request not found');
  return t;
}

/** The conversation, oldest first. Opening it marks the team's replies as read. */
export async function getMyThread(userId: string, id: string): Promise<SupportThreadDTO> {
  let t = await ownTicket(userId, id);
  const messages = await prisma.supportMessage.findMany({ where: { ticketId: id }, orderBy: { createdAt: 'asc' } });
  if (toTicketDTO(t).unread) {
    t = await prisma.supportTicket.update({ where: { id }, data: { userSeenAt: new Date() } });
  }
  return { ...toTicketDTO(t), messages: messages.map(toMessageDTO) };
}

/** How many of the user's conversations have a team reply they have not opened. */
export async function countMyUnread(userId: string): Promise<number> {
  const rows = await prisma.supportTicket.findMany({
    where: { userId, lastAuthor: 'TEAM' },
    select: { lastMessageAt: true, userSeenAt: true },
  });
  return rows.filter((r) => !r.userSeenAt || r.userSeenAt < r.lastMessageAt).length;
}

export async function addUserMessage(
  userId: string,
  id: string,
  body: string,
  opts: { source?: 'APP' | 'EMAIL'; emailMessageId?: string | null; now?: Date } = {},
): Promise<SupportThreadDTO> {
  const now = opts.now ?? new Date();
  const ticket = await ownTicket(userId, id);
  if (!opts.emailMessageId) {
    const recent = await prisma.supportMessage.count({
      where: { userId, author: 'USER', createdAt: { gte: new Date(now.getTime() - HOUR_MS) } },
    });
    if (recent >= MAX_REPLIES_PER_HOUR) {
      throw new TooManyRequestsError('You have sent a lot of messages in the last hour. Please wait a little.');
    }
  }
  const text = body.trim();
  await prisma.supportMessage.create({
    data: {
      ticketId: id,
      userId,
      author: 'USER',
      source: opts.source ?? 'APP',
      body: text,
      emailMessageId: opts.emailMessageId ?? null,
      createdAt: now,
    },
  });
  // A reply on a resolved request reopens it.
  const reopen = ticket.status === 'RESOLVED';
  await prisma.supportTicket.update({
    where: { id },
    data: {
      lastMessageAt: now,
      lastAuthor: 'USER',
      userSeenAt: now,
      ...(reopen ? { status: 'OPEN', resolvedAt: null, resolvedBy: null } : {}),
    },
  });
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true } });
  if (user) {
    await mail(
      env.SUPPORT_EMAIL,
      buildUserActivityEmail({ ticketId: id, subject: ticket.subject, from: user, kind: 'reply', body: text }),
      env.SUPPORT_EMAIL,
    );
  }
  return getMyThread(userId, id);
}

/** The asker marks their request resolved, or reopens it. The team is told by email. */
export async function setMyResolved(userId: string, id: string, resolved: boolean): Promise<SupportThreadDTO> {
  const ticket = await ownTicket(userId, id);
  if ((ticket.status === 'RESOLVED') !== resolved) {
    await prisma.supportTicket.update({
      where: { id },
      data: resolved
        ? { status: 'RESOLVED', resolvedAt: new Date(), resolvedBy: 'USER', userSeenAt: new Date() }
        : { status: 'OPEN', resolvedAt: null, resolvedBy: null },
    });
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true } });
    if (user) {
      await mail(
        env.SUPPORT_EMAIL,
        buildUserActivityEmail({
          ticketId: id,
          subject: ticket.subject,
          from: user,
          kind: resolved ? 'resolved' : 'reopened',
        }),
        env.SUPPORT_EMAIL,
      );
    }
  }
  return getMyThread(userId, id);
}

// ─── Team (ADMIN) ───────────────────────────────────────────────────────────────

type WithUser = Row & { user: { id: string; name: string | null; email: string } };

function adminDTO(r: WithUser): AdminSupportTicketDTO {
  return { ...toTicketDTO(r), user: r.user, adminNote: r.adminNote, emailDelivered: r.emailDelivered };
}

export async function adminListTickets(filter: { status?: DbStatus } = {}): Promise<AdminSupportTicketDTO[]> {
  const rows = await runAsSystem(() =>
    prisma.supportTicket.findMany({
      where: filter.status ? { status: filter.status } : {},
      include: { user: { select: { id: true, name: true, email: true } } },
      orderBy: { lastMessageAt: 'desc' },
      take: 200,
    }),
  );
  return rows.map(adminDTO);
}

export async function adminGetThread(id: string): Promise<AdminSupportThreadDTO> {
  return runAsSystem(async () => {
    const t = await prisma.supportTicket.findUnique({
      where: { id },
      include: { user: { select: { id: true, name: true, email: true } } },
    });
    if (!t) throw new NotFoundError('Support request not found');
    const messages = await prisma.supportMessage.findMany({ where: { ticketId: id }, orderBy: { createdAt: 'asc' } });
    return { ...adminDTO(t), messages: messages.map(toMessageDTO) };
  });
}

/** Tell the user: an in-app alert and a push, then an email if there is one. Each is best effort. */
async function notifyUser(
  t: { id: string; userId: string },
  alertTitle: string,
  alertBody: string,
  emailContent: { subject: string; html: string; text: string } | null,
  userEmail: string,
): Promise<void> {
  try {
    await runAsUser(t.userId, async () => {
      await prisma.alert.create({
        data: {
          userId: t.userId,
          type: 'CUSTOM',
          title: alertTitle,
          description: alertBody.slice(0, 300),
          triggerDate: new Date(),
          metadata: { kind: 'support_reply', ticketId: t.id, link: `/support?ticket=${t.id}` },
        },
      });
      await sendPushToUser(t.userId, {
        title: alertTitle,
        body: alertBody.slice(0, 120),
        url: `/support?ticket=${t.id}`,
        tag: `support-${t.id}`,
      });
    });
  } catch (err) {
    logger.error({ err, ticketId: t.id }, '[support] in-app notification failed');
  }
  if (emailContent) await mail(userEmail, emailContent, env.SUPPORT_EMAIL);
}

/**
 * The team replies, from the admin screen or by email. The reply is added to the conversation, the request
 * moves to "being looked at" if it was new, and the user is told. `emailMessageId` is set for replies that
 * arrived by email so the same email is never added twice.
 */
export async function adminReply(
  id: string,
  body: string,
  opts: { source?: 'APP' | 'EMAIL'; emailMessageId?: string | null; resolve?: boolean } = {},
): Promise<AdminSupportThreadDTO> {
  const text = body.trim();
  const ticket = await runAsSystem(async () => {
    const t = await prisma.supportTicket.findUnique({
      where: { id },
      include: { user: { select: { id: true, name: true, email: true } } },
    });
    if (!t) throw new NotFoundError('Support request not found');
    const now = new Date();
    await prisma.supportMessage.create({
      data: {
        ticketId: id,
        userId: t.userId,
        author: 'TEAM',
        source: opts.source ?? 'APP',
        body: text,
        emailMessageId: opts.emailMessageId ?? null,
        createdAt: now,
      },
    });
    await prisma.supportTicket.update({
      where: { id },
      data: {
        lastMessageAt: now,
        lastAuthor: 'TEAM',
        ...(opts.resolve
          ? { status: 'RESOLVED', resolvedAt: now, resolvedBy: 'TEAM' }
          : t.status === 'OPEN'
            ? { status: 'IN_PROGRESS' }
            : t.status === 'RESOLVED'
              ? { status: 'IN_PROGRESS', resolvedAt: null, resolvedBy: null }
              : {}),
      },
    });
    return t;
  });
  await notifyUser(
    ticket,
    `Reply to your request: ${ticket.subject.slice(0, 60)}`,
    text,
    buildTeamReplyEmail({ ticketId: id, subject: ticket.subject, body: text, link: ticketLink(id) }),
    ticket.user.email,
  );
  return adminGetThread(id);
}

export async function adminUpdateTicket(
  id: string,
  patch: { status?: DbStatus; adminNote?: string | null },
): Promise<AdminSupportTicketDTO> {
  const { updated, changedToResolved } = await runAsSystem(async () => {
    const existing = await prisma.supportTicket.findUnique({ where: { id }, select: { id: true, status: true } });
    if (!existing) throw new NotFoundError('Support request not found');
    const row = await prisma.supportTicket.update({
      where: { id },
      data: {
        ...(patch.status
          ? {
              status: patch.status,
              resolvedAt: patch.status === 'RESOLVED' ? new Date() : null,
              resolvedBy: patch.status === 'RESOLVED' ? ('TEAM' as DbAuthor) : null,
            }
          : {}),
        ...(patch.adminNote !== undefined
          ? { adminNote: patch.adminNote === null ? null : patch.adminNote.trim() || null }
          : {}),
      },
      include: { user: { select: { id: true, name: true, email: true } } },
    });
    return { updated: row, changedToResolved: patch.status === 'RESOLVED' && existing.status !== 'RESOLVED' };
  });
  if (changedToResolved) {
    await notifyUser(
      updated,
      'Your request was marked resolved',
      `"${updated.subject.slice(0, 80)}" is resolved. Reopen it from Help & support if it is not.`,
      null,
      updated.user.email,
    );
  }
  return adminDTO(updated);
}

// ─── Replies that arrive by email ───────────────────────────────────────────────

/** Addresses whose replies count as the team's. Everyone else must be the person who asked. */
export async function teamEmailSet(): Promise<Set<string>> {
  const set = new Set<string>();
  const add = (v: string | undefined | null) => {
    if (!v) return;
    const inBrackets = /<([^>]+)>/.exec(v)?.[1];
    set.add((inBrackets ?? v).trim().toLowerCase());
  };
  add(env.SUPPORT_EMAIL);
  add(env.SMTP_USER);
  add(env.SMTP_FROM);
  for (const extra of (env.SUPPORT_TEAM_EMAILS ?? '').split(',')) add(extra);
  const admins = await runAsSystem(() => prisma.user.findMany({ where: { role: 'ADMIN' }, select: { email: true } }));
  for (const a of admins) add(a.email);
  return set;
}

export type InboundResult = 'added_team' | 'added_user' | 'duplicate' | 'no_ticket' | 'unknown_sender';

/** One email from the support inbox: find its ticket by the reference in its subject, then add it. */
export async function ingestSupportEmail(input: {
  fromEmail: string;
  ref: string;
  text: string;
  messageId: string;
}): Promise<InboundResult> {
  const from = input.fromEmail.trim().toLowerCase();
  const found = await runAsSystem(async () => {
    const candidates = await prisma.supportTicket.findMany({
      where: { id: { endsWith: input.ref.toLowerCase() } },
      include: { user: { select: { id: true, email: true } } },
      take: 5,
    });
    const dup = await prisma.supportMessage.findUnique({
      where: { emailMessageId: input.messageId },
      select: { id: true },
    });
    return { candidates, dup };
  });
  if (found.dup) return 'duplicate';
  const team = await teamEmailSet();
  const isTeam = team.has(from);
  const ticket = isTeam ? found.candidates[0] : found.candidates.find((t) => t.user.email.toLowerCase() === from);
  if (!ticket) return found.candidates.length === 0 ? 'no_ticket' : 'unknown_sender';
  if (isTeam) {
    await adminReply(ticket.id, input.text, { source: 'EMAIL', emailMessageId: input.messageId });
    return 'added_team';
  }
  await runAsUser(ticket.userId, () =>
    addUserMessage(ticket.userId, ticket.id, input.text, { source: 'EMAIL', emailMessageId: input.messageId }),
  );
  return 'added_user';
}
