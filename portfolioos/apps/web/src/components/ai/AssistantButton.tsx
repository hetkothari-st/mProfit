import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { AssistantIcon } from './AssistantIcon';
import { useQuery } from '@tanstack/react-query';
import { aiAssistantApi } from '@/api/aiAssistant.api';
import { useMediaQuery } from '@/hooks/useMediaQuery';

// The chat panel (and its message, memory and disclosure components) is only
// needed once someone opens the assistant, so it is kept out of the bundle
// every page downloads on first visit. It is fetched in the background once
// the page is idle, so opening the panel still feels instant.
const loadAssistant = () => import('./AIAssistant');
const AIAssistant = lazy(() => loadAssistant().then((m) => ({ default: m.AIAssistant })));

function preloadWhenIdle(): () => void {
  const preload = () => void loadAssistant().catch(() => undefined);
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(preload, { timeout: 5000 });
    return () => window.cancelIdleCallback(id);
  }
  const t = window.setTimeout(preload, 3000);
  return () => window.clearTimeout(t);
}

/**
 * Floating AI-assistant launcher.
 *
 * Bottom-right on desktop, above the mobile tab bar. To catch the
 * user's eye the button is paired with:
 *   - A soft accent ping ring that pulses every 3s (subtle, not
 *     spammy).
 *   - A first-time welcome bubble ("Meet your Portfolio Assistant…")
 *     shown once per session, dismissible.
 *   - Rotating teaser prompts sourced from the same
 *     /api/assistant/suggested endpoint the panel uses. Tapping the
 *     bubble opens the assistant and pre-sends that question, so the
 *     first interaction is a real answer, not a blank prompt.
 *
 * All hints suppress themselves once the user has opened the panel
 * even once (sessionStorage flag), so seasoned users don't get nagged
 * on every page load.
 */

// v2 — the v1 key persisted a dismissal on every teaser click, which
// wiped the bubble for the rest of the session even for engaged users.
// Renaming resets existing dismissals so they see the teaser again.
const DISMISS_KEY = 'everypaisa.ai-teaser-seen.v2';
const ROTATE_MS = 12_000;
const FIRST_VISIT_HOLD_MS = 6_000;

// Fallback questions if the API is slow / rate-limited / user has no
// data yet. Keeps the bubble useful for demo-mode accounts.
const FALLBACK_QUESTIONS = [
  { question: 'How am I doing overall?', intent: 'portfolio_health' },
  { question: "What's my portfolio XIRR?", intent: 'xirr_query' },
  { question: 'Am I overweight in IT?', intent: 'allocation_check' },
  { question: 'Should I sell any holding for LTCG?', intent: 'tax_drag' },
];

interface PendingPrompt {
  question: string;
}

