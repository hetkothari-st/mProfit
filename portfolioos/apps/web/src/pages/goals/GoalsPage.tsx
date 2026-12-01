import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import {
  AlertTriangle,
  CalendarClock,
  CalendarDays,
  Check,
  CheckCircle2,
  CirclePause,
  CircleSlash,
  Hourglass,
  Loader2,
  Pencil,
  PiggyBank,
  Plus,
  Trash2,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { AutoFitText } from '@/components/ui/AutoFitText';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/common/EmptyState';
import { goalsApi, type GoalDTO, type GoalCategory } from '@/api/goals.api';
import { portfoliosApi } from '@/api/portfolios.api';
import { apiErrorMessage } from '@/api/client';
import { formatINR, formatDateIST, Decimal, humanizeEnum } from '@everypaisa/shared';
import { LockedFeature } from '@/components/common/LockedFeature';
import { GoalDialog } from './GoalDialog';
import { goalVisual } from './goalVisual';

const CATEGORY_LABEL: Record<GoalCategory, string> = {
  RETIREMENT: 'Retirement',
  CHILD_EDUCATION: 'Child education',
  HOME_PURCHASE: 'Home purchase',
  EMERGENCY_FUND: 'Emergency fund',
  FIRE_CORPUS: 'FIRE corpus',
  VEHICLE_PURCHASE: 'Vehicle',
  HEALTHCARE: 'Healthcare',
  TRAVEL: 'Travel',
  WEALTH_BUILDING: 'Wealth building',
  CUSTOM: 'Custom',
};

export function GoalsPage() {
  const qc = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<GoalDTO | null>(null);

  const { data: goals, isLoading } = useQuery({
    queryKey: ['goals'],
    queryFn: () => goalsApi.list(),
  });
  const { data: portfolios } = useQuery({
    queryKey: ['portfolios'],
    queryFn: () => portfoliosApi.list(),
  });

  const removeMut = useMutation({
    mutationFn: (id: string) => goalsApi.remove(id),
    onSuccess: () => {
      toast.success('Goal removed');
      qc.invalidateQueries({ queryKey: ['goals'] });
    },
    onError: (e) => toast.error(apiErrorMessage(e)),
  });

  const active = (goals ?? []).filter((g) => g.status === 'ACTIVE');
  const achieved = (goals ?? []).filter((g) => g.status === 'ACHIEVED');
  const paused = (goals ?? []).filter((g) => g.status === 'PAUSED' || g.status === 'ABANDONED');

  return (
    <div>
      <PageHeader
        title="Financial goals"
        description="Track progress against retirement, child education, FIRE corpus, and custom targets."
        actions={
          <Button
            onClick={() => {
              setEditing(null);
              setDialogOpen(true);
            }}
          >
            <Plus className="h-4 w-4" /> New goal
          </Button>
        }
      />

      <LockedFeature requiredTier="PLUS" featureName="Goal Planning">
        {isLoading && (
          <div className="py-10 text-center text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin inline" /> Loading…
          </div>
        )}

        {!isLoading && (goals ?? []).length === 0 && (
          <EmptyState
            title="No goals yet"
            description="Set a target amount and date, link contributing portfolios, and watch progress accrue."
            action={
              <Button
                onClick={() => {
                  setEditing(null);
                  setDialogOpen(true);
                }}
              >
                <Plus className="h-4 w-4" /> Create first goal
              </Button>
            }
          />
        )}

        {active.length > 0 && (
          <Section title="Active">
            <GoalGrid
              goals={active}
              portfolios={portfolios ?? []}
              onEdit={(g) => {
                setEditing(g);
                setDialogOpen(true);
              }}
              onDelete={(id) => {
                if (confirm('Delete this goal?')) removeMut.mutate(id);
              }}
            />
          </Section>
        )}

        {achieved.length > 0 && (
          <Section title="Achieved">
            <GoalGrid
              goals={achieved}
              portfolios={portfolios ?? []}
              onEdit={(g) => {
                setEditing(g);
                setDialogOpen(true);
              }}
              onDelete={(id) => {
                if (confirm('Delete this goal?')) removeMut.mutate(id);
              }}
            />
          </Section>
        )}

        {paused.length > 0 && (
          <Section title="Paused / abandoned">
            <GoalGrid
              goals={paused}
              portfolios={portfolios ?? []}
              onEdit={(g) => {
                setEditing(g);
                setDialogOpen(true);
              }}
              onDelete={(id) => {
                if (confirm('Delete this goal?')) removeMut.mutate(id);
              }}
            />
          </Section>
        )}

        {dialogOpen && (
          <GoalDialog
            open={dialogOpen}
            existing={editing}
            portfolios={portfolios ?? []}
            onClose={() => {
              setDialogOpen(false);
              setEditing(null);
            }}
            onSaved={() => {
              qc.invalidateQueries({ queryKey: ['goals'] });
              setDialogOpen(false);
              setEditing(null);
            }}
          />
        )}
      </LockedFeature>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-8">
      <h2 className="text-sm font-medium text-muted-foreground mb-3 uppercase tracking-wider">
        {title}
      </h2>
      {children}
    </div>
  );
}

interface GridProps {
  goals: GoalDTO[];
  portfolios: { id: string; name: string }[];
  onEdit: (g: GoalDTO) => void;
  onDelete: (id: string) => void;
}

function GoalGrid({ goals, portfolios, onEdit, onDelete }: GridProps) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      {goals.map((g) => (
        <GoalCard
          key={g.id}
          goal={g}
          portfolios={portfolios}
          onEdit={() => onEdit(g)}
          onDelete={() => onDelete(g.id)}
        />
      ))}
    </div>
  );
}

