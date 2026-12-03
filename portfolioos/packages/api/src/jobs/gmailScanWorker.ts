import { createHash } from 'node:crypto';
import { join, extname } from 'node:path';
import { prisma } from '../lib/prisma.js';
import { runAsSystem, runAsUser } from '../lib/requestContext.js';
import { logger } from '../lib/logger.js';
import { env } from '../config/env.js';
import { uploadRoot } from '../lib/uploadRoot.js';
import {
  buildInsuranceScanQuery,
  buildScanQuery,
  listMessageIdsPage,
  fetchMessageWithAttachments,
  downloadAttachmentBytes,
} from '../ingestion/gmail/gmailMessageLister.js';
import { classifyAttachmentWithLlm } from '../ingestion/gmail/gmailClassifier.js';
import { scoreText } from '../ingestion/gmail/keywords.js';
import { decryptIfNeeded } from '../lib/decryptIfNeeded.js';
import { getGmailScanQueue } from '../lib/queue.js';
import { sweepAutoApprovals } from '../services/gmail/gmailDocApproval.service.js';
import { processInsuranceDocuments } from '../services/insurance/insuranceDocPipeline.js';
import { dropLocalFile, ensureLocalFile, persistBytes } from '../lib/fileStore.js';

const CONCURRENCY = 5;

/**
 * Bull job entry point. Idempotent across phases — every step guards on
 * the row's current status and writes status transitions atomically so
 * a worker crash mid-flight resumes from the same place on retry.
 *
 * The queue calls this with no request context, and every table it touches
 * is row-level-secured: without a context the job was invisible and dropped
 * as "missing", so no Gmail scan ever ran. The owner is looked up as the
 * system, and the scan runs as that user — never as the system, so it can
 * only ever see and write that user's rows.
 */
export async function runScanJob(scanJobId: string): Promise<void> {
  const owner = await runAsSystem(() =>
    prisma.gmailScanJob.findUnique({ where: { id: scanJobId }, select: { userId: true } }),
  );
  if (!owner) {
    logger.warn({ scanJobId }, '[gmailScan] missing job — dropping');
    return;
  }
  await runAsUser(owner.userId, () => runScanJobAsOwner(scanJobId));
}

async function runScanJobAsOwner(scanJobId: string): Promise<void> {
  const job = await prisma.gmailScanJob.findUnique({ where: { id: scanJobId } });
  if (!job) {
    logger.warn({ scanJobId }, '[gmailScan] missing job — dropping');
    return;
  }
  if (job.status === 'CANCELLED' || job.status === 'COMPLETED') return;

  await prisma.gmailScanJob.update({
    where: { id: scanJobId },
    data: { status: 'LISTING', startedAt: job.startedAt ?? new Date() },
  });

  try {
    const messageIds = await collectMessageIds(scanJobId);
    await prisma.gmailScanJob.update({
      where: { id: scanJobId },
      data: { status: 'DOWNLOADING', totalMessages: messageIds.length },
    });

    await processMessages(scanJobId, messageIds);
    await prisma.gmailScanJob.update({
      where: { id: scanJobId },
      data: { status: 'CLASSIFYING' },
    });

    await classifyPending(scanJobId);
    // Auto-approve rules import statements; insurance documents are read
    // and filed by their own pipeline instead.
    if (job.kind !== 'INSURANCE') await sweepAutoApprovals(job.userId, scanJobId);
    if (job.kind === 'INSURANCE') {
      // Read what this scan found. A reading failure must not fail the scan:
      // the documents stay PENDING and the nightly run tries again.
      try {
        await processInsuranceDocuments(job.userId);
      } catch (err) {
        logger.error({ err, scanJobId }, '[gmailScan] reading insurance documents failed');
      }
    }

    await prisma.gmailScanJob.update({
      where: { id: scanJobId },
      data: { status: 'COMPLETED', completedAt: new Date() },
    });
  } catch (err) {
    logger.error({ err, scanJobId }, '[gmailScan] job failed');
    await prisma.gmailScanJob.update({
      where: { id: scanJobId },
      data: {
        status: 'FAILED',
        errorMessage: (err as Error).message,
        completedAt: new Date(),
      },
    });
    throw err;
  }
}

