/**
 * The adviser's library as something it can browse, not just something that is
 * pushed into the prompt: a catalogue of sources, search inside chosen sources,
 * and read one entry or a source's table of contents.
 *
 *   catalog → search (within the few relevant sources) → read → answer, crediting the source
 *
 * That is the lookup shape the design brief describes for books. Today the
 * entries are curated TypeScript passages searched in-process (BM25), so this
 * store is a view over KNOWLEDGE_LIBRARY. It is an interface so a larger,
 * file-backed library (parsed books, ripgrep over chapter files, 1,000 titles)
 * can sit behind the same three tools without touching the assistant: implement
 * `KnowledgeStore` and return it from `getKnowledgeStore()`.
 *
 * No model and no database here; everything is deterministic and unit-tested.
 */
import { KNOWLEDGE_LIBRARY, type KnowledgeEntry, type KnowledgeSource } from './library.js';
import { credit, searchKnowledge } from './search.js';
import { freshnessOf } from './freshness.js';

export type SourceKind = KnowledgeSource['kind'];

export interface LibrarySource {
  /** Stable id used by search_library / read_library, e.g. "nism:xa-11", "law:income-tax-act-2025". */
  id: string;
  kind: SourceKind;
  title: string;
  /** Edition or "as of" label when the source has one. */
  edition: string | null;
  /** The most common topics across its entries. */
  topics: string[];
  entryCount: number;
  /** One line built from the entry titles — what a reader would find inside. */
  summary: string;
}

export interface SearchOptions {
  sourceIds?: string[];
  kind?: SourceKind;
  topic?: string;
  limit?: number;
}

export interface SearchResult {
  id: string;
  sourceId: string;
  credit: string;
  title: string;
  /** The start of the passage — enough to judge relevance; read_library gives the rest. */
  snippet: string;
  asOf: string | null;
  /** True when the rule is a year or more past its as-of month: say it may have changed. */
  stale: boolean;
  score: number;
}

export interface EntryView {
  id: string;
  sourceId: string;
  credit: string;
  title: string;
  principle: string;
  inPractice: string | null;
  asOf: string | null;
  stale: boolean;
  ageMonths: number | null;
  topics: string[];
  supersededBy: string | null;
  /** Neighbours within the same source, for reading on. */
  previous: { id: string; title: string } | null;
  next: { id: string; title: string } | null;
}

export interface TocView {
  source: LibrarySource;
  offset: number;
  total: number;
  entries: Array<{ id: string; title: string; asOf: string | null }>;
}

export interface KnowledgeStore {
  catalog(filter?: { kind?: SourceKind; topic?: string; query?: string }): LibrarySource[];
  search(query: string, opts?: SearchOptions): SearchResult[];
  readEntry(id: string): EntryView | null;
  readSource(sourceId: string, opts?: { offset?: number; limit?: number }): TocView | null;
}

// ── Source ids and labels ────────────────────────────────────────────

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const EDITION_LABEL: Record<string, string> = { '2025-06': 'Jun 2025', '2025-12': 'Dec 2025' };

export function sourceIdOf(e: KnowledgeEntry): string {
  const s = e.source;
  switch (s.kind) {
    case 'BOOK':
      return `book:${slug(s.book)}`;
    case 'NISM':
      return `nism:${s.series.toLowerCase().replace('-', '')}-${String(s.chapter).padStart(2, '0')}`;
    case 'LAW':
      return `law:${slug(s.instrument)}`;
    default:
      return 'framework';
  }
}

function titleOf(e: KnowledgeEntry): { title: string; edition: string | null } {
  const s = e.source;
  switch (s.kind) {
    case 'BOOK':
      return { title: `${s.book} — ${s.author}`, edition: null };
    case 'NISM':
      return {
        title: `NISM Series ${s.series}, ch. ${s.chapter}: ${s.chapterTitle}`,
        edition: EDITION_LABEL[s.edition] ?? s.edition,
      };
    case 'LAW':
      return { title: s.instrument, edition: s.date.slice(0, 7) };
    default:
      return { title: 'Planning framework', edition: null };
  }
}

