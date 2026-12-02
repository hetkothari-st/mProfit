import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Decimal } from 'decimal.js';
import { ArrowLeft, ArrowRight, Check, Loader2, Sparkles, Trophy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { portfoliosApi } from '@/api/portfolios.api';
import { apiErrorMessage } from '@/api/client';
import { cn } from '@/lib/cn';
import { BrandMark, BrandWordmark } from '@/components/brand/BrandLogo';
import { useAuthStore } from '@/stores/auth.store';
import { markOnboardingFinished, markOnboardingStarted } from '@/lib/onboardingProgress';
import {
  ASSET_ITEM_IDS,
  ITEM_COLOR,
  ONBOARDING_ITEMS,
  onboardingItem,
  type OnboardingItemId,
} from './onboardingItems';
import { QuickAddForm } from './QuickAddForms';
import { WelcomePanels } from './WelcomePanels';

interface Props {
  onComplete: () => void;
}

type Phase = 'welcome' | 'pick' | 'add' | 'done';
const PHASE_ORDER: Phase[] = ['welcome', 'pick', 'add', 'done'];

// Fine strokes read as drawn, not stamped: the tiles carry the colour, the
// glyph stays light.

const MILESTONES: Array<{ at: number; text: string }> = [
  { at: 1e7, text: 'Crorepati club' },
  { at: 1e6, text: '₹10 lakh milestone' },
  { at: 1e5, text: 'Lakh club' },
  { at: 1, text: 'Great start' },
];

const inr = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');

function CountUp({ value }: { value: number }) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / 700);
      const cur = a + (value - a) * (1 - Math.pow(1 - p, 3));
      from.current = cur;
      setShown(cur);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{inr(shown)}</>;
}

interface Seg {
  id: OnboardingItemId;
  label: string;
  color: string;
  value: number;
}

/** Donut whose slices grow as holdings are saved. */
function AllocRing({
  segs,
  total,
  size = 200,
  label = 'You own',
}: {
  segs: Seg[];
  total: number;
  size?: number;
  label?: string;
}) {
  const r = 74;
  const C = 2 * Math.PI * r;
  const gap = segs.length > 1 ? 3 : 0;
  let acc = 0;
  return (
    <div className="relative mx-auto" style={{ width: size, height: size }}>
      <svg viewBox="0 0 180 180" className="h-full w-full -rotate-90">
        <circle
          cx="90"
          cy="90"
          r={r}
          fill="none"
          strokeWidth="14"
          style={{ stroke: 'hsl(var(--muted) / 0.7)' }}
        />
        {total > 0 &&
          segs.map((s) => {
            const frac = s.value / total;
            const len = Math.max(0, frac * C - gap);
            const off = -acc * C;
            acc += frac;
            return (
              <circle
                key={s.id}
                cx="90"
                cy="90"
                r={r}
                fill="none"
                strokeWidth="14"
                strokeDasharray={`${len} ${C}`}
                strokeDashoffset={off}
                style={{
                  stroke: s.color,
                  filter: `drop-shadow(0 0 6px ${s.color}88)`,
                  transition:
                    'stroke-dasharray .7s cubic-bezier(.2,.8,.2,1), stroke-dashoffset .7s cubic-bezier(.2,.8,.2,1)',
                }}
              />
            );
          })}
      </svg>
      <div className="absolute inset-0 grid place-items-center px-6 text-center">
        <div>
          <div className="text-[11px] uppercase tracking-widest text-muted-foreground">{label}</div>
          <div
            className={cn(
              'font-display tabular-nums leading-tight',
              size > 220 ? 'text-3xl' : 'text-2xl',
            )}
          >
            <CountUp value={total} />
          </div>
        </div>
      </div>
    </div>
  );
}

function Confetti() {
  const pieces = useMemo(
    () =>
      Array.from({ length: 44 }, (_, i) => ({
        left: Math.random() * 100,
        delay: Math.random() * 0.9,
        dur: 2.2 + Math.random() * 1.8,
        hue: (i * 47) % 360,
      })),
    [],
  );
  return (
    <div className="pointer-events-none fixed inset-0 z-40 overflow-hidden" aria-hidden>
      {pieces.map((p, i) => (
        <span
          key={i}
          className="absolute top-0 h-2.5 w-1.5 rounded-sm"
          style={{
            left: `${p.left}%`,
            background: `hsl(${p.hue} 80% 60%)`,
            animation: `ob-fall ${p.dur}s ${p.delay}s ease-in both`,
          }}
        />
      ))}
    </div>
  );
}

