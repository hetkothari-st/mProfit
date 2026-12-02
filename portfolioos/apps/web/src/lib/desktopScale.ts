/**
 * Keeps the desktop layout identical at every window size.
 *
 * Windows 768px and wider always lay out as a 1280px-wide desktop page; when
 * the window is narrower than that the whole page is scaled down to fit
 * instead of reflowing (tailwind's lg/xl breakpoints are 768 for the same
 * reason). Phones (< 768px) keep their own mobile layout, and nothing is
 * scaled up past 1280px.
 *
 * Uses CSS `zoom` on <html> (Chromium, which covers Chrome, Edge and the
 * desktop app). The factor is published as --ds so viewport-height rules can
 * compensate (see globals.css).
 */
const DESIGN_WIDTH = 1280;
const PHONE_MAX = 767;

export function desktopScaleFor(width: number): number {
  if (width <= PHONE_MAX || width >= DESIGN_WIDTH) return 1;
  return width / DESIGN_WIDTH;
}

export function installDesktopScale(): void {
  if (typeof window === 'undefined') return;
  const root = document.documentElement;
  const apply = () => {
    const scale = desktopScaleFor(window.innerWidth);
    if (scale === 1) {
      root.style.removeProperty('zoom');
      root.style.removeProperty('--ds');
    } else {
      root.style.setProperty('zoom', String(scale));
      root.style.setProperty('--ds', String(scale));
    }
  };
  apply();
  window.addEventListener('resize', apply);
}