async function collectMessageIds(scanJobId: string): Promise<string[]> {
  const job = await prisma.gmailScanJob.findUniqueOrThrow({ where: { id: scanJobId } });
  const ids: string[] = [];
  let cursor = job.nextPageToken ?? null;
  const query =
    job.kind === 'INSURANCE'
      ? buildInsuranceScanQuery(job.lookbackFrom, job.lookbackTo)
      : buildScanQuery(job.lookbackFrom, job.lookbackTo);
  logger.info({ scanJobId, query, lookbackFrom: job.lookbackFrom, lookbackTo: job.lookbackTo }, '[gmailScan] LISTING start');

  // The cursor is the loop's own condition: Gmail returns a nextPageToken
  // until the last page, and there is always a first page to fetch.
  do {
    if (await isCancelled(scanJobId)) return ids;
    const page = await listMessageIdsPage(job.mailboxId, query, cursor);
    ids.push(...page.ids);
    cursor = page.nextPageToken;
    await prisma.gmailScanJob.update({
      where: { id: scanJobId },
      data: { nextPageToken: cursor },
    });
  } while (cursor);
  logger.info({ scanJobId, total: ids.length }, '[gmailScan] LISTING done');
  return ids;
}

async function processMessages(scanJobId: string, messageIds: string[]): Promise<void> {
  const job = await prisma.gmailScanJob.findUniqueOrThrow({ where: { id: scanJobId } });

  for (const messageId of messageIds) {
    if (await isCancelled(scanJobId)) return;
    const msg = await fetchMessageWithAttachments(job.mailboxId, messageId);
    if (!msg) continue;

    for (const att of msg.attachments) {
      const existing = await prisma.gmailDiscoveredDoc.findUnique({
        where: {
          userId_gmailMessageId_gmailAttachmentId: {
            userId: job.userId,
            gmailMessageId: msg.header.messageId,
            gmailAttachmentId: att.attachmentId,
          },
        },
      });
      if (existing) continue;

      const bytes = await downloadAttachmentBytes(
        job.mailboxId,
        msg.header.messageId,
        att.attachmentId,
      );
      const contentHash = sha256(bytes);

      const dupeImport = await prisma.importJob.findFirst({
        where: { userId: job.userId, contentHash },
        select: { id: true },
      });

      const dupeDoc = await prisma.gmailDiscoveredDoc.findUnique({
        where: { userId_contentHash: { userId: job.userId, contentHash } },
      });
      if (dupeDoc) continue;

      // Only the encrypted copy is written. `storagePath` is where a plain
      // copy is put back (ensureLocalFile) while it's being classified or
      // imported, and removed again after.
      const storagePath = localPathFor(job.userId, msg.header.messageId, att);
      const blobKey = await persistBytes(job.userId, bytes, 'gmail', extname(att.fileName));

      await prisma.gmailDiscoveredDoc.create({
        data: {
          userId: job.userId,
          scanJobId,
          gmailMessageId: msg.header.messageId,
          gmailAttachmentId: att.attachmentId,
          fromAddress: msg.header.fromAddress,
          subject: msg.header.subject,
          receivedAt: msg.header.receivedAt,
          fileName: att.fileName,
          fileSize: att.size,
          mimeType: att.mimeType,
          contentHash,
          storagePath,
          blobKey,
          status: dupeImport ? 'DUPLICATE' : 'CLASSIFYING',
        },
      });
    }

    await prisma.gmailScanJob.update({
      where: { id: scanJobId },
      data: {
        processedMessages: { increment: 1 },
        attachmentsFound: { increment: msg.attachments.length },
      },
    });
  }
}