/**
 * New-account setup: read what this is and what happens to your data, pick
 * what you own, add each with a few fields, land on a dashboard that already
 * has numbers. Every step can be skipped.
 */
export function OnboardingWizard({ onComplete }: Props) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [phase, setPhase] = useState<Phase>('welcome');
  const [selected, setSelected] = useState<OnboardingItemId[]>([]);
  const [stepIndex, setStepIndex] = useState(0);
  const [added, setAdded] = useState<Partial<Record<OnboardingItemId, string[]>>>({});
  // What each asset type has been saved for so far (Decimal, never a float).
  const [amounts, setAmounts] = useState<Partial<Record<OnboardingItemId, Decimal>>>({});
  const dirRef = useRef<1 | -1>(1);
  const userId = useAuthStore((s) => s.user?.id);
  const userName = useAuthStore((s) => s.user?.name);
  const firstName = (userName ?? '').trim().split(/\s+/)[0] ?? '';

  // Remember that this account is mid-setup, so signing in again resumes it.
  useEffect(() => {
    if (userId) markOnboardingStarted(userId);
  }, [userId]);

  // Every holding needs a portfolio, so one is created up front instead of
  // asking the user to name it. `onboarding: true` makes this idempotent
  // server-side: an account that already has a portfolio gets that one back.
  const portfolioQuery = useQuery({
    // Per account: never reuse another account's portfolio id from the cache.
    queryKey: ['onboarding', 'portfolio', userId],
    queryFn: () =>
      portfoliosApi.create({ name: 'My Portfolio', type: 'INVESTMENT', onboarding: true }),
    enabled: Boolean(userId),
    staleTime: Infinity,
    retry: 1,
  });

  const finish = () => {
    if (userId) markOnboardingFinished(userId);
    onComplete();
    // Everything added here feeds the dashboard; make sure it refetches.
    // Not the onboarding portfolio query itself — refetching that would POST
    // the create again.
    void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'onboarding' });
    navigate('/dashboard', { replace: true });
  };

  const go = (p: Phase, dir: 1 | -1 = 1) => {
    dirRef.current = dir;
    setPhase(p);
  };

  const toggle = (id: OnboardingItemId) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  // Keep the steps in the order the picker shows them, not tap order.
  const steps = ONBOARDING_ITEMS.map((i) => i.id).filter((id) => selected.includes(id));
  const currentId = steps[stepIndex];
  const totalAdded = Object.values(added).reduce((n, list) => n + (list?.length ?? 0), 0);

  // Largest slice first, drawn from asset types only.
  const segs: Seg[] = useMemo(
    () =>
      ONBOARDING_ITEMS.filter((i) => ASSET_ITEM_IDS.has(i.id) && amounts[i.id]?.gt(0))
        .map((i) => ({
          id: i.id,
          label: i.label,
          color: ITEM_COLOR[i.id],
          value: amounts[i.id]!.toNumber(),
        }))
        .sort((a, b) => b.value - a.value),
    [amounts],
  );
  const total = useMemo(
    () =>
      ONBOARDING_ITEMS.filter((i) => ASSET_ITEM_IDS.has(i.id))
        .reduce((sum, i) => sum.plus(amounts[i.id] ?? 0), new Decimal(0))
        .toNumber(),
    [amounts],
  );
  const top = segs[0];
  const milestone = MILESTONES.find((m) => total >= m.at);

  // The ambient glow follows what the user is looking at.
  const glow =
    phase === 'add' && currentId
      ? ITEM_COLOR[currentId]
      : phase === 'done' && top
        ? top.color
        : 'hsl(var(--accent))';

  const next = () => {
    dirRef.current = 1;
    if (stepIndex + 1 < steps.length) setStepIndex(stepIndex + 1);
    else setPhase('done');
  };

  const back = () => {
    dirRef.current = -1;
    if (stepIndex > 0) setStepIndex(stepIndex - 1);
    else setPhase('pick');
  };

  let body: JSX.Element;
  let width = 'max-w-xl';

  if (phase === 'welcome') {
    // Shown while the portfolio call is still in flight: there is nothing to
    // wait for here, and a spinner before a welcome reads badly.
    body = <WelcomePanels name={userName} onDone={() => go('pick')} />;
  } else if (portfolioQuery.isLoading) {
    body = (
      <div className="flex justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  } else if (portfolioQuery.isError || !portfolioQuery.data) {
    body = (
      <div className="py-8 text-center">
        <p className="mb-4 text-sm text-negative">
          {apiErrorMessage(portfolioQuery.error, 'Could not set up your account')}
        </p>
        <Button variant="outline" onClick={() => void portfolioQuery.refetch()}>
          Try again
        </Button>
      </div>
    );
  } else if (phase === 'pick') {
    width = 'max-w-3xl';
    body = (
      <div>
        <h1 className="text-center font-display text-3xl leading-tight sm:text-4xl">
          What do you have?
        </h1>
        <p className="mb-8 mt-2 text-center text-sm text-muted-foreground">
          Tap everything that applies. Rough numbers are fine.
        </p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
          {ONBOARDING_ITEMS.map((item, i) => {
            const on = selected.includes(item.id);
            const Icon = item.icon;
            const color = ITEM_COLOR[item.id];
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(item.id)}
                style={{
                  animationDelay: `${i * 45}ms`,
                  borderColor: on ? color : undefined,
                  background: on ? `${color}1a` : undefined,
                  boxShadow: on ? `0 0 0 1px ${color}, 0 14px 34px -12px ${color}99` : undefined,
                }}
                className="ob-rise relative flex flex-col items-center gap-3 rounded-2xl border bg-card/70 p-5 backdrop-blur transition-all duration-200 hover:-translate-y-1 active:scale-95 sm:p-6 focus-ring"
              >
                {on && (
                  <span
                    className="ob-pop absolute right-2.5 top-2.5 grid h-5 w-5 place-items-center rounded-full text-black"
                    style={{ background: color }}
                  >
                    <Check className="h-3 w-3" strokeWidth={3} />
                  </span>
                )}
                <span
                  className={cn(
                    'grid h-14 w-14 place-items-center rounded-2xl transition-transform duration-300 sm:h-16 sm:w-16',
                    on && 'scale-105',
                  )}
                  style={{ background: `${color}1f`, color }}
                >
                  <Icon strokeWidth={1.75} className="h-7 w-7 sm:h-8 sm:w-8" />
                </span>
                <span className="text-center text-sm font-medium sm:text-[15px]">{item.label}</span>
              </button>
            );
          })}
        </div>
        <div className="mt-9 flex items-center justify-between">
          <button
            type="button"
            onClick={finish}
            className="text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            Skip — I&apos;ll add things later
          </button>
          <Button
            size="lg"
            className="shadow-lg"
            disabled={selected.length === 0}
            onClick={() => {
              setStepIndex(0);
              go('add');
            }}
          >
            {selected.length ? `Continue · ${selected.length}` : 'Continue'}
            <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    );
  } else if (phase === 'add' && currentId) {
    width = 'max-w-4xl';
    const item = onboardingItem(currentId);
    const color = ITEM_COLOR[currentId];
    const addedHere = added[currentId] ?? [];
    const Icon = item.icon;
    body = (
      <div>
        <div className="mb-6 flex items-center gap-1.5">
          {steps.map((id, i) => (
            <span
              key={id}
              className="h-1.5 w-10 rounded-full transition-all duration-500"
              style={{
                background: i <= stepIndex ? ITEM_COLOR[id] : 'hsl(var(--border))',
                opacity: i < stepIndex ? 1 : i === stepIndex ? 0.8 : 0.5,
              }}
            />
          ))}
          <span className="ml-3 text-xs tabular-nums text-muted-foreground">
            {stepIndex + 1} of {steps.length}
          </span>
        </div>

        <div className="grid items-start gap-10 md:grid-cols-[230px_minmax(0,1fr)]">
          {/* Live picture */}
          <div className="text-center md:sticky md:top-8">
            <AllocRing segs={segs} total={total} size={210} />
            {milestone && total > 0 && (
              <div
                key={milestone.text}
                className="ob-pop mt-3 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium"
                style={{ background: `${glow}22`, color: glow }}
              >
                <Trophy className="h-3.5 w-3.5" /> {milestone.text}
              </div>
            )}
            <div className="mx-auto mt-4 max-w-[210px] space-y-1.5 text-left">
              {segs.map((s) => (
                <div key={s.id} className="flex items-center gap-2 text-xs">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: s.color }} />
                  <span className="flex-1 truncate text-muted-foreground">{s.label}</span>
                  <span className="tabular-nums">{Math.round((s.value / total) * 100)}%</span>
                </div>
              ))}
            </div>
          </div>

          <div className="min-w-0">
            <div
              className="rounded-2xl border bg-card/80 p-5 backdrop-blur sm:p-6"
              style={{ boxShadow: `0 20px 50px -25px ${color}99` }}
            >
              <div className="mb-1 flex items-center gap-3">
                <span
                  className="grid h-12 w-12 place-items-center rounded-xl"
                  style={{ background: `${color}22`, color }}
                >
                  <Icon strokeWidth={1.75} className="h-6 w-6" />
                </span>
                <h1 className="font-display text-2xl leading-tight sm:text-3xl">{item.label}</h1>
              </div>
              <p className="mb-5 mt-2 text-sm text-muted-foreground">{item.prompt}</p>

              {addedHere.length > 0 && (
                <ul className="mb-4 space-y-1.5">
                  {addedHere.map((line, i) => (
                    <li
                      key={`${i}-${line}`}
                      className="ob-rise flex items-center gap-2 rounded-lg px-3 py-2 text-sm"
                      style={{ background: `${color}14` }}
                    >
                      <Check className="h-4 w-4 shrink-0" style={{ color }} strokeWidth={2.5} />
                      <span className="truncate">{line}</span>
                    </li>
                  ))}
                </ul>
              )}

              {/* Keyed per item so switching steps starts each form clean. */}
              <QuickAddForm
                key={currentId}
                item={currentId}
                portfolioId={portfolioQuery.data.id}
                onSaved={(summary, value) => {
                  setAdded((prev) => ({
                    ...prev,
                    [currentId]: [...(prev[currentId] ?? []), summary],
                  }));
                  if (value) {
                    setAmounts((prev) => ({
                      ...prev,
                      [currentId]: (prev[currentId] ?? new Decimal(0)).plus(value),
                    }));
                  }
                }}
              />
            </div>

            <div className="mt-6 flex items-center justify-between">
              <button
                type="button"
                onClick={back}
                className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
              >
                <ArrowLeft className="h-4 w-4" /> Back
              </button>
              <Button
                size="lg"
                className={addedHere.length > 0 ? 'shadow-lg' : undefined}
                variant={addedHere.length > 0 ? 'default' : 'ghost'}
                onClick={next}
              >
                {addedHere.length > 0
                  ? stepIndex + 1 < steps.length
                    ? 'Next'
                    : 'Finish'
                  : 'Skip'}
                <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  } else {
    width = 'max-w-3xl';
    body = (
      <div className="relative text-center">
        {totalAdded > 0 && <Confetti />}
        <h1 className="font-display text-4xl leading-tight sm:text-5xl">
          <Sparkles
            className="mr-2 inline h-8 w-8 -mt-1"
            style={{ color: glow }}
            strokeWidth={1.75}
          />
          {totalAdded > 0
            ? `You're set${firstName ? `, ${firstName}` : ''}!`
            : 'Nothing added yet'}
        </h1>
        <p className="mb-8 mt-3 text-sm text-muted-foreground">
          {totalAdded > 0
            ? `${totalAdded} ${totalAdded === 1 ? 'entry' : 'entries'} added. Refine any of them from its own page.`
            : 'No problem — you can add investments any time from the sidebar.'}
        </p>

        {total > 0 && (
          <>
            <AllocRing segs={segs} total={total} size={240} label="You own" />
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {segs.map((s, i) => (
                <span
                  key={s.id}
                  className="ob-rise rounded-full px-3 py-1 text-xs font-medium"
                  style={{
                    background: `${s.color}22`,
                    color: s.color,
                    animationDelay: `${400 + i * 80}ms`,
                  }}
                >
                  {s.label} · {Math.round((s.value / total) * 100)}%
                </span>
              ))}
            </div>
            {top && segs.length > 1 && (
              <p className="mt-4 text-sm text-muted-foreground">
                {Math.round((top.value / total) * 100)}% of it is in{' '}
                <span className="font-medium text-foreground">{top.label}</span>
              </p>
            )}
            {milestone && (
              <div
                className="ob-pop mt-3 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium"
                style={{ background: `${glow}22`, color: glow }}
              >
                <Trophy className="h-3.5 w-3.5" /> {milestone.text}
              </div>
            )}
          </>
        )}

        {totalAdded > 0 && total === 0 && (
          <ul className="mx-auto mb-2 max-w-md space-y-1.5 text-left">
            {steps
              .filter((id) => (added[id]?.length ?? 0) > 0)
              .map((id) => {
                const it = onboardingItem(id);
                const ItIcon = it.icon;
                return (
                  <li
                    key={id}
                    className="flex items-center gap-3 rounded-lg border px-3 py-2.5 text-sm"
                  >
                    <ItIcon strokeWidth={1.75} className="h-5 w-5" style={{ color: ITEM_COLOR[id] }} />
                    <span className="flex-1">{it.label}</span>
                    <span className="text-muted-foreground">{added[id]!.length}</span>
                  </li>
                );
              })}
          </ul>
        )}

        <div className="mt-9 flex flex-col items-center gap-3">
          <Button onClick={finish} size="lg" className="px-8 shadow-lg">
            Open dashboard
            <ArrowRight className="h-4 w-4" />
          </Button>
          {steps.length > 0 && (
            <button
              type="button"
              onClick={() => {
                dirRef.current = -1;
                setStepIndex(steps.length - 1);
                setPhase('add');
              }}
              className="text-sm text-muted-foreground transition-colors hover:text-foreground"
            >
              Go back and add more
            </button>
          )}
        </div>
      </div>
    );
  }

  const animClass = dirRef.current === 1 ? 'ob-in-r' : 'ob-in-l';
  const phaseIdx = PHASE_ORDER.indexOf(phase);

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-background">
      <style>{`
        @keyframes ob-in-r { from { opacity: 0; transform: translateX(40px) scale(.98) } to { opacity: 1; transform: none } }
        @keyframes ob-in-l { from { opacity: 0; transform: translateX(-40px) scale(.98) } to { opacity: 1; transform: none } }
        @keyframes ob-rise { from { opacity: 0; transform: translateY(16px) scale(.96) } to { opacity: 1; transform: none } }
        @keyframes ob-pop { 0% { transform: scale(.6); opacity: 0 } 70% { transform: scale(1.08) } 100% { transform: scale(1); opacity: 1 } }
        @keyframes ob-fall { 0% { transform: translateY(-20px) rotate(0); opacity: 1 } 100% { transform: translateY(105vh) rotate(720deg); opacity: 0 } }
        .ob-in-r { animation: ob-in-r .42s cubic-bezier(.2,.8,.2,1) both }
        .ob-in-l { animation: ob-in-l .42s cubic-bezier(.2,.8,.2,1) both }
        .ob-rise { animation: ob-rise .5s cubic-bezier(.2,.8,.2,1) both }
        .ob-pop { animation: ob-pop .4s cubic-bezier(.2,.8,.2,1) both }
        @media (prefers-reduced-motion: reduce) { .ob-in-r,.ob-in-l,.ob-rise,.ob-pop { animation: none } }
      `}</style>

      {/* Ambient glow that follows the current item. */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div
          className="absolute -left-40 -top-40 h-[28rem] w-[28rem] rounded-full opacity-25 blur-3xl transition-colors duration-700"
          style={{ background: glow }}
        />
        <div
          className="absolute -bottom-48 -right-32 h-[26rem] w-[26rem] rounded-full opacity-20 blur-3xl transition-colors duration-700"
          style={{ background: glow }}
        />
        <div
          className="absolute inset-0 opacity-[0.04]"
          style={{
            backgroundImage: 'radial-gradient(currentColor 1px, transparent 1px)',
            backgroundSize: '22px 22px',
          }}
        />
      </div>

      {/* Progress */}
      <div className="relative h-1.5 bg-muted/60">
        <div
          className="h-full transition-all duration-700"
          style={{
            width: `${((phaseIdx + 1) / PHASE_ORDER.length) * 100}%`,
            background: glow,
            boxShadow: `0 0 12px ${glow}`,
          }}
        />
      </div>

      <header className="relative flex items-center justify-between px-5 py-5 sm:px-10">
        <div className="flex items-center gap-3">
          <BrandMark className="h-9 w-9" />
          <BrandWordmark className="text-[20px]" />
        </div>
        {phase !== 'welcome' && phase !== 'done' && (
          <button
            type="button"
            onClick={finish}
            className="text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            Skip setup
          </button>
        )}
      </header>

      <main className="relative flex flex-1 items-start justify-center px-5 pb-12 pt-4 sm:items-center">
        <div key={`${phase}-${stepIndex}`} className={cn(animClass, 'w-full', width)}>
          {body}
        </div>
      </main>
    </div>
  );
}
