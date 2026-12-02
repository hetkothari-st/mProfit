import cron from 'node-cron';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { ingestSupportEmail } from '../services/support/support.service.js';
import { extractTicketRef, stripQuotedReply } from '../services/support/supportEmailParse.js';
import { SUPPORT_REPLY_MAX } from '@everypaisa/shared';

/**
 * Reads the support inbox over IMAP so a reply sent by email reaches the ticket: the team's reply to a
 * ticket notification is added to the conversation (and emailed to the user), and the user's reply to a
 * team email is added as theirs. Only "Re:" mail carrying a "[Support A1B2C3]" reference is considered, so
 * the notifications this app sends to the same inbox are never mistaken for replies.
 *
 * Uses the SMTP login unless SUPPORT_IMAP_USER/PASS are set. Does nothing when there are no credentials.
 */
const LOOKBACK_DAYS = 3;
let running = false;

export interface InboxRunResult {
  scanned: number;
  added: number;
  skipped: number;
  errors: number;
}

function credentials(): { user: string; pass: string } | null {
  const user = env.SUPPORT_IMAP_USER ?? env.SMTP_USER;
  const pass = env.SUPPORT_IMAP_PASS ?? env.SMTP_PASS;
  return user && pass ? { user, pass } : null;
}

/** A reply, not the original notification: its subject starts with Re:/Aw: (or Fwd:). */
export function isReplySubject(subject: string): boolean {
  return /^\s*(re|aw|fwd?)\s*:/i.test(subject);
}

export async function runSupportInboxJob(): Promise<InboxRunResult> {
  const result: InboxRunResult = { scanned: 0, added: 0, skipped: 0, errors: 0 };
  const creds = credentials();
  if (!creds || running) return result;
  running = true;
  const client = new ImapFlow({
    host: env.SUPPORT_IMAP_HOST,
    port: env.SUPPORT_IMAP_PORT,
    secure: env.SUPPORT_IMAP_PORT === 993,
    auth: creds,
    logger: false,
  });
  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX');
    try {
      const since = new Date(Date.now() - LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
      const uids = (await client.search({ since, seen: false, subject: '[Support' }, { uid: true })) || [];
      for (const uid of uids) {
        result.scanned++;
        try {
          const head = await client.fetchOne(String(uid), { envelope: true }, { uid: true });
          const subject = head ? head.envelope?.subject ?? '' : '';
          const ref = extractTicketRef(subject);
          if (!ref || !isReplySubject(subject)) {
            result.skipped++;
            continue;
          }
          const full = await client.fetchOne(String(uid), { source: true }, { uid: true });
          if (!full || !full.source) continue;
          const parsed = await simpleParser(full.source as Buffer);
          const fromEmail = parsed.from?.value[0]?.address;
          const messageId = parsed.messageId;
          const text = stripQuotedReply(parsed.text ?? '').slice(0, SUPPORT_REPLY_MAX);
          if (!fromEmail || !messageId || !text) {
            result.skipped++;
            continue;
          }
          const outcome = await ingestSupportEmail({ fromEmail, ref, text, messageId });
          if (outcome === 'added_team' || outcome === 'added_user') result.added++;
          else result.skipped++;
          // Handled (added, a duplicate, or not ours to add): mark read so it is not looked at again.
          if (outcome !== 'unknown_sender') {
            await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true });
          }
        } catch (err) {
          result.errors++;
          logger.error({ err, uid }, '[supportInbox] failed to process a message');
        }
      }
    } finally {
      lock.release();
    }
  } catch (err) {
    result.errors++;
    logger.error({ err }, '[supportInbox] could not read the support inbox');
  } finally {
    running = false;
    try {
      await client.logout();
    } catch (err) {
      logger.warn({ err }, '[supportInbox] logout failed');
    }
  }
  if (result.scanned > 0) logger.info(result, '[supportInbox] run complete');
  return result;
}

export function startSupportInboxJob(): void {
  if (process.env.ENABLE_ALERT_CRONS === 'false') return;
  if (!credentials()) {
    logger.info('[supportInbox] no mail login set; emailed replies will not reach tickets');
    return;
  }
  cron.schedule('*/2 * * * *', () => void runSupportInboxJob());
  logger.info('[supportInbox] reading the support inbox every 2 minutes');
}