export function AssistantButton() {
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.sessionStorage.getItem(DISMISS_KEY) === '1';
  });
  const [pending, setPending] = useState<PendingPrompt | null>(null);
  const [idx, setIdx] = useState(0);
  const [phase, setPhase] = useState<'welcome' | 'suggested'>('welcome');

  // The feature is off by default on the server, and every other assistant
  // endpoint 404s while it is. Nothing renders until the server says it is
  // on — a launcher whose every tap ends in an error is worse than none.
  const statusQuery = useQuery({
    queryKey: ['assistant', 'status'],
    queryFn: () => aiAssistantApi.status(),
    staleTime: 10 * 60 * 1000,
    retry: 0,
  });
  const enabled = statusQuery.data?.enabled === true;

  // Mount the panel on first open and keep it mounted afterwards, so a closed
  // chat keeps its state exactly as it did when the panel was always mounted.
  const [everOpened, setEverOpened] = useState(false);
  if (open && !everOpened) setEverOpened(true);

  useEffect(() => {
    if (!enabled) return;
    return preloadWhenIdle();
  }, [enabled]);

  const suggestedQuery = useQuery({
    queryKey: ['assistant', 'suggested-teaser'],
    queryFn: () => aiAssistantApi.suggested(),
    staleTime: 5 * 60 * 1000,
    enabled: enabled && !open && !dismissed,
    retry: 0,
  });

  const teaserQuestions = useMemo(() => {
    const fromApi = suggestedQuery.data ?? [];
    return fromApi.length > 0 ? fromApi : FALLBACK_QUESTIONS;
  }, [suggestedQuery.data]);

  // On a phone the bubble sits over the content, so it shows the welcome
  // once per session and then gets out of the way instead of rotating.
  const isPhone = useMediaQuery('(max-width: 767px)');

  // The launcher and its bubble float over page content (row actions, right-aligned values, toggles). Tuck
  // them away while the user scrolls down and bring them back on any scroll up, so nothing stays covered.
  // Phones tuck both; larger screens tuck only the bubble, which is the wider of the two.
  const [scrolledDown, setScrolledDown] = useState(false);
  useEffect(() => {
    const main = document.querySelector('main');
    if (!main) return;
    let last = main.scrollTop;
    const onScroll = () => {
      const y = main.scrollTop;
      if (Math.abs(y - last) < 8) return;
      setScrolledDown(y > last && y > 40);
      last = y;
    };
    main.addEventListener('scroll', onScroll, { passive: true });
    return () => main.removeEventListener('scroll', onScroll);
  }, []);
  const tucked = isPhone && scrolledDown;
  const bubbleTucked = scrolledDown;

  // Move welcome → suggested rotation after a short hold (phones: hide).
  useEffect(() => {
    if (dismissed || open) return;
    const t = setTimeout(() => {
      if (!isPhone) {
        setPhase('suggested');
        return;
      }
      setDismissed(true);
      window.sessionStorage.setItem(DISMISS_KEY, '1');
    }, FIRST_VISIT_HOLD_MS);
    return () => clearTimeout(t);
  }, [dismissed, open, isPhone]);

  // Rotate teaser question every ROTATE_MS while visible.
  useEffect(() => {
    if (open || dismissed || phase !== 'suggested') return;
    const t = setInterval(() => setIdx((i) => i + 1), ROTATE_MS);
    return () => clearInterval(t);
  }, [open, dismissed, phase]);

  const dismiss = () => {
    setDismissed(true);
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem(DISMISS_KEY, '1');
    }
  };

  const currentQuestion =
    teaserQuestions[idx % teaserQuestions.length] ?? teaserQuestions[0]!;

  const openWithPrompt = (q: string) => {
    setPending({ question: q });
    setOpen(true);
    // NOTE: intentionally do not dismiss. Only the explicit × on the
    // bubble persists dismissal. Otherwise the teaser vanishes for
    // the whole session after a single click, and never comes back
    // when the user closes the panel.
  };

  if (!enabled) return null;

  return (
    <>
      {!open && !dismissed && !bubbleTucked && (
        <div className="fixed z-30 bottom-[calc(7.25rem+env(safe-area-inset-bottom))] md:bottom-[5rem] right-4 sm:right-6 flex flex-col items-end gap-2 pointer-events-none">
          <TeaserBubble
            phase={phase}
            question={currentQuestion.question}
            onOpen={() => openWithPrompt(currentQuestion.question)}
            onDismiss={dismiss}
          />
        </div>
      )}

      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          // Phones: 44px, just above the 3.5rem tab bar. At 48px floating 2.5rem
          // higher it covered tiles and buttons at the right edge on load.
          className={`fixed bottom-[calc(4.25rem+env(safe-area-inset-bottom))] md:bottom-6 right-3 sm:right-6 z-30 h-11 w-11 md:h-14 md:w-14 rounded-full bg-accent text-accent-foreground shadow-lg hover:shadow-xl transition-[box-shadow,transform,opacity] duration-200 flex items-center justify-center group ${tucked ? 'pointer-events-none translate-x-20 opacity-0' : ''}`}
          aria-label="Open AI Assistant"
          title="Ask the AI Assistant"
        >
          {/* Pulsing attention ring — only when user hasn't dismissed. */}
          {!dismissed && (
            <span
              aria-hidden
              className="absolute inset-0 rounded-full bg-accent/40 animate-ping pointer-events-none"
            />
          )}
          <AssistantIcon
            className="relative h-7 w-7 md:h-9 md:w-9 group-hover:scale-110 transition-transform"
            strokeWidth={1.7}
          />
        </button>
      )}

      {everOpened && (
        <Suspense fallback={null}>
          <AIAssistant
            open={open}
            onClose={() => {
              setOpen(false);
              setPending(null);
            }}
            pendingPrompt={pending?.question ?? null}
          />
        </Suspense>
      )}
    </>
  );
}

function TeaserBubble({
  phase,
  question,
  onOpen,
  onDismiss,
}: {
  phase: 'welcome' | 'suggested';
  question: string;
  onOpen: () => void;
  onDismiss: () => void;
}) {
  return (
    <div className="pointer-events-auto max-w-[260px] animate-in fade-in slide-in-from-bottom-2 duration-300">
      <div className="relative rounded-2xl rounded-br-md border border-border bg-card shadow-lg px-3.5 py-2.5 text-[13px] leading-snug">
        <button
          type="button"
          onClick={onDismiss}
          className="absolute -top-1.5 -right-1.5 h-5 w-5 rounded-full bg-background border border-border flex items-center justify-center text-muted-foreground hover:text-foreground shadow before:absolute before:-inset-2.5 before:content-['']"
          aria-label="Dismiss"
        >
          <X className="h-3 w-3" strokeWidth={2} />
        </button>

        {phase === 'welcome' ? (
          <button
            type="button"
            onClick={onOpen}
            className="text-left block"
          >
            <div className="flex items-center gap-1.5 mb-0.5">
              <AssistantIcon className="h-3 w-3 text-accent" strokeWidth={2} />

              <span className="text-[11px] uppercase tracking-kerned text-accent-ink">
                New
              </span>
            </div>
            <div className="font-medium">Meet your Portfolio Assistant.</div>
            <div className="text-[11.5px] text-muted-foreground mt-0.5">
              Tap to ask anything about your portfolio.
            </div>
          </button>
        ) : (
          <button type="button" onClick={onOpen} className="text-left block group">
            <div className="text-[11px] uppercase tracking-kerned text-muted-foreground mb-0.5">
              Try asking
            </div>
            <div className="font-medium group-hover:text-accent-ink transition-colors">
              "{question}"
            </div>
          </button>
        )}
      </div>
    </div>
  );
}