/**
 * An attachment with not one financial term in its file name, subject,
 * sender or first page (keywords.ts: transaction words, institutions, …) is
 * not a statement. Sorting those without the model keeps a whole-inbox scan
 * — thousands of attachments over twenty years — inside the monthly AI
 * budget; anything with even one term still goes to the model.
 */
export function obviouslyNotFinancial(
  doc: { fileName: string; subject: string; fromAddress: string },
  firstText: string,
): boolean {
  const text = `${doc.fileName.replace(/[_.-]+/g, ' ')} ${doc.subject} ${doc.fromAddress} ${firstText}`;
  return scoreText(text) === 0 && !ALSO_FINANCIAL.test(text);
}

/**
 * Terms the discovery scorer does not weigh but that name a document this app
 * imports — payslips, insurance, demat and fund statements, tax forms,
 * retirement accounts — and the banks, insurers and fund houses that send
 * them. Deliberately broad: a false "maybe" costs one model call, a false
 * "no" loses a statement.
 */
const ALSO_FINANCIAL = new RegExp(
  '\\b(' +
    [
      'pay ?slips?', 'salary', 'wages?', 'ctc', 'form ?16', 'form ?26as', '26as', 'ais', 'itr', 'tax', 'gst',
      'bank', 'banking', 'account', 'a/c', 'passbook', 'cheque', 'deposits?', 'savings', 'overdraft',
      'insurance', 'insurer', 'insured', 'claim', 'renewal', 'health', 'life', 'motor', 'mediclaim', 'cover',
      'cas', 'consolidated', 'portfolio', 'holdings?', 'demat', 'nsdl', 'cdsl', 'depository', 'mutual funds?',
      'units?', 'sip', 'redemption', 'allotment', 'amc', 'brokerage', 'ledger', 'margin', 'equity', 'shares?',
      'bonds?', 'debentures?', 'sgb', 'gold', 'nps', 'pran', 'epf', 'uan', 'ppf', 'provident', 'pension',
      'receipt', 'certificate', 'invoice', 'bill', 'payment', 'refund', 'emi', 'mortgage', 'home loan',
      'credit card', 'card statement', 'rent', 'lease', 'property tax',
      'yes bank', 'baroda', 'canara', 'union bank', 'federal', 'idbi', 'bandhan', 'equitas', 'ujjivan', 'au small',
      'bajaj', 'tata', 'star health', 'niva', 'care health', 'aditya birla', 'max life', 'reliance', 'hdfc life',
      'nippon', 'mirae', 'parag parikh', 'quant', 'uti', 'dsp', 'edelweiss', 'motilal', 'sharekhan', 'icicidirect',
    ].join('|') +
    ')\\b',
  'i',
);

