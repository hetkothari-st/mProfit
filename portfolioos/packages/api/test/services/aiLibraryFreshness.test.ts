import { describe, it, expect } from 'vitest';
import { freshnessOf, monthsSince, staleEntries, STALE_AFTER_MONTHS } from '../../src/ai/knowledge/freshness.js';
import { createMemoryStore } from '../../src/ai/knowledge/store.js';
import type { KnowledgeEntry } from '../../src/ai/knowledge/library.js';

const now = new Date('2026-12-03T00:00:00Z');
const law = { kind: 'LAW', instrument: 'Test Act', ref: 's.1', date: '2024-05-01' } as KnowledgeEntry['source'];
const nism = { kind: 'NISM', series: 'XA', chapter: 2, chapterTitle: 'Maths', edition: '2025-06' } as KnowledgeEntry['source'];
const entry = (id: string, source: KnowledgeEntry['source'], asOf?: string, supersededBy?: string): KnowledgeEntry => ({
  id,
  title: id,
  principle: `A rule about ${id} deposit limits and timelines.`,
  source,
  asOf,
  supersededBy,
  topics: [],
  keywords: ['deposit', 'limits', id],
});

describe('library freshness', () => {
  it('counts whole months and ignores bad labels', () => {
    expect(monthsSince('2026-12', now)).toBe(0);
    expect(monthsSince('2025-12', now)).toBe(12);
    expect(monthsSince('2027-01', now)).toBe(0);
    expect(monthsSince('soon', now)).toBeNull();
  });

  it('flags law at the threshold, not before', () => {
    expect(STALE_AFTER_MONTHS).toBe(12);
    expect(freshnessOf({ asOf: '2025-12' }, now).stale).toBe(true);
    expect(freshnessOf({ asOf: '2026-01' }, now).stale).toBe(false);
  });

  it('never flags undated, superseded or non-law entries', () => {
    expect(freshnessOf({}, now)).toEqual({ ageMonths: null, stale: false });
    expect(freshnessOf({ asOf: '2020-01', supersededBy: 'x' }, now).stale).toBe(false);
    expect(freshnessOf({ asOf: '2020-01', source: nism }, now).stale).toBe(false);
  });

  it('lists stale entries oldest first', () => {
    const lib = [entry('new', law, '2026-06'), entry('mid', law, '2024-05'), entry('old', law, '2021-08'), entry('formula', nism, '2025-06')];
    expect(staleEntries(lib, now).map((e) => e.id)).toEqual(['old', 'mid']);
  });

  it('surfaces the flag through the store so the assistant can see it', () => {
    const store = createMemoryStore([entry('old-rule', law, '2021-08'), entry('fresh-rule', law, new Date().toISOString().slice(0, 7))]);
    expect(store.search('old-rule deposit')[0]).toMatchObject({ id: 'old-rule', stale: true });
    expect(store.search('fresh-rule deposit')[0]).toMatchObject({ id: 'fresh-rule', stale: false });
    expect(store.readEntry('old-rule')).toMatchObject({ stale: true });
  });
});
