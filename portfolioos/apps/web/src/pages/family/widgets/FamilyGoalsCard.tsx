import { useMemo } from 'react';
import { CalendarDays, Info, Loader2, PiggyBank, Target, UserRound, Wallet } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { formatINR, formatDateIST } from '@everypaisa/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Money } from '@/components/ui/money';
import { cn } from '@/lib/cn';
import {
  FAMILY_GOAL_CATEGORY_LABEL,
  memberLabel,
  type FamilyGoal,
  type FamilyGoals,
} from '@/api/family/familyDashboard.api';
import { goalVisual } from '@/pages/goals/goalVisual';
import { PartialDataNotice } from './RestrictedNotice';
import { isPositiveMoney } from './money';

/**
 * Shared goals across the household, soonest deadline first.
 *
 * Sorting by target date rather than by size is deliberate: a ₹5 L wedding
 * eleven months out is a more actionable row than a ₹3 Cr retirement in 2049,
 * and this card exists to tell the family what to fund next.
 */

const DAY_MS = 86_400_000;

function daysUntil(iso: string): number | null {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return Math.round((t - Date.now()) / DAY_MS);
}

function formatDate(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '—';
  return formatDateIST(new Date(t));
}

/** "in 8 months" / "overdue by 12 days" — the phrasing the sort is built on. */
function horizonLabel(days: number | null): string {
  if (days === null) return 'No target date';
  if (days < 0) {
    const overdue = Math.abs(days);
    return overdue < 60
      ? `${overdue} day${overdue === 1 ? '' : 's'} overdue`
      : `${Math.round(overdue / 30)} months overdue`;
  }
  if (days === 0) return 'Due today';
  if (days < 45) return `${days} day${days === 1 ? '' : 's'} left`;
  if (days < 730) return `${Math.round(days / 30)} months left`;
  return `${(days / 365).toFixed(1)} years left`;
}

export interface FamilyGoalsCardProps {
  data: FamilyGoals | undefined;
  isLoading: boolean;
  isError: boolean;
}

