import crypto from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { Request } from 'express';
import { prisma, runInTransaction } from '../../../lib/prisma.js';
import { BadRequestError, NotFoundError } from '../../../lib/errors.js';
import { decryptIfNeeded } from '../../../lib/decryptIfNeeded.js';
import { assertCaMayEdit, getCaScope, type CaScope } from '../caAccess.service.js';
import { recordCaAudit } from '../caAudit.service.js';
import { AIS_PARSER_VERSION, NotAisError, parseAisText, type AisParsed } from './aisParser.js';
import { reconcile, type Reconciliation } from './aisReconcile.js';

/**
 * AIS import for a CA's client.
 *
 * The PDF is read in memory and never stored; only the parsed rows are. The
 * password (PAN + date of birth) is used once and never kept or logged.
 * Practice-private: RLS lets only the CA on the grant, or assigned firm staff,
 * read these rows.
 */

const FY = /^\d{4}-\d{2}$/;

/** The AIS PDF password is PAN and date of birth; the portal's casing varies, so try each. */
export function passwordCandidates(typed: string | undefined): string[] {
  const t = (typed ?? '').trim();
  if (!t) return [];
  return [...new Set([t, t.toLowerCase(), t.toUpperCase()])];
}

function fyBounds(fy: string): { from: Date; to: Date } {
  const y = Number.parseInt(fy.slice(0, 4), 10);
  return { from: new Date(Date.UTC(y, 3, 1)), to: new Date(Date.UTC(y + 1, 2, 31)) };
}

export async function importAis(
  callerId: string,
  clientId: string,
  input: { buffer: Buffer; fileName: string; password?: string; financialYear?: string },
  req?: Request,
) {
  const scope = await getCaScope(callerId, clientId);
  assertCaMayEdit(scope, 'imports');

  const probe = await decryptIfNeeded(input.buffer, {
    fileName: input.fileName,
    extraPasswords: passwordCandidates(input.password),
    allowedKinds: ['pdf'],
  });
  if (!probe.ok) {
    if (probe.requiresPassword) {
      throw new BadRequestError(
        input.password
          ? 'That password did not open the PDF. The AIS password is the client’s PAN and date of birth together (ddmmyyyy), for example abcde1234f01011990.'
          : 'This PDF is password protected. Enter the password: the client’s PAN and date of birth together (ddmmyyyy), for example abcde1234f01011990.',
        { code: 'PASSWORD_REQUIRED' },
      );
    }
    throw new BadRequestError(probe.reason === 'junk_type' ? 'Upload the AIS as a PDF.' : probe.detail);
  }

  let parsed: AisParsed;
  try {
    parsed = parseAisText(probe.text ?? '');
  } catch (e) {
    if (e instanceof NotAisError) throw new BadRequestError(e.message);
    throw e;
  }

  const fy = parsed.financialYear ?? input.financialYear ?? null;
  if (!fy || !FY.test(fy)) {
    throw new BadRequestError('The financial year could not be read from this statement. Choose it and upload again.', { code: 'FY_REQUIRED' });
  }

  const sourceHash = crypto.createHash('sha256').update(input.buffer).digest('hex');
  const existing = await prisma.aisStatement.findUnique({ where: { clientId_sourceHash: { clientId, sourceHash } }, select: { id: true } });
  if (existing) return { id: existing.id, duplicate: true as const };

  const row = await runInTransaction(async (tx) => {
    const created = await tx.aisStatement.create({
      data: {
        clientId,
        uploadedByUserId: callerId,
        financialYear: fy,
        sourceHash,
        parserVersion: AIS_PARSER_VERSION,
        fileName: input.fileName.slice(0, 200),
        parsed: parsed as unknown as Prisma.InputJsonValue,
      },
      select: { id: true },
    });
    await recordCaAudit(
      tx,
      { actorUserId: callerId, subjectUserId: scope.subjectUserId, clientId, req },
      {
        action: 'AIS_IMPORTED',
        resourceType: 'AisStatement',
        resourceId: created.id,
        summary: `Imported the Annual Information Statement for FY ${fy}.`,
        after: { financialYear: fy, parserVersion: AIS_PARSER_VERSION, rows: parsed.tds.length, unreadRows: parsed.unmappedRows },
      },
    );
    return created;
  });
  return { id: row.id, duplicate: false as const };
}

export async function listAis(callerId: string, clientId: string) {
  await getCaScope(callerId, clientId);
  const rows = await prisma.aisStatement.findMany({
    where: { clientId },
    orderBy: [{ financialYear: 'desc' }, { createdAt: 'desc' }],
    select: { id: true, financialYear: true, fileName: true, parserVersion: true, createdAt: true, parsed: true },
  });
  return rows.map((r) => {
    const p = r.parsed as unknown as AisParsed;
    return {
      id: r.id,
      financialYear: r.financialYear,
      fileName: r.fileName,
      parserVersion: r.parserVersion,
      createdAt: r.createdAt.toISOString(),
      rows: p.tds.length,
      unreadRows: p.unmappedRows,
    };
  });
}

async function booksTotals(scope: CaScope, fy: string): Promise<{ interest: string; dividend: string }> {
  const { from, to } = fyBounds(fy);
  const sumOf = async (type: 'INTEREST_RECEIVED' | 'DIVIDEND_PAYOUT') => {
    const r = await prisma.transaction.aggregate({
      where: { portfolio: { userId: scope.subjectUserId }, transactionType: type, tradeDate: { gte: from, lte: to } },
      _sum: { netAmount: true },
    });
    return (r._sum.netAmount ?? 0).toString();
  };
  return { interest: await sumOf('INTEREST_RECEIVED'), dividend: await sumOf('DIVIDEND_PAYOUT') };
}

export async function getAis(callerId: string, clientId: string, id: string): Promise<{
  id: string;
  financialYear: string;
  fileName: string | null;
  parserVersion: string;
  createdAt: string;
  parsed: AisParsed;
  reconciliation: Reconciliation;
}> {
  const scope = await getCaScope(callerId, clientId);
  const row = await prisma.aisStatement.findFirst({ where: { id, clientId } });
  if (!row) throw new NotFoundError('Statement not found.');
  const parsed = row.parsed as unknown as AisParsed;
  return {
    id: row.id,
    financialYear: row.financialYear,
    fileName: row.fileName,
    parserVersion: row.parserVersion,
    createdAt: row.createdAt.toISOString(),
    parsed,
    reconciliation: reconcile(parsed, await booksTotals(scope, row.financialYear)),
  };
}

export async function deleteAis(callerId: string, clientId: string, id: string): Promise<void> {
  const scope = await getCaScope(callerId, clientId);
  assertCaMayEdit(scope, 'imports');
  const r = await prisma.aisStatement.deleteMany({ where: { id, clientId } });
  if (r.count === 0) throw new NotFoundError('Statement not found.');
}
