import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Check, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { portfoliosApi } from '@/api/portfolios.api';
import { apiErrorMessage } from '@/api/client';
import { cn } from '@/lib/cn';
import { BrandMark, BrandWordmark } from '@/components/brand/BrandLogo';
import { useAuthStore } from '@/stores/auth.store';
import { markOnboardingFinished, markOnboardingStarted } from '@/lib/onboardingProgress';
import {
  ONBOARDING_GROUPS,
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
const ICON_STROKE = 1.5;

function Eyebrow({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <p className={cn('text-[11px] uppercase tracking-kerned text-accent-ink/80', className)}>
      {children}
    </p>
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
  const dirRef = useRef<1 | -1>(1);
  const userId = useAuthStore((s) => s.user?.id);
  const userName = useAuthStore((s) => s.user?.name);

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
      <div className="text-center py-8">
        <p className="text-sm text-negative mb-4">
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
        <Eyebrow>Your accounts</Eyebrow>
        <h1 className="mt-2 font-display text-3xl sm:text-4xl leading-tight">What do you have?</h1>
        <p className="mt-2 mb-8 text-sm text-muted-foreground">
          Tap everything that applies. Rough numbers are fine.
        </p>
        <div className="space-y-7">
          {ONBOARDING_GROUPS.map((group) => (
            <div key={group.heading}>
              <p className="mb-2.5 text-[11px] uppercase tracking-kerned text-muted-foreground">
                {group.heading}
              </p>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {group.items.map((item, i) => {
                  const on = selected.includes(item.id);
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggle(item.id)}
                      style={{ animationDelay: `${i * 40}ms` }}
                      className={cn(
                        'ob-rise group flex items-center gap-4 rounded-lg border px-4 py-3.5 text-left transition-colors focus-ring',
                        on
                          ? 'border-accent bg-card'
                          : 'border-border bg-transparent hover:border-foreground/30 hover:bg-card/60',
                      )}
                    >
                      <Icon
                        strokeWidth={ICON_STROKE}
                        className={cn(
                          'h-[22px] w-[22px] shrink-0 transition-colors',
                          on ? 'text-accent-ink' : 'text-muted-foreground group-hover:text-foreground',
                        )}
                      />
                      <span className="flex-1 text-[15px] leading-tight">{item.label}</span>
                      <span
                        className={cn(
                          'grid h-[18px] w-[18px] shrink-0 place-items-center rounded-[5px] border transition-colors',
                          on ? 'border-accent bg-accent text-accent-foreground' : 'border-border',
                        )}
                      >
                        {on && <Check className="h-3 w-3" strokeWidth={3} />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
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
            disabled={selected.length === 0}
            onClick={() => {
              setStepIndex(0);
              go('add');
            }}
          >
            {selected.length ? `Continue · ${selected.length} selected` : 'Continue'}
            <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    );
  } else if (phase === 'add' && currentId) {
    width = 'max-w-4xl';
    const item = onboardingItem(currentId);
    const addedHere = added[currentId] ?? [];
    const Icon = item.icon;
    body = (
      <div className="grid gap-10 md:grid-cols-[250px_minmax(0,1fr)]">
        {/* Your picture so far — fills in as entries are saved. */}
        <aside className="hidden md:block">
          <Eyebrow>Your picture</Eyebrow>
          <ol className="mt-4 space-y-1">
            {steps.map((id, i) => {
              const it = onboardingItem(id);
              const ItIcon = it.icon;
              const list = added[id] ?? [];
              const isCurrent = i === stepIndex;
              return (
                <li key={id}>
                  <div
                    className={cn(
                      'flex items-center gap-3 rounded-md px-2.5 py-2 transition-colors',
                      isCurrent && 'bg-card',
                    )}
                  >
                    <ItIcon
                      strokeWidth={ICON_STROKE}
                      className={cn(
                        'h-[18px] w-[18px] shrink-0',
                        isCurrent || list.length ? 'text-accent-ink' : 'text-muted-foreground',
                      )}
                    />
                    <span
                      className={cn(
                        'flex-1 text-[13.5px]',
                        isCurrent ? 'text-foreground' : 'text-muted-foreground',
                      )}
                    >
                      {it.label}
                    </span>
                    {list.length > 0 && (
                      <span className="ob-pop inline-flex items-center gap-1 text-xs tabular-nums text-accent-ink">
                        <Check className="h-3 w-3" strokeWidth={3} />
                        {list.length}
                      </span>
                    )}
                  </div>
                  {list.length > 0 && (
                    <ul className="ml-[38px] mt-0.5 mb-1.5 space-y-0.5 border-l pl-3">
                      {list.slice(-3).map((line, j) => (
                        <li
                          key={`${j}-${line}`}
                          className="ob-rise truncate text-xs text-muted-foreground"
                        >
                          {line}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ol>
        </aside>

        <div className="min-w-0">
          <div className="mb-6 flex items-center justify-between text-xs text-muted-foreground">
            <button
              type="button"
              onClick={back}
              className="inline-flex items-center gap-1 transition-colors hover:text-foreground"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back
            </button>
            <div className="flex items-center gap-1.5">
              {steps.map((id, i) => (
                <span
                  key={id}
                  className={cn(
                    'h-0.5 w-7 rounded-full transition-colors duration-500',
                    i <= stepIndex ? 'bg-accent' : 'bg-border',
                    i < stepIndex && 'opacity-60',
                  )}
                />
              ))}
              <span className="ml-2 tabular-nums">
                {stepIndex + 1} of {steps.length}
              </span>
            </div>
          </div>

          <div className="mb-1 flex items-center gap-3">
            <Icon strokeWidth={ICON_STROKE} className="h-6 w-6 text-accent-ink" />
            <h1 className="font-display text-3xl leading-tight">{item.label}</h1>
          </div>
          <p className="mb-6 text-sm text-muted-foreground">{item.prompt}</p>

          {/* Mobile has no side rail, so the saved lines show inline. */}
          {addedHere.length > 0 && (
            <ul className="mb-4 space-y-1.5 md:hidden">
              {addedHere.map((line, i) => (
                <li
                  key={i}
                  className="ob-rise flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm"
                >
                  <Check className="h-4 w-4 shrink-0 text-accent-ink" />
                  <span className="truncate">{line}</span>
                </li>
              ))}
            </ul>
          )}

          <div className="rounded-xl border bg-card/60 p-5 sm:p-6">
            {/* Keyed per item so switching steps starts each form clean. */}
            <QuickAddForm
              key={currentId}
              item={currentId}
              portfolioId={portfolioQuery.data.id}
              onSaved={(summary) =>
                setAdded((prev) => ({ ...prev, [currentId]: [...(prev[currentId] ?? []), summary] }))
              }
            />
          </div>

          <div className="mt-6 flex items-center justify-end">
            <Button
              size="lg"
              variant={addedHere.length > 0 ? 'default' : 'ghost'}
              onClick={next}
            >
              {addedHere.length > 0 ? (stepIndex + 1 < steps.length ? 'Next' : 'Finish') : 'Skip'}
              <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>
    );
  } else {
    width = 'max-w-2xl';
    body = (
      <div>
        <Eyebrow>{totalAdded > 0 ? 'All set' : 'Nothing yet'}</Eyebrow>
        <h1 className="mt-2 font-display text-4xl sm:text-5xl leading-[1.05]">
          {totalAdded > 0 ? "You're ready." : 'No problem.'}
        </h1>
        <p className="mt-3 text-sm text-muted-foreground">
          {totalAdded > 0
            ? `${totalAdded} ${totalAdded === 1 ? 'entry' : 'entries'} added. Refine any of them from its own page.`
            : 'You can add investments any time from the sidebar.'}
        </p>
        {totalAdded > 0 && (
          <ul className="mt-8 divide-y border-y">
            {steps
              .filter((id) => (added[id]?.length ?? 0) > 0)
              .map((id, i) => {
                const it = onboardingItem(id);
                const ItIcon = it.icon;
                return (
                  <li
                    key={id}
                    style={{ animationDelay: `${i * 70}ms` }}
                    className="ob-rise flex items-center gap-4 py-3.5"
                  >
                    <ItIcon strokeWidth={ICON_STROKE} className="h-5 w-5 shrink-0 text-accent-ink" />
                    <span className="flex-1 text-[15px]">{it.label}</span>
                    <span className="text-sm tabular-nums text-muted-foreground">
                      {added[id]!.length} added
                    </span>
                  </li>
                );
              })}
          </ul>
        )}
        <div className="mt-9 flex items-center gap-4">
          <Button onClick={finish} size="lg">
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
              Add more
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
        @keyframes ob-in-r { from { opacity: 0; transform: translateX(22px) } to { opacity: 1; transform: none } }
        @keyframes ob-in-l { from { opacity: 0; transform: translateX(-22px) } to { opacity: 1; transform: none } }
        @keyframes ob-rise { from { opacity: 0; transform: translateY(8px) } to { opacity: 1; transform: none } }
        @keyframes ob-pop { 0% { opacity: 0; transform: scale(.7) } 100% { opacity: 1; transform: none } }
        .ob-in-r { animation: ob-in-r .4s cubic-bezier(.2,.8,.2,1) both }
        .ob-in-l { animation: ob-in-l .4s cubic-bezier(.2,.8,.2,1) both }
        .ob-rise { animation: ob-rise .45s cubic-bezier(.2,.8,.2,1) both }
        .ob-pop { animation: ob-pop .3s cubic-bezier(.2,.8,.2,1) both }
        @media (prefers-reduced-motion: reduce) { .ob-in-r,.ob-in-l,.ob-rise,.ob-pop { animation: none } }
      `}</style>

      {/* One faint accent wash from the top; nothing else decorative. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-[26rem]"
        style={{
          background:
            'radial-gradient(60% 100% at 50% 0%, hsl(var(--accent) / 0.08), transparent 70%)',
        }}
      />

      {/* Progress hairline */}
      <div className="relative h-px bg-border">
        <div
          className="absolute left-0 h-0.5 bg-accent transition-all duration-700"
          style={{ width: `${((phaseIdx + 1) / PHASE_ORDER.length) * 100}%`, top: -0.5 }}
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
        <div
          key={`${phase}-${stepIndex}`}
          className={cn(animClass, 'w-full', width)}
        >
          {body}
        </div>
      </main>
    </div>
  );
}
