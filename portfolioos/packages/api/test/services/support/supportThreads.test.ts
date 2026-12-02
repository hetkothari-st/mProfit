import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { prisma } from '../../../src/lib/prisma.js';
import { runAsSystem } from '../../../src/lib/requestContext.js';
import { createTestScope, type TestScope } from '../../helpers/db.js';
import {
  addUserMessage,
  adminGetThread,
  adminReply,
  adminUpdateTicket,
  countMyUnread,
  createTicket,
  getMyThread,
  ingestSupportEmail,
  listMyTickets,
  setMyResolved,
} from '../../../src/services/support/support.service.js';
import { extractTicketRef, stripQuotedReply } from '../../../src/services/support/supportEmailParse.js';
import { isReplySubject } from '../../../src/jobs/supportInboxJob.js';
import { ticketRef } from '../../../src/services/support/supportEmail.template.js';

describe('support email parsing', () => {
  it('finds the ticket reference in a reply subject', () => {
    expect(extractTicketRef('Re: [Support a1b2c3] Login broken')).toBe('A1B2C3');
    expect(extractTicketRef('Re: [Support ABC123] Re: [Support ABC123] x')).toBe('ABC123');
    expect(extractTicketRef('Hello there')).toBeNull();
  });

  it('only treats Re:/Fwd: mail as a reply, so our own notifications are ignored', () => {
    expect(isReplySubject('Re: [Support A1B2C3] x')).toBe(true);
    expect(isReplySubject('RE: [Support A1B2C3] x')).toBe(true);
    expect(isReplySubject('[Support A1B2C3] x')).toBe(false);
  });

  it('cuts the quoted earlier message', () => {
    expect(stripQuotedReply('Fixed, please retry.\n\nOn Tue, 1 Dec 2026 at 10:00, EveryPaisa <a@b.c> wrote:\n> hello')).toBe('Fixed, please retry.');
    expect(stripQuotedReply('Thanks\n-----Original Message-----\nFrom: x')).toBe('Thanks');
    expect(stripQuotedReply('Done\n> quoted\n> more')).toBe('Done');
    expect(stripQuotedReply('Line one\nLine two')).toBe('Line one\nLine two');
  });

  it('keeps the text when everything is quoted', () => {
    expect(stripQuotedReply('> only a quote')).toBe('> only a quote');
  });
});

describe('support conversations', () => {
  let a: TestScope;
  let b: TestScope;
  let ticketId = '';

  beforeAll(async () => {
    a = await createTestScope('support-a');
    b = await createTestScope('support-b');
  });
  afterAll(async () => {
    await runAsSystem(() => prisma.supportTicket.deleteMany({ where: { userId: { in: [a.userId, b.userId] } } }));
    await a.cleanup();
    await b.cleanup();
  });

  it('opens a ticket with a reference and nothing unread', async () => {
    await a.runAs(async () => {
      const t = await createTicket(a.userId, { topic: 'BUG', subject: 'Chart is blank', message: 'The dashboard chart is empty.' });
      ticketId = t.id;
      expect(t.ref).toBe(ticketRef(t.id));
      expect(t.unread).toBe(false);
      expect(await countMyUnread(a.userId)).toBe(0);
    });
  });

  it('a team reply shows in the thread as unread, moves the ticket on, and opening it clears the badge', async () => {
    const thread = await adminReply(ticketId, 'Fixed, please refresh.');
    expect(thread.status).toBe('IN_PROGRESS');
    expect(thread.messages.map((m) => [m.author, m.body])).toEqual([['TEAM', 'Fixed, please refresh.']]);
    await a.runAs(async () => {
      expect((await listMyTickets(a.userId))[0]!.unread).toBe(true);
      expect(await countMyUnread(a.userId)).toBe(1);
      const opened = await getMyThread(a.userId, ticketId);
      expect(opened.messages).toHaveLength(1);
      expect(opened.unread).toBe(false);
      expect(await countMyUnread(a.userId)).toBe(0);
    });
  });

  it('the user replies, then marks it resolved; a later reply reopens it', async () => {
    await a.runAs(async () => {
      const replied = await addUserMessage(a.userId, ticketId, 'Works now, thanks.');
      expect(replied.messages.map((m) => m.author)).toEqual(['TEAM', 'USER']);
      const done = await setMyResolved(a.userId, ticketId, true);
      expect(done.status).toBe('RESOLVED');
      expect(done.resolvedBy).toBe('USER');
      const again = await addUserMessage(a.userId, ticketId, 'Actually it broke again.');
      expect(again.status).toBe('OPEN');
      expect(again.resolvedBy).toBeNull();
    });
  });

  it('the team can resolve too, and the user sees who did', async () => {
    const updated = await adminUpdateTicket(ticketId, { status: 'RESOLVED' });
    expect(updated.status).toBe('RESOLVED');
    await a.runAs(async () => {
      const t = await getMyThread(a.userId, ticketId);
      expect(t.resolvedBy).toBe('TEAM');
    });
    const alerts = await runAsSystem(() => prisma.alert.count({ where: { userId: a.userId } }));
    expect(alerts).toBeGreaterThanOrEqual(2);
  });

  it('another user cannot read, reply to or resolve it', async () => {
    await b.runAs(async () => {
      await expect(getMyThread(b.userId, ticketId)).rejects.toThrow();
      await expect(addUserMessage(b.userId, ticketId, 'hello')).rejects.toThrow();
      await expect(setMyResolved(b.userId, ticketId, true)).rejects.toThrow();
      expect(await listMyTickets(b.userId)).toEqual([]);
    });
  });

  it('a reply that arrives by email is added once, as the team or as the user', async () => {
    const ref = ticketRef(ticketId);
    const userEmail = (await runAsSystem(() => prisma.user.findUniqueOrThrow({ where: { id: a.userId } }))).email;
    // Someone unrelated: ignored.
    expect(await ingestSupportEmail({ fromEmail: 'stranger@example.com', ref, text: 'hi', messageId: '<m0@x>' })).toBe('unknown_sender');
    // The person who asked.
    expect(await ingestSupportEmail({ fromEmail: userEmail, ref, text: 'Reply by email', messageId: '<m1@x>' })).toBe('added_user');
    // The same email again.
    expect(await ingestSupportEmail({ fromEmail: userEmail, ref, text: 'Reply by email', messageId: '<m1@x>' })).toBe('duplicate');
    // No such ticket.
    expect(await ingestSupportEmail({ fromEmail: userEmail, ref: 'ZZZZZZ', text: 'x', messageId: '<m2@x>' })).toBe('no_ticket');
    const thread = await adminGetThread(ticketId);
    const last = thread.messages[thread.messages.length - 1]!;
    expect([last.author, last.source, last.body]).toEqual(['USER', 'EMAIL', 'Reply by email']);
  });
});
