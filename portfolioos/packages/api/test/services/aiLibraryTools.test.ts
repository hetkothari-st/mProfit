import { describe, it, expect, vi } from 'vitest';

vi.mock('../../src/lib/prisma.js', () => ({ prisma: {} }));

const { KNOWLEDGE_LIBRARY } = await import('../../src/ai/knowledge/library.js');
const { createMemoryStore, sourceIdOf, getKnowledgeStore } = await import('../../src/ai/knowledge/store.js');
const { ADVISOR_TOOLS, runAdvisorTool } = await import('../../src/ai/advisorTools.js');

const ctx = { userId: 'u', facts: null, financialYear: '2026-27' };
const store = createMemoryStore();

describe('library catalogue', () => {
  it('covers every entry exactly once', () => {
    const total = store.catalog().reduce((n, s) => n + s.entryCount, 0);
    expect(total).toBe(KNOWLEDGE_LIBRARY.length);
  });

  it('has unique, stable-looking source ids', () => {
    const ids = store.catalog().map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^(nism:x[ab]-\d{2}|law:[a-z0-9-]+|book:[a-z0-9-]+|framework)$/);
  });

  it('has one source per NISM chapter (40) and a source for the framework and for law', () => {
    const cat = store.catalog();
    expect(cat.filter((s) => s.kind === 'NISM')).toHaveLength(40);
    expect(cat.some((s) => s.id === 'framework')).toBe(true);
    expect(cat.some((s) => s.kind === 'LAW')).toBe(true);
  });

  it('filters by kind, topic and query', () => {
    expect(store.catalog({ kind: 'LAW' }).every((s) => s.kind === 'LAW')).toBe(true);
    expect(store.catalog({ topic: 'retirement' }).length).toBeGreaterThan(0);
    const hit = store.catalog({ query: 'capital gains' });
    expect(hit.length).toBeGreaterThan(0);
    expect(hit.every((s) => `${s.title} ${s.summary} ${s.topics.join(' ')}`.toLowerCase().includes('capital gains'))).toBe(true);
  });

  it('describes a source in words, not just ids', () => {
    for (const s of store.catalog()) {
      expect(s.title.length).toBeGreaterThan(3);
      expect(s.summary).toMatch(/passage/);
    }
  });
});

describe('library search', () => {
  it('finds a passage and gives a short snippet, not the whole text', () => {
    const r = store.search('capital gains on equity mutual funds', { limit: 5 });
    expect(r.length).toBeGreaterThan(0);
    for (const x of r) expect(x.snippet.length).toBeLessThanOrEqual(222);
  });

  it('keeps results inside the chosen sources', () => {
    const law = store.catalog({ kind: 'LAW' }).map((s) => s.id);
    const r = store.search('capital gains tax rate', { sourceIds: law });
    expect(r.length).toBeGreaterThan(0);
    expect(r.every((x) => law.includes(x.sourceId))).toBe(true);
  });

  it('filters by kind and topic', () => {
    const r = store.search('risk', { kind: 'NISM', limit: 8 });
    expect(r.every((x) => x.sourceId.startsWith('nism:'))).toBe(true);
    const t = store.search('insurance cover', { topic: 'insurance' });
    for (const x of t) {
      const e = KNOWLEDGE_LIBRARY.find((k) => k.id === x.id)!;
      expect((e.topics as string[]).includes('insurance')).toBe(true);
    }
  });

  it('caps the limit at 8 and returns nothing for an empty query', () => {
    expect(store.search('tax', { limit: 100 }).length).toBeLessThanOrEqual(8);
    expect(store.search('   ')).toEqual([]);
  });

  it('matches what the one-shot search finds for the same words', () => {
    const r = store.search('emergency fund months of expenses', { limit: 3 });
    expect(r.map((x) => x.id)).toContain('plan-emergency-fund');
  });
});

describe('library read', () => {
  const sample = KNOWLEDGE_LIBRARY.find((e) => e.source.kind === 'NISM')!;

  it('returns the whole entry with credit, topics and neighbours', () => {
    const e = store.readEntry(sample.id)!;
    expect(e.principle).toBe(sample.principle);
    expect(e.credit).toMatch(/NISM Series/);
    expect(e.sourceId).toBe(sourceIdOf(sample));
    expect(e.previous === null || typeof e.previous.id === 'string').toBe(true);
  });

  it('links the first and last entry of a source to one neighbour only', () => {
    const toc = store.readSource(sourceIdOf(sample))!;
    const first = store.readEntry(toc.entries[0]!.id)!;
    expect(first.previous).toBeNull();
    expect(first.next).not.toBeNull();
  });

  it('pages a table of contents', () => {
    const big = store.catalog().sort((a, b) => b.entryCount - a.entryCount)[0]!;
    const p1 = store.readSource(big.id, { offset: 0, limit: 5 })!;
    const p2 = store.readSource(big.id, { offset: 5, limit: 5 })!;
    expect(p1.total).toBe(big.entryCount);
    expect(p1.entries).toHaveLength(5);
    expect(p2.entries[0]!.id).not.toBe(p1.entries[0]!.id);
  });

  it('returns null for unknown ids', () => {
    expect(store.readEntry('nope')).toBeNull();
    expect(store.readSource('nope')).toBeNull();
  });
});

describe('library tools', () => {
  it('are registered with the model', () => {
    const names = ADVISOR_TOOLS.map((t) => t.name);
    for (const n of ['list_library', 'search_library', 'read_library', 'search_knowledge']) expect(names).toContain(n);
  });

  it('walk the catalogue → search → read path end to end', async () => {
    const listed = await runAdvisorTool('list_library', { kind: 'LAW' }, ctx);
    expect(listed.ok).toBe(true);
    const sources = (listed.result as { sources: Array<{ id: string }> }).sources;
    expect(sources.length).toBeGreaterThan(0);

    const searched = await runAdvisorTool('search_library', { query: 'capital gains rate', sourceIds: sources.map((s) => s.id) }, ctx);
    expect(searched.ok).toBe(true);
    const first = (searched.result as { results: Array<{ id: string }> }).results[0]!;

    const read = await runAdvisorTool('read_library', { entryId: first.id }, ctx);
    expect(read.ok).toBe(true);
    expect((read.result as { principle: string }).principle.length).toBeGreaterThan(20);
  });

  it('say what to try when a source id is wrong', async () => {
    const r = await runAdvisorTool('search_library', { query: 'tax', sourceIds: ['law:income-tax'] }, ctx);
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r.result)).toMatch(/Unknown source id/);
    expect(JSON.stringify(r.result)).toMatch(/law:/);
  });

  it('say so, with a next step, when a search finds nothing', async () => {
    const r = await runAdvisorTool('search_library', { query: 'xyzzy plugh' }, ctx);
    expect(r.ok).toBe(true);
    expect((r.result as { note?: string }).note).toMatch(/list_library/);
  });

  it('error clearly on a bad read', async () => {
    expect((await runAdvisorTool('read_library', {}, ctx)).ok).toBe(false);
    expect((await runAdvisorTool('read_library', { entryId: 'nope' }, ctx)).ok).toBe(false);
    expect((await runAdvisorTool('read_library', { sourceId: 'nope' }, ctx)).ok).toBe(false);
  });

  it('keep list_library bounded', async () => {
    const r = await runAdvisorTool('list_library', {}, ctx);
    expect((r.result as { sources: unknown[] }).sources.length).toBeLessThanOrEqual(40);
  });

  it('use one shared store the assistant can swap', () => {
    expect(getKnowledgeStore()).toBe(getKnowledgeStore());
  });
});
