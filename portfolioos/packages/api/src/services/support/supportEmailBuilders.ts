import { escapeHtml, ticketRef } from './supportEmail.template.js';

type Mail = { subject: string; html: string; text: string };

const oneLine = (s: string): string => s.replace(/[\r\n]+/g, ' ').trim();
const paragraphs = (text: string): string => `<p>${escapeHtml(text).replace(/\r?\n/g, '<br>')}</p>`;

/** What the user gets when they open a request: proof it arrived, and the reference to quote. */
export function buildTicketReceiptEmail(input: { ticketId: string; subject: string; link: string }): Mail {
  const ref = ticketRef(input.ticketId);
  const subject = oneLine(input.subject);
  return {
    subject: `[Support ${ref}] We got your request: ${subject}`,
    html:
      `<p>Thanks, we have your request <strong>${escapeHtml(ref)}</strong>: ${escapeHtml(subject)}.</p>` +
      `<p>We will reply here and in the app. You can follow it, answer, or mark it resolved at ` +
      `<a href="${escapeHtml(input.link)}">${escapeHtml(input.link)}</a>.</p>` +
      `<p style="color:#64748b;font-size:12px">You can also just reply to this email.</p>`,
    text:
      `We have your request ${ref}: ${subject}.\n` +
      `Follow it, answer or mark it resolved: ${input.link}\n` +
      `You can also just reply to this email.`,
  };
}

/** A reply from the team, as the user receives it. */
export function buildTeamReplyEmail(input: { ticketId: string; subject: string; body: string; link: string }): Mail {
  const ref = ticketRef(input.ticketId);
  const subject = oneLine(input.subject);
  return {
    subject: `[Support ${ref}] Re: ${subject}`,
    html:
      paragraphs(input.body) +
      `<hr><p style="color:#64748b;font-size:12px">Ticket ${escapeHtml(ref)}. Reply to this email to answer, or open it in the app: ` +
      `<a href="${escapeHtml(input.link)}">${escapeHtml(input.link)}</a></p>`,
    text: `${input.body}\n\n--\nTicket ${ref}. Reply to this email to answer, or open it in the app: ${input.link}`,
  };
}

/** A follow-up from the user, or their marking it resolved or reopened, as the team receives it. */
export function buildUserActivityEmail(input: {
  ticketId: string;
  subject: string;
  from: { name: string | null; email: string };
  kind: 'reply' | 'resolved' | 'reopened';
  body?: string;
}): Mail {
  const ref = ticketRef(input.ticketId);
  const subject = oneLine(input.subject);
  const who = input.from.name ? `${input.from.name} <${input.from.email}>` : input.from.email;
  const what = input.kind === 'reply' ? 'replied' : input.kind === 'resolved' ? 'marked this resolved' : 'reopened this';
  return {
    subject: `[Support ${ref}] ${subject}`,
    html:
      `<p><strong>${escapeHtml(who)}</strong> ${what} (ticket ${escapeHtml(ref)}).</p>` +
      (input.body ? paragraphs(input.body) : '') +
      `<p style="color:#64748b;font-size:12px">Reply to this email to answer: it is added to the ticket and emailed to them.</p>`,
    text: `${who} ${what} (ticket ${ref}).\n\n${input.body ?? ''}\n\nReply to this email to answer.`,
  };
}
