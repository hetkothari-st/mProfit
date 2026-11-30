/**
 * A listed company's own mark beside its shares.
 *
 * Files are committed under `public/stocks` (see `scripts/fetch-stock-logos.py`)
 * rather than hot-linked, so no third party learns which stocks someone holds.
 * A symbol without a file, or a file that fails to load, shows initials: the
 * honest placeholder. A guessed logo would be worse.
 */
import { useState } from 'react';

import { STOCK_LOGOS } from '@/lib/stockLogos';

/** NSE symbol as the logo map keys it: upper case, no exchange suffix. */
export function stockLogoKey(symbol: string | null | undefined): string {
  return (symbol ?? '').trim().toUpperCase().replace(/\.(NS|BO)$/, '').replace(/-EQ$/, '');
}

export function StockLogo({
  symbol,
  name,
  size = 40,
}: {
  symbol: string | null | undefined;
  name: string;
  size?: number;
}) {
  const src = STOCK_LOGOS[stockLogoKey(symbol)];
  const [failed, setFailed] = useState(false);
  const box = 'inline-flex shrink-0 items-center justify-center overflow-hidden rounded-lg';

  if (src !== undefined && !failed) {
    return (
      // White ground: most marks were drawn for paper and several are dark ink.
      // Wider than tall: most marks are wordmarks, which a square tile shrinks to nothing.
      <span className={`${box} bg-white ring-1 ring-border`} style={{ width: size * 1.8, height: size, padding: size * 0.12 }}>
        <img
          src={src}
          alt={`${name} logo`}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-contain"
          onError={() => setFailed(true)}
        />
      </span>
    );
  }

  return (
    <span
      aria-hidden
      className={`${box} bg-muted text-[11px] font-semibold tracking-wide text-foreground/80 ring-1 ring-border`}
      style={{ width: size * 1.8, height: size }}
    >
      {(symbol ?? name).slice(0, 2).toUpperCase()}
    </span>
  );
}
