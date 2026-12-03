/**
 * Freshness of library entries that state a rate, limit, date or regulation.
 *
 * An entry with an `asOf` was true in that month; rules move. Past STALE_AFTER_MONTHS
 * the entry is flagged: the assistant is told to say the rule may have changed and to
 * prefer the app's own figures, and a weekly job lists what needs re-verifying so the
 * library is never silently out of date. Entries with no `asOf` (principles, books)
 * and entries already superseded never go stale. Only law and regulation go stale:
 * a textbook formula (CAGR, EMI) does not expire when the syllabus edition ages.
 */
import type { KnowledgeEntry } from './library.js';

type Dated = Pick<KnowledgeEntry, 'asOf' | 'supersededBy'> & Partial<Pick<KnowledgeEntry, 'source'>>;

export const STALE_AFTER_MONTHS = 12;

export interface Freshness {
  ageMonths: number | null;
  stale: boolean;
}

/** Whole months from a "YYYY-MM" label to `now` (never negative); null if the label is not one. */
export function monthsSince(asOf: string, now: Date): number | null {
  const m = /^(\d{4})-(\d{2})/.exec(asOf);
  if (!m) return null;
  const months = (now.getUTCFullYear() - Number(m[1])) * 12 + (now.getUTCMonth() + 1 - Number(m[2]));
  return Math.max(0, months);
}

export function freshnessOf(e: Dated, now: Date = new Date()): Freshness {
  if (!e.asOf || e.supersededBy || (e.source && e.source.kind !== 'LAW')) return { ageMonths: e.asOf ? monthsSince(e.asOf, now) : null, stale: false };
  const ageMonths = monthsSince(e.asOf, now);
  return { ageMonths, stale: ageMonths !== null && ageMonths >= STALE_AFTER_MONTHS };
}

export interface StaleEntry {
  id: string;
  title: string;
  asOf: string;
  ageMonths: number;
}

/** Stale entries, oldest first. */
export function staleEntries(library: readonly KnowledgeEntry[], now: Date = new Date()): StaleEntry[] {
  const out: StaleEntry[] = [];
  for (const e of library) {
    const f = freshnessOf(e, now);
    if (f.stale && e.asOf && f.ageMonths !== null) out.push({ id: e.id, title: e.title, asOf: e.asOf, ageMonths: f.ageMonths });
  }
  return out.sort((a, b) => b.ageMonths - a.ageMonths || a.id.localeCompare(b.id));
}
