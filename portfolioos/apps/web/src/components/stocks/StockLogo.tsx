/**
 * A listed company's own mark beside its shares.
 *
 * Files are committed under `public/stocks` (see `scripts/fetch-stock-logos.py`
 * and `public/stocks/SOURCES.md`) rather than hot-linked, so no third party
 * learns which stocks someone holds. A symbol without a file, or a file that
 * fails to load, shows initials: the honest placeholder. A guessed logo would
 * be worse.
 *
 * The images are transparent and sit straight on a light page. Brand marks are
 * drawn for light backgrounds, so on the dark theme each one sits on a small,
 * snug light chip and keeps its true colours; recolouring them (white
 * silhouettes, brightening) made the set look inconsistent.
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

  // A fixed-width slot keeps the symbol column aligned whatever the logo's shape.
  const slot = { width: size * 2.4, height: size };

  if (src !== undefined && !failed) {
    return (
      <span className="inline-flex shrink-0 items-center justify-center" style={slot}>
        <span className="inline-flex items-center justify-center rounded-lg dark:bg-white dark:px-2 dark:py-1">
          <img
            src={src}
            alt={`${name} logo`}
            loading="lazy"
            decoding="async"
            className="object-contain"
            style={{ maxHeight: size * 0.7, maxWidth: size * 2.1 }}
            onError={() => setFailed(true)}
          />
        </span>
      </span>
    );
  }

  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-lg bg-muted text-[11px] font-semibold tracking-wide text-foreground/80 ring-1 ring-border"
      style={slot}
    >
      {(symbol ?? name).slice(0, 2).toUpperCase()}
    </span>
  );
}
