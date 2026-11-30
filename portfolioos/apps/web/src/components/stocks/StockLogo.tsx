/**
 * A listed company's own mark beside its shares.
 *
 * Files are committed under `public/stocks` (see `scripts/fetch-stock-logos.py`
 * and `public/stocks/SOURCES.md`) rather than hot-linked, so no third party
 * learns which stocks someone holds. A symbol without a file, or a file that
 * fails to load, shows initials: the honest placeholder. A guessed logo would
 * be worse.
 *
 * The images are transparent and sit straight on the page. The few drawn in
 * near-black ink (STOCK_LOGO_DARK_INK) would vanish on the dark theme, so only
 * those are drawn as a white silhouette there.
 */
import { useState } from 'react';

import { STOCK_LOGOS, STOCK_LOGO_DARK_INK } from '@/lib/stockLogos';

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
  const key = stockLogoKey(symbol);
  const src = STOCK_LOGOS[key];
  const [failed, setFailed] = useState(false);

  // Wider than tall: most marks are wordmarks, which a square would shrink to nothing.
  const dims = { width: size * 1.8, height: size };

  if (src !== undefined && !failed) {
    const needsLight = STOCK_LOGO_DARK_INK.has(key);
    return (
      <span className="inline-flex shrink-0 items-center justify-center" style={dims}>
        <img
          src={src}
          alt={`${name} logo`}
          loading="lazy"
          decoding="async"
          // Near-black marks turn into a plain white silhouette on the dark theme, so they stay visible
          // without a background tile.
          className={`max-h-full max-w-full object-contain ${needsLight ? 'dark:brightness-0 dark:invert' : ''}`}
          style={{ maxHeight: size * 0.8 }}
          onError={() => setFailed(true)}
        />
      </span>
    );
  }

  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-lg bg-muted text-[11px] font-semibold tracking-wide text-foreground/80 ring-1 ring-border"
      style={dims}
    >
      {(symbol ?? name).slice(0, 2).toUpperCase()}
    </span>
  );
}