export function FamilyGoalsCard({ data, isLoading, isError }: FamilyGoalsCardProps) {
  // The goals endpoint reports hidden MEMBERS, not hidden goals: a member
  // whose GOAL category is not shared contributes an unknown number of goals,
  // so the count we can honestly show is of people, not rows.
  const hiddenMembers = data?.hiddenMemberCount ?? 0;

  const goals = useMemo(() => {
    const rows = (data?.goals ?? []).map((g) => ({
      ...g,
      days: daysUntil(g.targetDate),
    }));
    // Nearest deadline leads; dateless goals sink to the bottom rather than
    // sorting as "the year 1970".
    return rows.sort((a, b) => {
      if (a.days === null && b.days === null) return 0;
      if (a.days === null) return 1;
      if (b.days === null) return -1;
      return a.days - b.days;
    });
  }, [data]);

  const offTrack = goals.filter((g) => g.isOnTrack === false).length;

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          <div className="min-w-0">
            <p className="text-[10px] font-medium uppercase tracking-kerned text-accent-ink/85">
              Shared goals
            </p>
            <CardTitle className="mt-1">What the household is saving for</CardTitle>
          </div>
          {goals.length > 0 && (
            <span
              className={cn(
                'inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1 text-[12.5px] font-medium tabular-nums',
                offTrack > 0
                  ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
                  : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
              )}
            >
              <i className={cn('inline-block h-1.5 w-1.5 rounded-full', offTrack > 0 ? 'bg-rose-500' : 'bg-emerald-500')} />
              {offTrack > 0 ? `${offTrack} of ${goals.length} off track` : 'All on track'}
            </span>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {isLoading && (
          <div className="flex h-40 items-center justify-center text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        )}

        {isError && !isLoading && (
          <p className="py-6 text-sm text-negative">
            Couldn&apos;t load the family&apos;s goals. Try again shortly.
          </p>
        )}

        {!isLoading && !isError && (
          <PartialDataNotice
            hiddenCount={hiddenMembers}
            what="This list"
          />
        )}

        {!isLoading && !isError && goals.length === 0 && (
          <div className="grid h-40 place-items-center rounded-md border border-dashed text-center text-sm text-muted-foreground">
            <span className="max-w-sm px-4">
              <Target className="mx-auto mb-2 h-5 w-5" strokeWidth={1.6} />
              {hiddenMembers > 0
                ? 'No goals are shared with you. The household may well have goals, but their owners have not granted you the Goals category.'
                : 'No goals yet. Once a member creates one, it shows here with its owner, shortfall, and the monthly SIP it needs.'}
            </span>
          </div>
        )}

        {!isLoading && !isError && goals.length > 0 && (
          <ul className="space-y-3">
            {goals.map((g) => (
              <GoalRow key={g.id} goal={g} days={g.days} />
            ))}
          </ul>
        )}

        {!isLoading && !isError && goals.length > 0 && (
          <p className="flex items-start gap-2 rounded-xl bg-muted/40 px-3.5 py-3 text-[12px] leading-relaxed text-muted-foreground">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <span>
              &ldquo;Needs monthly&rdquo; is the SIP that closes the shortfall by the target
              date at the goal&apos;s assumed return. A goal is off track when the current
              contribution rate won&apos;t get there.
            </span>
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function Fact({
  icon: FactIcon,
  label,
  children,
}: {
  icon: LucideIcon;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0 rounded-xl bg-muted/40 px-3 py-2.5">
      <dt className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
        <FactIcon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} aria-hidden />
        {label}
      </dt>
      <dd className="mt-1 truncate text-[13.5px] font-semibold tabular-nums">{children}</dd>
    </div>
  );
}

function GoalRow({ goal, days }: { goal: FamilyGoal; days: number | null }) {
  const pct = Math.max(0, Math.min(100, goal.progressPct ?? 0));
  const urgent = days !== null && days < 180;
  const overdue = days !== null && days < 0;
  const off = goal.isOnTrack === false;
  const { Icon, tint } = goalVisual(goal.category, goal.name);
  const needsSip = goal.requiredMonthlySip !== null && isPositiveMoney(goal.requiredMonthlySip);

  return (
    <li className="rounded-2xl border border-border/70 bg-card/40 p-4">
      <div className="flex items-start gap-3">
        <span className={cn('grid h-10 w-10 shrink-0 place-items-center rounded-xl', tint)}>
          <Icon className="h-5 w-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 text-[15px] font-semibold leading-snug" title={goal.name}>
            {goal.name}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
              {FAMILY_GOAL_CATEGORY_LABEL[goal.category]}
            </span>
            {off && (
              <span className="rounded-full bg-rose-500/10 px-2 py-0.5 text-[11px] font-medium text-rose-700 dark:text-rose-300">
                Off track
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="mt-4 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <Money className="numeric-display text-[22px] font-semibold leading-none text-foreground">
            {formatINR(goal.currentValue)}
          </Money>
          <p className="mt-1.5 text-[12px] text-muted-foreground">
            of <Money className="text-foreground/80">{formatINR(goal.targetAmount)}</Money>
          </p>
        </div>
        <span className="numeric shrink-0 text-[18px] font-semibold tabular-nums">{pct.toFixed(0)}%</span>
      </div>
      <div
        className="mt-2.5 h-2 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuenow={Math.round(pct)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${goal.name} progress`}
      >
        <div
          className={cn('h-full rounded-full transition-all', off ? 'bg-rose-500' : 'bg-accent')}
          style={{ width: `${Math.max(pct > 0 ? 2 : 0, pct)}%` }}
        />
      </div>

      {/* Ownership is never implicit on a shared surface: a goal always belongs
          to exactly one member, and the family needs to know who. */}
      <dl className="mt-4 grid grid-cols-2 gap-2">
        <Fact icon={UserRound} label="Owner">
          {memberLabel(goal.owner)}
        </Fact>
        <Fact icon={CalendarDays} label="Target date">
          {formatDate(goal.targetDate)}
        </Fact>
        <Fact icon={Wallet} label="Shortfall">
          <Money className={isPositiveMoney(goal.shortfall) ? 'text-foreground' : 'text-positive'}>
            {formatINR(goal.shortfall)}
          </Money>
        </Fact>
        {/* Null when the goal needs no further funding, or has no horizon to
            fund it over — distinct from a zero SIP, so it is checked before the
            amount is read. */}
        {needsSip ? (
          <Fact icon={PiggyBank} label="Needs monthly">
            <Money className="text-foreground">{formatINR(goal.requiredMonthlySip as string)}</Money>
          </Fact>
        ) : (
          <div />
        )}
      </dl>

      <p
        className={cn(
          'mt-3 text-[12.5px] font-medium',
          overdue ? 'text-negative' : urgent ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground',
        )}
      >
        {horizonLabel(days)}
      </p>
    </li>
  );
}
