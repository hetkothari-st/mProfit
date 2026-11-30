import type { Request, Response } from 'express';
import { z } from 'zod';
import { ok, created, noContent } from '../lib/response.js';
import { BadRequestError } from '../lib/errors.js';
import { deleteAis, getAis, importAis, listAis } from '../services/ca/ais/caAis.service.js';

const clientIdOf = (req: Request) => String(req.params.clientId);

const body = z.object({
  // Used once to open the PDF; never stored or logged.
  password: z.string().max(100).optional(),
  financialYear: z.string().regex(/^\d{4}-\d{2}$/).optional(),
});

export async function listAisHandler(req: Request, res: Response): Promise<void> {
  ok(res, await listAis(req.user!.id, clientIdOf(req)));
}

export async function getAisHandler(req: Request, res: Response): Promise<void> {
  ok(res, await getAis(req.user!.id, clientIdOf(req), String(req.params.id)));
}

/** Multipart `file` (PDF) plus optional `password`, `financialYear`. */
export async function importAisHandler(req: Request, res: Response): Promise<void> {
  if (!req.file) throw new BadRequestError('file required');
  const fields = body.parse(req.body ?? {});
  const result = await importAis(
    req.user!.id,
    clientIdOf(req),
    { buffer: req.file.buffer, fileName: req.file.originalname, ...fields },
    req,
  );
  (result.duplicate ? ok : created)(res, result);
}

export async function deleteAisHandler(req: Request, res: Response): Promise<void> {
  await deleteAis(req.user!.id, clientIdOf(req), String(req.params.id));
  noContent(res);
}
