import { renderInviteShell, type RenderedInviteEmail } from './caInviteEmail.template.js';

/**
 * The three emails a CA's practice sends from inside the app: a staff
 * invitation, a request for a document, and an invoice.
 *
 * Same rule as the client invitation (caInviteEmail.template): the CA's own
 * words are plain text and escaped; the parts that make the email verifiable —
 * who sent it, why the recipient is getting it, how to ignore it — are rendered
 * here and cannot be edited away. These leave our SMTP domain, so nothing a
 * user types can become HTML or a header.
 */

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** One line, no header injection: subjects are built from user text. */
export const oneLine = (s: string, max = 160) => s.replace(/[\r\n]+/g, ' ').trim().slice(0, max);
const first = (name: string) => name.trim().split(/\s+/)[0] || 'there';

interface Sender {
  name: string;
  email: string;
}

export function renderStaffInviteEmail(input: {
  logoUrl?: string;
  staffName: string;
  firm: Sender;
  acceptUrl: string;
  expiresOn: string;
}): RenderedInviteEmail & { subject: string } {
  const message =
    `Hi ${first(input.staffName)},\n\n` +
    `${input.firm.name} has added you to their practice on EveryPaisa. If you accept below, you'll be able to ` +
    `work on the clients they assign you, within the limits each client has set.\n\n` +
    `Everything you do is recorded under your name, and the client can see it. You'll need two-factor ` +
    `sign-in turned on to open a client's books.`;
  const rendered = renderInviteShell({
    title: 'Join a practice',
    heading: `${input.firm.name} has invited you to join their team`,
    preheader: `${input.firm.name} has added you to their practice. The link expires on ${input.expiresOn}.`,
    closingHtml: `Sent to ${esc(input.staffName)} by ${esc(input.firm.name)} (${esc(input.firm.email)}). If you weren't expecting this, you can ignore it: nothing happens until you accept.`,
    message,
    acceptUrl: input.acceptUrl,
    expiresOn: input.expiresOn,
    logoUrl: input.logoUrl,
    buttonLabel: 'Join the practice',
  });
  return { ...rendered, subject: oneLine(`${input.firm.name} has invited you to join their team on EveryPaisa`) };
}

export function renderDocumentRequestEmail(input: {
  logoUrl?: string;
  clientName: string;
  advisor: Sender;
  title: string;
  financialYear: string | null;
  /** Already formatted, e.g. 15/06/2026. */
  neededBy: string | null;
  note: string | null;
  openUrl: string;
}): RenderedInviteEmail & { subject: string } {
  const what = `${input.title}${input.financialYear ? ` (FY ${input.financialYear})` : ''}`;
  const message =
    `Hi ${first(input.clientName)},\n\n` +
    `${input.advisor.name} has asked you for: ${what}.` +
    (input.neededBy ? ` They need it by ${input.neededBy}.` : '') +
    (input.note ? `\n\nTheir note: ${input.note}` : '') +
    `\n\nYou can upload it, or say it doesn't apply, from Settings › Account access.`;
  const rendered = renderInviteShell({
    title: 'Document request',
    heading: `${input.advisor.name} has asked you for a document`,
    preheader: `${input.advisor.name} needs: ${what}.`,
    closingHtml: `Sent to ${esc(input.clientName)} by ${esc(input.advisor.name)} (${esc(input.advisor.email)}) because they have access to your books on EveryPaisa. You can change or withdraw that access at any time from Settings &rsaquo; Account Access.`,
    message,
    acceptUrl: input.openUrl,
    expiresOn: null,
    logoUrl: input.logoUrl,
    buttonLabel: 'Open Account access',
  });
  return { ...rendered, subject: oneLine(`${input.advisor.name} has asked you for ${input.title}`) };
}

export function renderInvoiceEmail(input: {
  logoUrl?: string;
  clientName: string;
  firm: Sender;
  number: string;
  /** Already formatted, e.g. ₹5,900.00. */
  total: string;
  /** Already formatted, e.g. 20/07/2026. */
  date: string;
  senderName: string;
}): RenderedInviteEmail & { subject: string } {
  const message =
    `Hi ${first(input.clientName)},\n\n` +
    `Please find attached invoice ${input.number} for ${input.total}, dated ${input.date}.\n\n` +
    `— ${input.senderName}`;
  const rendered = renderInviteShell({
    title: `Invoice ${input.number}`,
    heading: `Invoice ${input.number} from ${input.firm.name}`,
    preheader: `${input.total}, dated ${input.date}. The invoice is attached as a PDF.`,
    closingHtml: `Sent to ${esc(input.clientName)} by ${esc(input.firm.name)} (${esc(input.firm.email)}). The invoice is attached as a PDF. Reply to this email to reach them.`,
    message,
    expiresOn: null,
    logoUrl: input.logoUrl,
  });
  return { ...rendered, subject: oneLine(`Invoice ${input.number} from ${input.firm.name}`) };
}
