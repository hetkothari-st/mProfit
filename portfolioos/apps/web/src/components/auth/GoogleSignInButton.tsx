import { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { useNavigate } from 'react-router-dom';
import { useNextPath } from '@/hooks/useNextPath';
import { useMutation } from '@tanstack/react-query';
import { authApi, isMfaChallenge } from '@/api/auth.api';
import { useAuthStore } from '@/stores/auth.store';
import { apiErrorMessage } from '@/api/client';
import { isOnboardingUnfinished } from '@/lib/onboardingProgress';
import { RestoreAccountNotice, pendingDeletionDate } from './RestoreAccountNotice';

/**
 * Google Identity Services (GSI) button.
 *
 * Renders the official "Sign in with Google" button via Google's loader
 * script (no npm dependency — we already pull GSI for Gmail OAuth in
 * other parts of the app). On credential response the idToken is POSTed
 * to /api/auth/google which verifies it server-side and issues our own
 * access/refresh tokens.
 *
 * Configure with VITE_GOOGLE_CLIENT_ID in the web app's environment.
 */

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (config: {
            client_id: string;
            callback: (response: { credential: string }) => void;
            ux_mode?: 'popup' | 'redirect';
            auto_select?: boolean;
            use_fedcm_for_prompt?: boolean;
          }) => void;
          renderButton: (
            parent: HTMLElement,
            options: {
              theme?: 'outline' | 'filled_blue' | 'filled_black';
              size?: 'large' | 'medium' | 'small';
              type?: 'standard' | 'icon';
              shape?: 'rectangular' | 'pill' | 'circle' | 'square';
              text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
              logo_alignment?: 'left' | 'center';
              width?: number | string;
            },
          ) => void;
        };
      };
    };
  }
}

const GSI_SRC = 'https://accounts.google.com/gsi/client';

function loadGsiScript(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GSI_SRC}"]`,
    );
    if (existing) {
      existing.addEventListener('load', () => resolve());
      existing.addEventListener('error', () => reject(new Error('GSI load failed')));
      return;
    }
    const s = document.createElement('script');
    s.src = GSI_SRC;
    s.async = true;
    s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('GSI load failed'));
    document.head.appendChild(s);
  });
}

export interface GoogleSignInButtonProps {
  /** "signin" / "signup" / "continue" — controls button label only. */
  text?: 'signin_with' | 'signup_with' | 'continue_with';
  /** The page's "Remember me" choice. Remembered unless told otherwise. */
  remember?: boolean;
  /**
   * The account has two-factor on: the page shows the code step. Pages that
   * don't pass this (signup) send the person to /login to finish.
   */
  onMfaRequired?: (mfaToken: string) => void;
}

export function GoogleSignInButton({
  text = 'continue_with',
  remember = true,
  onMfaRequired,
}: GoogleSignInButtonProps) {
  const navigate = useNavigate();
  const nextPath = useNextPath();
  const setSession = useAuthStore((s) => s.setSession);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // The button is Google's own iframe, so it can only be shaped through the options
  // it accepts. Match it to the page: pill like the Sign in button, a dark button on
  // the dark theme, and exactly as wide as the form (Google allows 200 to 400px).
  const [isDark, setIsDark] = useState(() => document.documentElement.classList.contains('dark'));
  const [boxWidth, setBoxWidth] = useState(0);
  useEffect(() => {
    const mo = new MutationObserver(() => setIsDark(document.documentElement.classList.contains('dark')));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => mo.disconnect();
  }, []);
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => setBoxWidth(Math.round(el.getBoundingClientRect().width));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined;

  const [pendingRestore, setPendingRestore] = useState<{ idToken: string; scheduledFor: string } | null>(null);

  const googleMutation = useMutation({
    mutationFn: ({ idToken, restore }: { idToken: string; restore?: boolean }) =>
      authApi.loginWithGoogle(idToken, restore),
    onSuccess: (data, { restore }) => {
      setPendingRestore(null);
      if (isMfaChallenge(data)) {
        if (onMfaRequired) onMfaRequired(data.mfaToken);
        else navigate('/login', { state: { mfaToken: data.mfaToken, remember } });
        return;
      }
      if (restore) toast.success('Your account has been restored.');
      setSession(data.user, data.tokens, { remember });
      toast.success(
        data.isNew
          ? `Welcome to EveryPaisa, ${data.user.name.split(' ')[0]}!`
          : `Welcome back, ${data.user.name.split(' ')[0]}!`,
      );
      // A brand-new account goes through setup, whatever this browser saw before.
      // New accounts, and accounts that left setup unfinished, go to onboarding.
      // As on the password paths: an explicit destination means they were
      // part-way through something else.
      navigate(
        nextPath ??
          (data.isNew || isOnboardingUnfinished(data.user.id) ? '/onboarding' : '/dashboard'),
        {
        replace: true,
      });
    },
    onError: (err, { idToken }) => {
      const scheduledFor = pendingDeletionDate(err);
      if (scheduledFor !== null) {
        setPendingRestore({ idToken, scheduledFor });
        return;
      }
      toast.error(apiErrorMessage(err, 'Google sign-in failed'));
    },
  });

  useEffect(() => {
    if (!clientId) {
      setLoadError('VITE_GOOGLE_CLIENT_ID is not set');
      return;
    }
    let cancelled = false;
    loadGsiScript()
      .then(() => {
        if (cancelled || !containerRef.current) return;
        const gsi = window.google?.accounts?.id;
        if (!gsi) {
          setLoadError('Google Identity Services unavailable');
          return;
        }
        gsi.initialize({
          client_id: clientId,
          callback: (response) => {
            if (response?.credential) googleMutation.mutate({ idToken: response.credential });
          },
          ux_mode: 'popup',
          auto_select: false,
        });
        // Re-rendering replaces the iframe, so clear the old one first.
        containerRef.current.innerHTML = '';
        gsi.renderButton(containerRef.current, {
          theme: isDark ? 'filled_black' : 'outline',
          size: 'large',
          shape: 'pill',
          text,
          logo_alignment: 'center',
          width: Math.min(400, Math.max(200, boxWidth || containerRef.current.clientWidth || 320)),
        });
      })
      .catch((err) => setLoadError(String(err?.message ?? err)));
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId, text, isDark, boxWidth]);

  if (!clientId) {
    return (
      <div className="text-xs text-muted-foreground text-center py-2 border rounded-md">
        Google sign-in unavailable (admin: set <span className="font-mono">VITE_GOOGLE_CLIENT_ID</span>).
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {pendingRestore && (
        <RestoreAccountNotice
          scheduledFor={pendingRestore.scheduledFor}
          pending={googleMutation.isPending}
          onRestore={() => googleMutation.mutate({ idToken: pendingRestore.idToken, restore: true })}
          onCancel={() => setPendingRestore(null)}
        />
      )}
      <div ref={containerRef} className="mx-auto flex min-h-[44px] w-full max-w-[400px] items-center justify-center overflow-hidden rounded-full" />
      {loadError && (
        <p className="text-xs text-negative text-center">{loadError}</p>
      )}
      {googleMutation.isPending && (
        <p className="text-xs text-muted-foreground text-center">Signing in…</p>
      )}
    </div>
  );
}
