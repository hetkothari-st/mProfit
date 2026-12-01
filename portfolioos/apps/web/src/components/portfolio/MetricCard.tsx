import type { LucideIcon } from 'lucide-react';
import { ArrowDown, ArrowUp, Minus } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Money } from '@/components/ui/money';
import { AutoFitText } from '@/components/ui/AutoFitText';
import { cn } from '@/lib/cn';

interface MetricCardProps {
  label: string;
  value: string;
  icon?: LucideIcon;
  trend?: {
    value: string;
    direction: 'up' | 'down' | 'flat';
  };
  hint?: string;
  /** Optional element beside the label, e.g. an InfoTip explaining the metric. */
  info?: React.ReactNode;
}

function looksLikeMoney(s: string) {
  return /[₹]|^Rs\.?/.test(s) || /^[+-]?[\d,]+(\.\d+)?$/.test(s);
}

export function MetricCard({ label, value, icon: Icon, trend, hint, info }: MetricCardProps) {
  const isMoney = looksLikeMoney(value);

  return (
    <Card className="group relative flex h-full flex-col overflow-hidden p-4 sm:p-5 transition-shadow hover:shadow-elev-lg hover:ring-2 hover:ring-accent/40">

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-kerned text-muted-foreground">
            <span>{label}</span>
            {info}
          </div>
          <AutoFitText className="mt-3">
            {isMoney ? (
              <Money
                className="numeric-display text-[26px] leading-[1.05] tracking-tight text-foreground"
                symbolClassName="text-[0.66em] -translate-y-[0.14em] text-accent-ink/85"
              >
                {value}
              </Money>
            ) : (
              <div className="numeric-display text-[26px] leading-[1.05] tracking-tight text-foreground">
                {value}
              </div>
            )}
          </AutoFitText>
        </div>
        {Icon && (
          <div className="hidden sm:grid h-10 w-10 shrink-0 place-items-center rounded-full border border-border/70 bg-background/40 transition-colors group-hover:border-accent/50">
            <Icon className="h-4 w-4 text-accent-ink" strokeWidth={1.6} />
          </div>
        )}
      </div>

      {(trend || hint) && (
        // Pinned to the bottom so a row of cards lines up whatever each one carries.
        <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-3">
          {trend && (
            <div
              className={cn(
                'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium',
                trend.direction === 'up' && 'border-positive/30 bg-positive/10 text-positive',
                trend.direction === 'down' && 'border-negative/30 bg-negative/10 text-negative',
                trend.direction === 'flat' && 'border-border bg-muted/60 text-muted-foreground',
              )}
            >
              {trend.direction === 'up' && <ArrowUp className="h-3 w-3" strokeWidth={2.2} />}
              {trend.direction === 'down' && <ArrowDown className="h-3 w-3" strokeWidth={2.2} />}
              {trend.direction === 'flat' && <Minus className="h-3 w-3" strokeWidth={2.2} />}
              <span className="numeric">{trend.value}</span>
            </div>
          )}
          {/* "XIRR -27.0% · TWR -29.3%" becomes one pill per figure instead of a wrapping sentence. */}
          {hint?.split(' · ').map((part) => (
            <span
              key={part}
              className={cn(
                'inline-flex items-center rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[11px] tabular-nums',
                /[-−]\d/.test(part) ? 'text-negative' : 'text-muted-foreground',
              )}
            >
              {part}
            </span>
          ))}
        </div>
      )}
    </Card>
  );
}
