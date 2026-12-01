import { InfoTip } from '@/components/ui/info-tip';
import { FEATURE_INFO, type FeatureInfoKey } from '@/lib/featureInfo';

const ROWS = [
  ['What', 'what'],
  ['Does', 'does'],
  ['Helps', 'helps'],
] as const;

/**
 * The "i" next to a section or feature: what it is, what it does, why it helps,
 * one line each. Copy lives in lib/featureInfo.ts.
 */
export function FeatureInfo({ id, className, side }: { id: FeatureInfoKey; className?: string; side?: 'top' | 'right' | 'bottom' | 'left' }) {
  const info = FEATURE_INFO[id];
  return (
    <InfoTip title={info.title} className={className} side={side}>
      <dl className="space-y-1.5">
        {ROWS.map(([label, key]) => (
          <div key={key} className="grid grid-cols-[44px_minmax(0,1fr)] gap-2">
            <dt className="pt-px text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
            <dd>{info[key]}</dd>
          </div>
        ))}
      </dl>
    </InfoTip>
  );
}
