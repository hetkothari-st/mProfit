import { useCallback, useEffect, useRef, useState } from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { Info } from 'lucide-react';
import { cn } from '@/lib/cn';

export interface InfoTipProps {
  /** What the tip explains — used for the accessible label, e.g. "Sharpe ratio". */
  title: string;
  /** Short plain-language explanation. A string, or a few short paragraphs. */
  children: React.ReactNode;
  className?: string;
  /** Which side of the button the panel opens on. Radix flips it if there's no room. */
  side?: 'top' | 'right' | 'bottom' | 'left';
}

/** True where a mouse hovers (desktop). Phones and tablets have no hover, so they tap. */
function canHover(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;
}

/**
 * A small "i" button that explains a section or feature.
 *
 * - Mouse: hovering opens it after a short pause and leaving closes it.
 * - Anywhere: a click, tap, Enter or Space pins it open until Escape, a second
 *   click or an outside tap. A phone has no hover, so tapping is how it opens there.
 * It stays a popover (not a hover-only tooltip) so it is reachable on touch and by keyboard.
 */
export function InfoTip({ title, children, className, side = 'top' }: InfoTipProps) {
  const [open, setOpen] = useState(false);
  const pinned = useRef(false);
  const timer = useRef<number | undefined>(undefined);

  const clear = () => {
    if (timer.current !== undefined) window.clearTimeout(timer.current);
    timer.current = undefined;
  };
  useEffect(() => clear, []);

  const hoverOpen = useCallback((e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse' || !canHover()) return;
    clear();
    timer.current = window.setTimeout(() => setOpen(true), 140);
  }, []);
  const hoverClose = useCallback((e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse' || !canHover() || pinned.current) return;
    clear();
    timer.current = window.setTimeout(() => setOpen(false), 180);
  }, []);

  const toggle = (e: React.MouseEvent) => {
    // The "i" often sits inside a link or clickable card: don't let the click go through to it.
    e.preventDefault();
    e.stopPropagation();
    clear();
    if (pinned.current) {
      pinned.current = false;
      setOpen(false);
    } else {
      pinned.current = true;
      setOpen(true);
    }
  };

  return (
    <PopoverPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) pinned.current = false;
        setOpen(next);
      }}
    >
      <PopoverPrimitive.Anchor asChild>
        <button
          type="button"
          aria-label={`About ${title}`}
          aria-expanded={open}
          onClick={toggle}
          onPointerEnter={hoverOpen}
          onPointerLeave={hoverClose}
          className={cn(
            'tap-expand inline-grid h-5 w-5 shrink-0 place-items-center rounded-full align-middle',
            'text-muted-foreground/70 transition-colors hover:text-foreground',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60',
            open && 'text-foreground',
            className,
          )}
        >
          <Info className="h-3.5 w-3.5" strokeWidth={1.9} />
        </button>
      </PopoverPrimitive.Anchor>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          side={side}
          align="start"
          sideOffset={6}
          collisionPadding={12}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onClick={(e) => e.stopPropagation()}
          onPointerEnter={hoverOpen}
          onPointerLeave={hoverClose}
          className={cn(
            'z-50 w-72 max-w-[calc(100vw-24px)] rounded-lg border border-border bg-popover p-3',
            'text-[12.5px] leading-relaxed text-popover-foreground shadow-elev-lg',
            'focus:outline-none',
          )}
        >
          <p className="mb-1 text-[11px] font-medium uppercase tracking-kerned text-muted-foreground">
            {title}
          </p>
          <div className="space-y-1.5">{children}</div>
          <PopoverPrimitive.Arrow className="fill-border" />
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