interface CardProps {
  goal: GoalDTO;
  portfolios: { id: string; name: string }[];
  onEdit: () => void;
  onDelete: () => void;
}

type Tone = 'ok' | 'warn' | 'bad' | 'neutral';

const TONE_BAR: Record<Tone, string> = {
  ok: 'bg-emerald-500',
  warn: 'bg-amber-500',
  bad: 'bg-rose-500',
  neutral: 'bg-primary',
};

function GoalCard({ goal, portfolios, onEdit, onDelete }: CardProps) {
  const linked = portfolios.filter((p) => goal.portfolioIds.includes(p.id));
  const pct = Math.round(goal.progressPct);
  const { Icon, tint } = goalVisual(goal.category, goal.name);
  const achieved = goal.status === 'ACHIEVED';
  const inactive = goal.status === 'PAUSED' || goal.status === 'ABANDONED';
  const tone: Tone = achieved ? 'ok' : goal.targetDatePassed ? 'warn' : goal.isOnTrack === false ? 'bad' : goal.isOnTrack ? 'ok' : 'neutral';

  return (
    <Card
      className={`group flex flex-col gap-5 p-5 transition-shadow hover:shadow-md sm:p-6 ${
        achieved
          ? 'border-emerald-500/30 bg-gradient-to-br from-emerald-500/[0.08] via-transparent to-transparent'
          : inactive
            ? 'border-dashed bg-muted/20'
            : ''
      }`}
    >
      <div className="flex items-start gap-3.5">
        <span
          className={`relative grid h-12 w-12 shrink-0 place-items-center rounded-2xl ${
            inactive ? 'bg-muted text-muted-foreground' : tint
          }`}
        >
          <Icon className="h-6 w-6" aria-hidden />
          {achieved && (
            <span className="absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full bg-emerald-500 text-white ring-2 ring-card">
              <Check className="h-3 w-3" strokeWidth={3} aria-hidden />
            </span>
          )}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className={`line-clamp-2 text-[17px] font-semibold leading-snug ${inactive ? 'text-foreground/70' : ''}`} title={goal.name}>
            {goal.name}
          </h3>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12.5px] text-muted-foreground">
            <span>{CATEGORY_LABEL[goal.category]}</span>
            <span aria-hidden>·</span>
            <span className="inline-flex items-center gap-1.5">
              <i
                className={`inline-block h-1.5 w-1.5 rounded-full ${
                  goal.priority === 'HIGH' ? 'bg-rose-500' : goal.priority === 'MEDIUM' ? 'bg-amber-500' : 'bg-muted-foreground/60'
                }`}
              />
              {humanizeEnum(goal.priority)} priority
            </span>
          </p>
        </div>
        <div className="-mr-1.5 -mt-1 flex shrink-0 items-center">
          <Button variant="ghost" size="sm" onClick={onEdit} aria-label={`Edit ${goal.name}`} title="Edit" className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground">
            <Pencil className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="sm" onClick={onDelete} aria-label={`Delete ${goal.name}`} title="Delete" className="h-8 w-8 p-0 text-muted-foreground hover:text-negative">
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {(achieved || inactive || goal.targetDatePassed || goal.isOnTrack !== null) && (
        <div className="-mt-2 flex flex-wrap gap-2">
          {achieved ? (
            <Chip tone="ok" icon={CheckCircle2}>Achieved</Chip>
          ) : (
            <>
              {inactive && (
                <Chip tone="neutral" icon={goal.status === 'PAUSED' ? CirclePause : CircleSlash}>
                  {humanizeEnum(goal.status)}
                </Chip>
              )}
              {!inactive && goal.targetDatePassed && <Chip tone="warn" icon={CalendarClock}>Target date passed</Chip>}
              {!inactive && !goal.targetDatePassed && goal.isOnTrack === false && <Chip tone="bad" icon={AlertTriangle}>Off track</Chip>}
              {!inactive && !goal.targetDatePassed && goal.isOnTrack === true && <Chip tone="ok" icon={CheckCircle2}>On track</Chip>}
            </>
          )}
        </div>
      )}

      <div>
        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <div className="numeric text-[26px] font-semibold leading-none tracking-tight tabular-nums">{formatINR(goal.currentValue)}</div>
            <div className="mt-1.5 text-[12.5px] text-muted-foreground">
              of <span className="tabular-nums text-foreground/80">{formatINR(goal.targetAmount)}</span>
            </div>
          </div>
          <div className={`text-[22px] font-semibold tabular-nums ${achieved ? 'text-emerald-600 dark:text-emerald-400' : 'text-foreground/90'}`}>{pct}%</div>
        </div>
        <div
          className="mt-3 h-2 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-valuenow={Math.min(100, pct)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`${goal.name} progress`}
        >
          <div className={`h-full rounded-full transition-all ${inactive ? 'bg-muted-foreground/40' : TONE_BAR[tone]}`} style={{ width: `${Math.max(pct > 0 ? 2 : 0, Math.min(100, pct))}%` }} />
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-2.5">
        {achieved ? (
          <>
            <Stat icon={CheckCircle2} label="Goal reached" value={formatINR(goal.targetAmount)} />
            <Stat icon={CalendarDays} label="Target date" value={formatDateIST(goal.targetDate)} />
          </>
        ) : inactive ? (
          <>
            <Stat icon={Wallet} label="Still to go" value={formatINR(goal.remaining)} />
            <Stat icon={CalendarDays} label="Target date" value={formatDateIST(goal.targetDate)} />
          </>
        ) : (
          <>
            <Stat icon={Wallet} label="Still to go" value={formatINR(goal.remaining)} />
            <Stat icon={CalendarDays} label="Target date" value={formatDateIST(goal.targetDate)} />
            <Stat icon={Hourglass} label="Time left" value={goal.targetDatePassed ? 'Date passed' : `${goal.yearsRemaining.toFixed(1)} years`} />
            {goal.requiredMonthlySip != null && (
              <Stat
                icon={PiggyBank}
                label="Save each month"
                value={formatINR(goal.requiredMonthlySip)}
                hint="What to put aside every month, from today, to reach the target on the target date (at the expected return you set, or with no growth if none)."
              />
            )}
          </>
        )}
      </dl>

      {!achieved && !inactive && goal.inflationAdjustedTarget != null && goal.inflationRate != null && (
        <p className="-mt-1 text-[12.5px] text-muted-foreground">
          With {inflationPct(goal.inflationRate)}% inflation the target becomes{' '}
          <span className="font-medium tabular-nums text-foreground/80">{formatINR(goal.inflationAdjustedTarget)}</span>.
        </p>
      )}

      {!achieved && !inactive && (goal.targetDatePassed || (goal.isOnTrack === false && goal.requiredCagr != null)) && (
        <div
          className={`flex items-start gap-2.5 rounded-xl px-3.5 py-3 text-[13px] leading-snug ${
            goal.targetDatePassed ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300' : 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
          }`}
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            {goal.targetDatePassed
              ? `Extend the date or top up. ${formatINR(goal.remaining)} is still short.`
              : `Your current savings alone would need to grow ${(goal.requiredCagr! * 100).toFixed(1)}% a year to get there on time.`}
          </span>
        </div>
      )}

      {linked.length > 0 && (
        <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-4 text-[12px] text-muted-foreground">
          <span className="mr-0.5">Linked</span>
          {linked.map((p) => (
            <span key={p.id} className="rounded-full bg-muted px-2.5 py-0.5 text-foreground/80 ring-1 ring-border/70">
              {p.name}
            </span>
          ))}
        </div>
      )}
    </Card>
  );
}

const CHIP_TONE: Record<Tone, string> = {
  ok: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  warn: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  bad: 'bg-rose-500/10 text-rose-700 dark:text-rose-300',
  neutral: 'bg-muted text-muted-foreground',
};

function Chip({ tone, icon: ChipIcon, children }: { tone: Tone; icon?: LucideIcon; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium ${CHIP_TONE[tone]}`}>
      {ChipIcon && <ChipIcon className="h-3.5 w-3.5" aria-hidden />}
      {children}
    </span>
  );
}

/** Stored as a fraction ("0.06"); shown as a percentage ("6"). */
function inflationPct(rate: string): string {
  return new Decimal(rate).times(100).toDecimalPlaces(2).toString();
}

function Stat({ icon: StatIcon, label, value, hint }: { icon: LucideIcon; label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl bg-muted/40 px-3.5 py-3" title={hint}>
      <dt className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
        <StatIcon className="h-3.5 w-3.5" aria-hidden />
        {label}
      </dt>
      <dd className="mt-1"><AutoFitText><span className="text-[14.5px] font-semibold tabular-nums">{value}</span></AutoFitText></dd>
    </div>
  );
}
