import type { ReactNode } from 'react';
import { useInRouterContext, useLocation } from 'react-router-dom';
import { FeatureInfo } from '@/components/ui/FeatureInfo';
import { ROUTE_INFO, type FeatureInfoKey } from '@/lib/featureInfo';

interface PageHeaderProps {
  title: ReactNode;
  description?: string;
  actions?: ReactNode;
  eyebrow?: string;
  /** Override the "i" explanation; by default it is looked up from the current route. */
  infoKey?: FeatureInfoKey;
}

/** The page's "i" button, found from the route unless a key is given. */
function HeaderInfo({ infoKey }: { infoKey?: FeatureInfoKey }) {
  const inRouter = useInRouterContext();
  return inRouter ? <RouteInfo infoKey={infoKey} /> : infoKey ? <FeatureInfo id={infoKey} className="mt-[0.9em] sm:mt-[1.1em]" /> : null;
}

function RouteInfo({ infoKey }: { infoKey?: FeatureInfoKey }) {
  const { pathname } = useLocation();
  const key = infoKey ?? ROUTE_INFO[pathname.replace(/\/+$/, '') || '/'];
  return key ? <FeatureInfo id={key} className="mt-[0.9em] sm:mt-[1.1em]" side="bottom" /> : null;
}

export function PageHeader({ title, description, actions, eyebrow, infoKey }: PageHeaderProps) {
  return (
    <div className="mb-7 reveal">
      <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <div className="min-w-0 flex-1 sm:basis-80">
          <p className="text-[11px] font-medium uppercase tracking-kerned text-accent-ink/85">
            {eyebrow ?? 'Portfolio'}
          </p>
          <div className="mt-1.5 flex items-start gap-2">
            <h1 className="font-display min-w-0 text-[clamp(28px,9vw,44px)] sm:text-[52px] leading-[1] tracking-[-0.012em] text-foreground text-balance break-words hyphens-auto">
              {title}
            </h1>
            <HeaderInfo infoKey={infoKey} />
          </div>
          {description && (
            <p className="mt-3 max-w-2xl text-[13px] leading-relaxed text-muted-foreground text-pretty">
              {description}
            </p>
          )}
        </div>
        {actions && (
          <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto sm:ml-auto sm:justify-end sm:self-end">
            {actions}
          </div>
        )}
      </div>
      <div className="mt-6 h-px bg-gradient-to-r from-transparent via-border to-transparent" />
    </div>
  );
}