const topN = (items: string[], n: number): string[] => {
  const count = new Map<string, number>();
  for (const i of items) count.set(i, (count.get(i) ?? 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([k]) => k);
};

const SNIPPET_CHARS = 220;
const snippet = (text: string) => (text.length <= SNIPPET_CHARS ? text : `${text.slice(0, SNIPPET_CHARS).replace(/\s+\S*$/, '')}…`);

// ── In-memory store over the curated library ─────────────────────────

export function createMemoryStore(library: readonly KnowledgeEntry[] = KNOWLEDGE_LIBRARY): KnowledgeStore {
  const bySource = new Map<string, KnowledgeEntry[]>();
  const byId = new Map<string, KnowledgeEntry>();
  for (const e of library) {
    byId.set(e.id, e);
    const sid = sourceIdOf(e);
    const list = bySource.get(sid);
    if (list) list.push(e);
    else bySource.set(sid, [e]);
  }

  const sources: LibrarySource[] = [...bySource.entries()].map(([id, entries]) => {
    const first = entries[0]!;
    const { title, edition } = titleOf(first);
    const sample = entries.slice(0, 4).map((e) => e.title);
    return {
      id,
      kind: first.source.kind,
      title,
      edition,
      topics: topN(entries.flatMap((e) => e.topics), 5),
      entryCount: entries.length,
      summary: `${entries.length} passage${entries.length === 1 ? '' : 's'}, including: ${sample.join('; ')}`,
    };
  });
  const sourceById = new Map(sources.map((s) => [s.id, s]));

  return {
    catalog(filter = {}) {
      const q = filter.query?.trim().toLowerCase();
      return sources.filter(
        (s) =>
          (!filter.kind || s.kind === filter.kind) &&
          (!filter.topic || s.topics.includes(filter.topic) || bySource.get(s.id)!.some((e) => e.topics.includes(filter.topic as never))) &&
          (!q || `${s.title} ${s.summary} ${s.topics.join(' ')}`.toLowerCase().includes(q)),
      );
    },

    search(query, opts = {}) {
      const ids = opts.sourceIds?.length ? new Set(opts.sourceIds) : null;
      const hits = searchKnowledge(query, {
        library,
        limit: Math.min(Math.max(opts.limit ?? 5, 1), 8),
        filter: (e) =>
          (!ids || ids.has(sourceIdOf(e))) &&
          (!opts.kind || e.source.kind === opts.kind) &&
          (!opts.topic || (e.topics as string[]).includes(opts.topic)),
      });
      return hits.map(({ entry: e, score }) => ({
        id: e.id,
        sourceId: sourceIdOf(e),
        credit: credit(e),
        title: e.title,
        snippet: snippet(e.principle),
        asOf: e.asOf ?? null,
        stale: freshnessOf(e).stale,
        score: Math.round(score * 10) / 10,
      }));
    },

    readEntry(id) {
      const e = byId.get(id);
      if (!e) return null;
      const sid = sourceIdOf(e);
      const siblings = bySource.get(sid)!;
      const i = siblings.indexOf(e);
      const ref = (x: KnowledgeEntry | undefined) => (x ? { id: x.id, title: x.title } : null);
      return {
        id: e.id,
        sourceId: sid,
        credit: credit(e),
        title: e.title,
        principle: e.principle,
        inPractice: e.inPractice ?? null,
        asOf: e.asOf ?? null,
        stale: freshnessOf(e).stale,
        ageMonths: freshnessOf(e).ageMonths,
        topics: [...e.topics],
        supersededBy: e.supersededBy ?? null,
        previous: ref(siblings[i - 1]),
        next: ref(siblings[i + 1]),
      };
    },

    readSource(sourceId, opts = {}) {
      const source = sourceById.get(sourceId);
      if (!source) return null;
      const entries = bySource.get(sourceId)!;
      const offset = Math.max(0, opts.offset ?? 0);
      const limit = Math.min(Math.max(opts.limit ?? 25, 1), 50);
      return {
        source,
        offset,
        total: entries.length,
        entries: entries.slice(offset, offset + limit).map((e) => ({ id: e.id, title: e.title, asOf: e.asOf ?? null })),
      };
    },
  };
}

let store: KnowledgeStore | null = null;

/** The store the assistant uses. Swap the implementation here to back it with files or a service. */
export function getKnowledgeStore(): KnowledgeStore {
  return (store ??= createMemoryStore());
}

/** Closest source ids to a mistyped one, so a tool error can say what to try. */
export function suggestSourceIds(wrong: string, all: LibrarySource[], n = 5): string[] {
  const w = wrong.toLowerCase();
  return all
    .map((s) => ({ id: s.id, hit: s.id.includes(w) || w.includes(s.id) || s.title.toLowerCase().includes(w) ? 0 : 1 }))
    .sort((a, b) => a.hit - b.hit)
    .slice(0, n)
    .map((x) => x.id);
}