async function classifyPending(scanJobId: string): Promise<void> {
  const job = await prisma.gmailScanJob.findUniqueOrThrow({ where: { id: scanJobId }, select: { userId: true } });
  // This scan's documents, and any an earlier scan left unsorted (when the
  // month's AI budget ran out) — but never those of a scan still running,
  // which is sorting its own.
  const docs = await prisma.gmailDiscoveredDoc.findMany({
    where: {
      status: 'CLASSIFYING',
      OR: [
        { scanJobId },
        { userId: job.userId, scanJob: { status: { in: ['COMPLETED', 'FAILED', 'CANCELLED'] } } },
      ],
    },
  });
  if (docs.length === 0) return;

  const queue = [...docs];
  const inFlight: Promise<void>[] = [];
  for (let i = 0; i < CONCURRENCY; i++) inFlight.push(worker());
  await Promise.all(inFlight);

  async function worker() {
    while (queue.length > 0) {
      if (await isCancelled(scanJobId)) return;
      const doc = queue.shift();
      if (!doc) return;

      const localPath = await ensureLocalFile(doc.userId, doc.blobKey, doc.storagePath);
      const decrypted = await decryptIfNeeded(localPath, {
        fileName: doc.fileName,
        userId: doc.userId,
        allowedKinds: ['pdf', 'xlsx_ooxml', 'xlsx_encrypted', 'xls', 'csv'],
      });
      // Classification only needs the text; the plain-text disk copy goes.
      await dropLocalFile(doc.blobKey, localPath);

      const first4kb = decrypted.ok && decrypted.text ? decrypted.text.slice(0, 4096) : '';

      if (obviouslyNotFinancial(doc, first4kb)) {
        await prisma.gmailDiscoveredDoc.update({
          where: { id: doc.id },
          data: {
            isFinancial: false,
            status: 'NOT_FINANCIAL',
            classifierNotes: 'No financial terms in the file name, subject, sender or first page.',
          },
        });
        await prisma.gmailScanJob.update({
          where: { id: scanJobId },
          data: { attachmentsClassified: { increment: 1 } },
        });
        continue;
      }

      const cls = await classifyAttachmentWithLlm({
        userId: doc.userId,
        fileName: doc.fileName,
        sender: doc.fromAddress,
        subject: doc.subject,
        first4kbText: first4kb,
      });

      if (!cls.ok) {
        if (cls.reason === 'budget_capped') {
          await prisma.gmailScanJob.update({
            where: { id: scanJobId },
            data: { errorMessage: cls.message },
          });
          queue.length = 0;
          return;
        }
        // LLM failed/disabled — surface for manual review and count as kept
        await prisma.gmailDiscoveredDoc.update({
          where: { id: doc.id },
          data: {
            classifierNotes: `${cls.reason}: ${cls.message}`,
            status: 'PENDING_APPROVAL',
            isFinancial: null,
          },
        });
        await prisma.gmailScanJob.update({
          where: { id: scanJobId },
          data: {
            attachmentsClassified: { increment: 1 },
            attachmentsKept: { increment: 1 },
          },
        });
        continue;
      }

      const c = cls.classification;
      const keep = c.is_financial && c.confidence >= 0.4;

      await prisma.gmailDiscoveredDoc.update({
        where: { id: doc.id },
        data: {
          isFinancial: c.is_financial,
          classifiedDocType: c.doc_type,
          classifierConfidence: c.confidence.toFixed(2),
          suggestedParser: c.suggested_parser ?? null,
          classifierNotes: c.reason,
          classifierTokensIn: cls.usage.inputTokens,
          classifierTokensOut: cls.usage.outputTokens,
          status: keep ? 'PENDING_APPROVAL' : 'NOT_FINANCIAL',
        },
      });
      await prisma.gmailScanJob.update({
        where: { id: scanJobId },
        data: {
          attachmentsClassified: { increment: 1 },
          attachmentsKept: keep ? { increment: 1 } : undefined,
        },
      });
    }
  }
}

async function isCancelled(scanJobId: string): Promise<boolean> {
  const j = await prisma.gmailScanJob.findUnique({
    where: { id: scanJobId },
    select: { status: true },
  });
  return j?.status === 'CANCELLED';
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function localPathFor(
  userId: string,
  messageId: string,
  att: { attachmentId: string; fileName: string },
): string {
  const ym = new Date().toISOString().slice(0, 7);
  const dir = join(uploadRoot(), 'gmail-imports', userId, ym);
  const ext = extname(att.fileName) || '.bin';
  const safeMsg = messageId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
  return join(dir, `${safeMsg}-${att.attachmentId.slice(0, 12)}${ext}`);
}

/**
 * Wire the worker to the Bull queue. Called once at API boot.
 */
export function registerGmailScanWorker(): void {
  const q = getGmailScanQueue();
  q.process(env.GMAIL_SCAN_CONCURRENCY, async (job) => {
    const { scanJobId } = job.data;
    await runScanJob(scanJobId);
  });
  logger.info('[gmailScan] worker registered');
}
