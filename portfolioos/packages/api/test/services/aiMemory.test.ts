import { describe, it, expect, vi, beforeEach } from 'vitest';

const db = {
  findUnique: vi.fn(),
  count: vi.fn(),
  upsert: vi.fn(),
  findMany: vi.fn(),
  deleteMany: vi.fn(),
};
vi.mock('../../src/lib/prisma.js', () => ({ prisma: { aiMemory: db } }));

const mem = await import('../../src/ai/memory.js');

beforeEach(() => Object.values(db).forEach((f) => f.mockReset()));

describe('memory text rules', () => {
  it('accepts a short preference and normalises it', () => {
    const c = mem.checkMemoryText('  I do NOT want crypto,   ever. ');
    expect(c).toMatchObject({ ok: true, text: 'I do NOT want crypto, ever.', key: 'i do not want crypto ever' });
  });

  it('refuses identifiers instead of storing them', () => {
    for (const bad of [
      'my PAN is ABCDE1234F',
      'aadhaar 1234 5678 9012',
      'account 123456789012 at HDFC',
      'mail me at someone@example.com',
      'call 9876543210 anytime',
    ]) {
      expect(mem.checkMemoryText(bad), bad).toMatchObject({ ok: false });
    }
  });

  it('refuses text that is too short or too long', () => {
    expect(mem.checkMemoryText('ok')).toMatchObject({ ok: false });
    expect(mem.checkMemoryText('x'.repeat(mem.MAX_MEMORY_CHARS + 1))).toMatchObject({ ok: false });
    expect(mem.checkMemoryText(42)).toMatchObject({ ok: false });
  });

  it('falls back to OTHER for an unknown kind', () => {
    expect(mem.normaliseKind('GOAL')).toBe('GOAL');
    expect(mem.normaliseKind('nonsense')).toBe('OTHER');
  });
});

describe('remember / forget', () => {
  it('saves a new memory scoped to the user', async () => {
    db.findUnique.mockResolvedValue(null);
    db.count.mockResolvedValue(3);
    db.upsert.mockResolvedValue({ id: 'm1' });
    const r = await mem.remember('u1', 'PREFERENCE', 'No crypto please');
    expect(r).toEqual({ saved: true, id: 'm1', replaced: false });
    expect(db.upsert.mock.calls[0]![0].create).toMatchObject({ userId: 'u1', kind: 'PREFERENCE' });
  });

  it('refreshes a repeat instead of adding a second copy', async () => {
    db.findUnique.mockResolvedValue({ id: 'm1' });
    db.upsert.mockResolvedValue({ id: 'm1' });
    const r = await mem.remember('u1', 'PREFERENCE', 'No crypto please');
    expect(r).toEqual({ saved: true, id: 'm1', replaced: true });
    expect(db.count).not.toHaveBeenCalled();
  });

  it('refuses when the list is full rather than dropping an old memory', async () => {
    db.findUnique.mockResolvedValue(null);
    db.count.mockResolvedValue(mem.MAX_MEMORIES);
    const r = await mem.remember('u1', 'GOAL', 'Retire at 55');
    expect(r).toMatchObject({ saved: false });
    expect(db.upsert).not.toHaveBeenCalled();
  });

  it('never stores a refused text', async () => {
    const r = await mem.remember('u1', 'OTHER', 'my PAN is ABCDE1234F');
    expect(r).toMatchObject({ saved: false });
    expect(db.upsert).not.toHaveBeenCalled();
  });

  it('only deletes the caller’s own memory', async () => {
    db.deleteMany.mockResolvedValue({ count: 0 });
    expect(await mem.forget('u1', 'someone-elses')).toBe(false);
    expect(db.deleteMany.mock.calls[0]![0].where).toEqual({ id: 'someone-elses', userId: 'u1' });
  });

  const row = (id: string, text: string) => ({ id, kind: 'PREFERENCE', text, updatedAt: new Date('2026-12-03') });

  it('forgets by words, but not when the words match too many', async () => {
    db.findMany.mockResolvedValue([row('a', 'No crypto'), row('b', 'No crypto ETFs either')]);
    db.deleteMany.mockResolvedValue({ count: 2 });
    expect(await mem.forgetMatching('u1', 'crypto')).toEqual({ forgotten: 2 });

    db.findMany.mockResolvedValue([1, 2, 3, 4].map((n) => row(String(n), `fund note ${n}`)));
    const r = await mem.forgetMatching('u1', 'fund');
    expect(r.forgotten).toBe(0);
    expect(r.reason).toMatch(/more specific/);
  });

  it('asks for more words when the fragment is tiny or unmatched', async () => {
    expect((await mem.forgetMatching('u1', 'a')).forgotten).toBe(0);
    db.findMany.mockResolvedValue([row('a', 'No crypto')]);
    expect((await mem.forgetMatching('u1', 'gold')).reason).toMatch(/No memory/);
  });
});

describe('memory in the prompt', () => {
  it('is empty with no memories, and lists the newest otherwise', () => {
    expect(mem.memoryForPrompt([])).toBe('');
    const text = mem.memoryForPrompt([
      { id: '1', kind: 'CONSTRAINT', text: 'Cannot lock money beyond 3 years', updatedAt: '2026-12-03T00:00:00Z' },
    ]);
    expect(text).toContain('[constraint] Cannot lock money beyond 3 years');
    expect(text).toMatch(/not as verified facts/);
  });

  it('caps how many go into one turn', () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ id: String(i), kind: 'OTHER' as const, text: `note number ${i}`, updatedAt: '2026-12-03T00:00:00Z' }));
    expect(mem.memoryForPrompt(many).split('\n').filter((l) => l.startsWith('- '))).toHaveLength(mem.PROMPT_MEMORIES);
  });
});
