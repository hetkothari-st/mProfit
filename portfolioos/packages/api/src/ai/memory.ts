/**
 * What the assistant remembers about a client across chats.
 *
 * Within a chat the model has the transcript; across chats it had only the
 * portfolio facts, so a client who said "I won't invest in crypto" or "school
 * fees start in 2031" had to say it again next time. This keeps those few
 * durable statements, and nothing else:
 *
 *   - written only by the `remember` tool, when the client states something
 *     that should outlive the chat (never inferred from their portfolio);
 *   - short (300 chars), de-duplicated, capped at MAX_MEMORIES per client;
 *   - never an identifier: PAN, Aadhaar, account or card numbers, phone numbers
 *     and e-mail addresses are refused rather than stored;
 *   - the client can read every row and delete any or all of them.
 *
 * Memories are context for the adviser, not facts it may quote as numbers:
 * the grounding guard still requires every figure to trace to the client's
 * data, the tools, or what the client said in this conversation.
 */
import { prisma } from '../lib/prisma.js';

export const MEMORY_KINDS = ['PREFERENCE', 'CONSTRAINT', 'GOAL', 'LIFE_EVENT', 'OTHER'] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

export const MAX_MEMORIES = 40;
export const MAX_MEMORY_CHARS = 300;
/** How many recent memories go into a turn. */
export const PROMPT_MEMORIES = 20;

export interface MemoryItem {
  id: string;
  kind: MemoryKind;
  text: string;
  updatedAt: string;
}

const IDENTIFIER_RES: RegExp[] = [
  /\b[A-Z]{5}\d{4}[A-Z]\b/i, // PAN
  /\b\d{4}\s?\d{4}\s?\d{4}\b/, // Aadhaar
  /\b\d{9,18}\b/, // account / card / phone digits
  /[\w.+-]+@[\w-]+\.[\w.]+/, // e-mail
];

export type MemoryCheck = { ok: true; text: string; key: string } | { ok: false; reason: string };

/** Validates and normalises one memory; the reason is written for the model to read back. */
export function checkMemoryText(raw: unknown): MemoryCheck {
  if (typeof raw !== 'string') return { ok: false, reason: 'text must be a string.' };
  const text = raw.replace(/\s+/g, ' ').trim();
  if (text.length < 4) return { ok: false, reason: 'text is too short to be worth keeping.' };
  if (text.length > MAX_MEMORY_CHARS) return { ok: false, reason: `text is over ${MAX_MEMORY_CHARS} characters; shorten it.` };
  if (IDENTIFIER_RES.some((re) => re.test(text))) {
    return {
      ok: false,
      reason: 'text contains what looks like an identifier (PAN, Aadhaar, account, phone or e-mail). Remember the preference without it.',
    };
  }
  const key = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return { ok: true, text, key };
}

export function normaliseKind(k: unknown): MemoryKind {
  return (MEMORY_KINDS as readonly string[]).includes(k as string) ? (k as MemoryKind) : 'OTHER';
}

const toItem = (r: { id: string; kind: string; text: string; updatedAt: Date }): MemoryItem => ({
  id: r.id,
  kind: normaliseKind(r.kind),
  text: r.text,
  updatedAt: r.updatedAt.toISOString(),
});

export async function listMemories(userId: string, limit = MAX_MEMORIES): Promise<MemoryItem[]> {
  const rows = await prisma.aiMemory.findMany({ where: { userId }, orderBy: { updatedAt: 'desc' }, take: limit });
  return rows.map(toItem);
}

export type RememberResult = { saved: true; id: string; replaced: boolean } | { saved: false; reason: string };

/** Keep one memory. A repeat of the same words refreshes it; a full list refuses rather than forgetting silently. */
export async function remember(userId: string, kind: unknown, rawText: unknown): Promise<RememberResult> {
  const checked = checkMemoryText(rawText);
  if (!checked.ok) return { saved: false, reason: checked.reason };
  const existing = await prisma.aiMemory.findUnique({ where: { userId_textKey: { userId, textKey: checked.key } } });
  if (!existing) {
    const count = await prisma.aiMemory.count({ where: { userId } });
    if (count >= MAX_MEMORIES) {
      return {
        saved: false,
        reason: `The client already has ${MAX_MEMORIES} memories. Ask them to remove some under What I remember before adding more.`,
      };
    }
  }
  const row = await prisma.aiMemory.upsert({
    where: { userId_textKey: { userId, textKey: checked.key } },
    create: { userId, kind: normaliseKind(kind), text: checked.text, textKey: checked.key },
    update: { kind: normaliseKind(kind), text: checked.text },
    select: { id: true },
  });
  return { saved: true, id: row.id, replaced: Boolean(existing) };
}

/** Delete one memory the client owns. False when it is not theirs or does not exist. */
export async function forget(userId: string, id: string): Promise<boolean> {
  const res = await prisma.aiMemory.deleteMany({ where: { id, userId } });
  return res.count > 0;
}

/**
 * Forget the memories whose text contains `fragment`, for "forget what I said
 * about X". Refuses when more than MAX_FORGET_AT_ONCE match, so a vague word
 * cannot wipe the list; the client can clear everything from the app.
 */
export const MAX_FORGET_AT_ONCE = 3;

export async function forgetMatching(
  userId: string,
  fragment: unknown,
): Promise<{ forgotten: number; reason?: string }> {
  const needle = typeof fragment === 'string' ? fragment.trim().toLowerCase() : '';
  if (needle.length < 3) return { forgotten: 0, reason: 'Give at least a few words of the memory to forget.' };
  const all = await listMemories(userId);
  const hits = all.filter((m) => m.text.toLowerCase().includes(needle));
  if (hits.length === 0) return { forgotten: 0, reason: 'No memory contains those words.' };
  if (hits.length > MAX_FORGET_AT_ONCE) {
    return { forgotten: 0, reason: `${hits.length} memories match; use more specific words, or ask the client to clear them under What I remember.` };
  }
  const res = await prisma.aiMemory.deleteMany({ where: { userId, id: { in: hits.map((h) => h.id) } } });
  return { forgotten: res.count };
}

export async function forgetAll(userId: string): Promise<number> {
  const res = await prisma.aiMemory.deleteMany({ where: { userId } });
  return res.count;
}

/** The block placed in the model's turn; empty when there is nothing to remember. */
export function memoryForPrompt(items: readonly MemoryItem[]): string {
  if (items.length === 0) return '';
  const lines = items.slice(0, PROMPT_MEMORIES).map((m) => `- [${m.kind.toLowerCase()}] ${m.text}`);
  return [
    'Things this client told you in earlier chats. Treat them as their stated wishes and circumstances, not as verified facts or figures; if one conflicts with what they say now, go with now and offer to update it.',
    ...lines,
  ].join('\n');
}
