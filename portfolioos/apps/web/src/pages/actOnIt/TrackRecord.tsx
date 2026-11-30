import { formatINR, type ActOnItView, formatDateIST } from '@everypaisa/shared';
import { CalendarCheck, EyeOff, Scale } from 'lucide-react';
import { cn } from '@/lib/cn';
import { CATEGORY_LABEL, barShare, outcomeLabel, stateLabel } from './actOnItView';

const RULES = [
  { Icon: CalendarCheck, text: 'Every advice kept, with its date and reasons' },
  { Icon: Scale, text: 'Priced against doing nothing, at real prices' },
  { Icon: EyeOff, text: "Moves we can't see are listed, not counted" },
];

/**
 * The track record (mockup v4): one big number — what acting earned against
 * doing nothing, counted only from moves seen in the data — a given → acted →
 * confirmed funnel, and the dated history drawn around a centre line: gains to
 * the right, misses to the left, hatched while waiting, blank when not measured.
 */
export function TrackRecord({ view }: { view: ActOnItView }) {
  const r = view.record;
  const max = Math.max(r.given, 1);
  const values = view.history.map((h) => h.outcomeInr);
  return (
    <section aria-labelledby="aoi-record" className="mt-14 grid items-start gap-10 lg:grid-cols-[340px_1fr]">
      <div>
        <h2 id="aoi-record" className="font-display text-[22px] text-muted-foreground">Your track record with us</h2>
        <p className="numeric-display-lg mt-1 text-[clamp(56px,7vw,80px)] font-semibold leading-[0.95] text-accent-ink">
          {formatINR(r.totalInr, { fractionDigits: 0 })}
        </p>
        <p className="mt-2.5 max-w-[30ch] text-[15px] text-muted-foreground">more than if you had done nothing, from the advice you acted on.</p>
        {r.missedInr !== '0.00' && (
          <p className="mt-1 text-[13px] text-negative">{formatINR(r.missedInr, { fractionDigits: 0 })} missed on advice you skipped.</p>
        )}
        <div className="mt-6 flex flex-col gap-2.5" aria-label="Advice given, acted on and confirmed">
          {[
            { n: r.given, label: 'given', cls: 'bg-foreground' },
            { n: r.acted, label: 'acted on', cls: 'bg-foreground/60' },
            { n: r.confirmed, label: 'confirmed in your data', cls: 'bg-accent' },
          ].map((f) => (
            <div key={f.label} className="flex items-center gap-3">
              <b className="numeric-display w-9 text-right text-[22px] font-semibold">{f.n}</b>
              <span className={cn('h-2.5 rounded', f.cls)} style={{ width: `${Math.max(6, (f.n / max) * 150)}px` }} />
              <span className="whitespace-nowrap text-[13px] text-muted-foreground">{f.label}</span>
            </div>
          ))}
        </div>
        <ul className="mt-7 space-y-2 text-[13px]" aria-label="How the record is kept">
          {RULES.map(({ Icon, text }) => (
            <li key={text} className="flex items-center gap-2.5 text-muted-foreground">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent/10 text-accent-ink"><Icon className="h-3.5 w-3.5" aria-hidden /></span>
              {text}
            </li>
          ))}
        </ul>
      </div>

      {view.history.length === 0 ? (
        <div className="rounded-3xl border border-dashed p-8 text-[14px] text-muted-foreground">
          Your history starts with your first piece of advice. Each one shows here with what happened next.
        </div>
      ) : (
        <ol className="divide-y divide-border/70 overflow-hidden rounded-3xl border bg-card">
          {view.history.map((h) => {
            const share = barShare(h.outcomeInr, values);
            const tone =
              h.outcome === 'GAINED'
                ? 'text-accent-ink'
                : h.outcome === 'MISSED' || h.outcome === 'LOST'
                  ? 'text-negative'
                  : 'text-muted-foreground';
            const dot =
              h.state === 'CONFIRMED'
                ? 'bg-accent'
                : h.state === 'ACCEPTED'
                  ? 'bg-warning'
                  : h.state === 'SKIPPED'
                    ? 'bg-negative'
                    : 'bg-muted-foreground/60';
            const measured = ['GAINED', 'MISSED', 'LOST', 'AVOIDED'].includes(h.outcome);
            return (
              <li
                key={h.id}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-3 px-5 py-4 transition-colors hover:bg-muted/30 sm:grid-cols-[minmax(0,1fr)_130px_112px] sm:px-6"
              >
                <div className="col-span-2 min-w-0 sm:col-span-1">
                  <time className="text-[11.5px] font-medium tabular-nums text-muted-foreground" dateTime={h.date}>
                    {formatDateIST(new Date(h.date), { month: 'short' })} {h.date.slice(0, 4)}
                  </time>
                  <b className="mt-0.5 line-clamp-2 block text-[15px] font-semibold leading-snug" title={h.headline}>
                    {h.headline}
                  </b>
                  <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-muted/60 px-2 py-0.5 text-foreground/80">
                      <i className={cn('inline-block h-1.5 w-1.5 rounded-full', dot)} />
                      {stateLabel(h.state)}
                    </span>
                    <span>{CATEGORY_LABEL[h.category] ?? h.category}</span>
                  </div>
                </div>

                {/* Magnitude, drawn around a centre line: gains to the right, misses to the left. */}
                <div className="relative h-1.5 rounded-full bg-muted/60" aria-hidden>
                  <span className="absolute inset-y-[-3px] left-1/2 w-px bg-border" />
                  {h.outcome === 'GAINED' && (
                    <span className="absolute left-1/2 h-full rounded-r-full bg-accent" style={{ width: `${share / 2}%` }} />
                  )}
                  {(h.outcome === 'MISSED' || h.outcome === 'LOST') && (
                    <span className="absolute right-1/2 h-full rounded-l-full bg-negative" style={{ width: `${share / 2}%` }} />
                  )}
                  {h.outcome === 'AVOIDED' && (
                    <span className="absolute left-1/2 h-full rounded-r-full bg-muted-foreground/40" style={{ width: `${share / 2}%` }} />
                  )}
                </div>

                <div className={cn('text-right', tone)}>
                  {measured ? (
                    <span className="numeric-display text-[18px] font-semibold">{outcomeLabel(h.outcome, h.outcomeInr)}</span>
                  ) : (
                    <span className="inline-flex items-center rounded-full border border-dashed border-border px-2.5 py-1 text-[12px]">
                      {outcomeLabel(h.outcome, h.outcomeInr)}
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
