import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import {
  LEGACY_CATEGORY_LABELS, LEGACY_DEFAULT_INACTIVITY_DAYS, LEGACY_MIN_INACTIVITY_DAYS,
  type LegacyNomineeDTO, type LegacyStatusValue, type LegacyTriggerValue,
} from '@everypaisa/shared';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { DateInput } from '@/components/ui/date-input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/cn';
import { apiErrorMessage } from '@/api/client';
import { LEGACY_KEYS, legacyApi, type NomineeInput } from '@/api/legacy/legacy.api';
import { useEntitlement } from '@/hooks/useEntitlement';
import { useAuthStore } from '@/stores/auth.store';
import { useActingAsStore } from '@/stores/actingAs.store';
import { StepUpDialog } from './StepUpDialog';
import { NomineeDialog } from './NomineeDialog';

const STATUS_TEXT: Record<LegacyStatusValue, string> = {
  DRAFT: 'Off',
  ARMED: 'On',
  WARNING_1: 'Reminder sent',
  WARNING_2: 'Second reminder sent',
  FINAL_WARNING: 'Final reminder sent',
  GRACE: 'Nominees notified',
  RELEASED: 'Shared with nominees',
  PAUSED: 'Paused',
};
const COUNTING: ReadonlySet<LegacyStatusValue> = new Set(['ARMED', 'WARNING_1', 'WARNING_2', 'FINAL_WARNING', 'GRACE']);
const EDITABLE: ReadonlySet<LegacyStatusValue> = new Set(['DRAFT', 'ARMED', 'PAUSED']);

/**
 * Succession is the signed-in person's own setting — their nominees, their
 * letter, their trigger — so it never runs for a relative being managed. The
 * server refuses /api/legacy while acting (managedProfile.service
 * ACCOUNT_ROUTE_PREFIXES); without this guard the page fired its requests
 * anyway and showed the raw refusal. Mirrors Will Maker's WillGate: the
 * content never mounts, so it never asks.
 */
export function LegacyPage() {
  const acting = useActingAsStore((s) => s.profile);
  if (acting) {
    return (
      <div className="space-y-6">
        <PageHeader title="Succession" />
        <Card>
          <CardContent className="p-5 text-sm text-foreground">
            Succession works on your own account only. Switch back to your own account to set
            up or change your succession plan.
          </CardContent>
        </Card>
      </div>
    );
  }
  return <LegacyPageContent />;
}

function LegacyPageContent() {
  const qc = useQueryClient();
  const ent = useEntitlement('LEGACY_TRANSFER');
  const q = useQuery({ queryKey: LEGACY_KEYS.overview, queryFn: legacyApi.overview });
  const [pending, setPending] = useState<null | (() => Promise<void>)>(null);
  const [nomDlg, setNomDlg] = useState<{ open: boolean; initial: LegacyNomineeDTO | null }>({ open: false, initial: null });
  const [trigger, setTrigger] = useState<LegacyTriggerValue>('INACTIVITY');
  const [days, setDays] = useState(LEGACY_DEFAULT_INACTIVITY_DAYS);
  const [date, setDate] = useState('');
  const [letter, setLetter] = useState('');
  const [testMode, setTestMode] = useState(false);
  const isAdmin = useAuthStore((s) => s.user?.role === 'ADMIN');
  const [pauseUntil, setPauseUntil] = useState('');

  // Seed once per load so a background refetch never wipes unsaved edits.
  const seeded = useRef(false);
  useEffect(() => {
    const o = q.data;
    if (!o || seeded.current) return;
    seeded.current = true;
    setTrigger(o.triggerMode);
    setDays(o.inactivityDays);
    setTestMode(o.testMode);
    setDate(o.scheduledFor ?? '');
    setLetter(o.letter ?? '');
  }, [q.data]);

  /** Run fn with a step-up grant, asking for one first if needed. */
  function guarded(fn: () => Promise<void>, success = 'Saved') {
    const run = async () => {
      try {
        await fn();
        await qc.invalidateQueries({ queryKey: LEGACY_KEYS.overview });
        toast.success(success);
      } catch (e) {
        toast.error(apiErrorMessage(e));
      }
    };
    if (legacyApi.hasGrant()) void run();
    else setPending(() => run);
  }

  if (q.isLoading) return <div className="p-6 text-sm text-muted-foreground">Loading…</div>;
  if (q.error || !q.data) return <div className="p-6 text-sm">{apiErrorMessage(q.error, 'Could not load Succession.')}</div>;
  const o = q.data;
  const canEdit = ent.allowed && EDITABLE.has(o.status);
  const settingsValid = testMode
    ? trigger === 'INACTIVITY'
    : trigger === 'SCHEDULED' ? date !== '' : days >= LEGACY_MIN_INACTIVITY_DAYS && (trigger === 'INACTIVITY' || date !== '');

  return (
    <div className="mx-auto max-w-3xl space-y-4 px-4 py-6">
      <PageHeader eyebrow="Planning" title="Succession" description="Make sure your loved ones are never left in the dark about your finances." />

      {!ent.allowed && (
        <Card><CardContent className="p-4 text-sm">
          Succession is part of the {ent.requiredTier} plan.
          {o.status !== 'DRAFT' && ' Your existing plan keeps working; you can still pause, revoke or remove nominees.'}{' '}
          <Link className="underline" to="/pricing">See plans</Link>
        </CardContent></Card>
      )}

      <Card className="rounded-2xl"><CardContent className="space-y-3 p-5">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-display text-2xl">Status</span>
          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-medium',
              COUNTING.has(o.status) || o.status === 'RELEASED'
                ? 'bg-positive/15 text-positive'
                : o.status === 'PAUSED' ? 'bg-warning/15 text-warning' : 'bg-muted text-muted-foreground',
            )}
          >
            <i className="inline-block h-1.5 w-1.5 rounded-full bg-current" aria-hidden />
            {STATUS_TEXT[o.status]}
          </span>
          {o.testMode && <Badge variant="destructive">Test mode · 1 minute</Badge>}
        </div>
        {o.nextEvent && <p className="rounded-xl bg-muted/40 px-3.5 py-2.5 text-[13.5px] leading-snug">{o.nextEvent}</p>}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {o.status === 'DRAFT' && (
            <Button disabled={!ent.allowed || o.nominees.length === 0} onClick={() => guarded(legacyApi.activate, 'Succession is on')}>Turn on</Button>
          )}
          {COUNTING.has(o.status) && (
            <div className="flex w-full items-center gap-2 sm:w-auto">
              <DateInput className="min-w-0 flex-1 sm:w-44 sm:flex-none" value={pauseUntil} onChange={(e) => setPauseUntil(e.target.value)} aria-label="Pause until" />
              <Button variant="outline" disabled={!pauseUntil} onClick={() => guarded(() => legacyApi.pause(pauseUntil), 'Paused')}>Pause</Button>
            </div>
          )}
          {o.status === 'PAUSED' && <Button variant="outline" onClick={() => guarded(legacyApi.resume, 'Resumed')}>Resume</Button>}
          {o.status === 'RELEASED' && (
            <Button variant="destructive" onClick={() => guarded(() => legacyApi.revoke(), 'Access withdrawn')}>Revoke all access</Button>
          )}
          {o.status !== 'DRAFT' && <Button variant="ghost" onClick={() => guarded(legacyApi.deactivate, 'Succession is off')}>Turn off</Button>}
        </div>
        {o.status === 'DRAFT' && o.nominees.length === 0 && <p className="text-xs text-muted-foreground">Add a nominee to turn it on.</p>}
      </CardContent></Card>

      <Card className="rounded-2xl"><CardContent className="space-y-3.5 p-5">
        <h2 className="font-display text-2xl">When to share</h2>
        <div className="space-y-1">
          <Label htmlFor="lg-trigger">Trigger</Label>
          <Select id="lg-trigger" value={trigger} disabled={!canEdit} onChange={(e) => setTrigger(e.target.value as LegacyTriggerValue)}>
            <option value="INACTIVITY">If I’m inactive</option>
            <option value="SCHEDULED">On a date</option>
            <option value="BOTH">Whichever comes first</option>
          </Select>
        </div>
        {isAdmin && (
          <label className="flex items-start gap-2.5 rounded-xl border border-dashed p-3 text-sm">
            <input type="checkbox" className="mt-1" checked={testMode} disabled={!canEdit}
              onChange={(e) => { setTestMode(e.target.checked); if (e.target.checked) setTrigger('INACTIVITY'); }} />
            <span>
              <span className="font-medium">Test mode: 1 minute (admins only)</span>
              <span className="block text-xs text-muted-foreground">
                After 1 minute of inactivity, each reminder stage lasts 1 minute, so nominees get access in about 5 minutes.
                Browsing the app only counts as activity once an hour, so use the “I’m OK” email link to test a reset. Use test nominee emails.
              </span>
            </span>
          </label>
        )}
        {trigger !== 'SCHEDULED' && !testMode && (
          <div className="space-y-1">
            <Label htmlFor="lg-days">Inactive for (days, at least {LEGACY_MIN_INACTIVITY_DAYS})</Label>
            <Input id="lg-days" type="number" min={LEGACY_MIN_INACTIVITY_DAYS} value={days} disabled={!canEdit}
              onChange={(e) => setDays(Number.parseInt(e.target.value, 10) || 0)} />
            <p className="rounded-lg bg-muted/40 px-3 py-2 text-[12.5px] leading-snug text-muted-foreground">Then 3 email reminders a week apart, and a 7-day notice to nominees, before anything is shared.</p>
          </div>
        )}
        {trigger !== 'INACTIVITY' && (
          <div className="space-y-1">
            <Label htmlFor="lg-date">Release date</Label>
            <DateInput id="lg-date" value={date} disabled={!canEdit} onChange={(e) => setDate(e.target.value)} />
          </div>
        )}
        <div className="space-y-1">
          <Label htmlFor="lg-letter">Personal letter (optional)</Label>
          <Textarea id="lg-letter" rows={4} value={letter} disabled={!canEdit} placeholder="e.g. FD papers are in the SBI locker #42"
            onChange={(e) => setLetter(e.target.value)} />
        </div>
        <Button disabled={!canEdit || !settingsValid} onClick={() => guarded(() => legacyApi.saveSettings({
          triggerMode: trigger, inactivityDays: days, scheduledFor: trigger === 'INACTIVITY' ? null : date || null, letter: letter.trim() || null, testMode,
        }))}>Save</Button>
        {!EDITABLE.has(o.status) && <p className="text-xs text-muted-foreground">Settings are locked while reminders are going out or after release. Pause or revoke first.</p>}
      </CardContent></Card>

      <Card className="rounded-2xl"><CardContent className="space-y-3 p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-2xl">Nominees</h2>
          <Button size="sm" disabled={!ent.allowed} onClick={() => setNomDlg({ open: true, initial: null })}>Add nominee</Button>
        </div>
        {o.nominees.length === 0 && <p className="text-sm text-muted-foreground">No nominees yet.</p>}
        {o.nominees.map((n) => (
          <div key={n.id} className="flex flex-col gap-3 rounded-2xl border border-border/70 p-4">
            <div className="flex min-w-0 gap-3">
              <span
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted text-[15px] font-semibold"
                aria-hidden
              >
                {n.name.trim().charAt(0).toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="break-words text-[15px] font-semibold leading-snug">{n.name}</span>
                  <span className="rounded-full bg-muted px-2.5 py-0.5 text-[12px] text-muted-foreground">{n.relationship}</span>
                  {n.isVerifier && <Badge variant="secondary">Verifier</Badge>}
                </div>
                <div className="mt-1 break-all text-[12.5px] text-muted-foreground">{n.email}</div>
                {(n.acknowledgedAt || o.status !== 'DRAFT') && (
                  <p
                    className={cn(
                      'mt-1.5 inline-flex rounded-full px-2.5 py-0.5 text-[12px]',
                      n.acknowledgedAt ? 'bg-positive/15 text-positive' : 'bg-warning/15 text-warning',
                    )}
                  >
                    {n.acknowledgedAt ? 'Confirmed' : '⚠ Email not confirmed yet'}
                  </p>
                )}
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {n.categories.map((c) => (
                <span key={c} className="rounded-full bg-muted/70 px-2.5 py-1 text-[12px] text-foreground/80">
                  {LEGACY_CATEGORY_LABELS[c]}
                </span>
              ))}
              <span className="rounded-full border px-2.5 py-1 text-[12px] text-muted-foreground">
                {n.showAmounts ? 'With amounts' : 'No amounts'}
              </span>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2 border-t border-border/60 pt-3">
              <Button size="sm" variant="outline" disabled={!ent.allowed} onClick={() => setNomDlg({ open: true, initial: n })}>Edit</Button>
              {o.status === 'RELEASED' && (
                <Button size="sm" variant="outline" onClick={() => guarded(() => legacyApi.revoke(n.id), 'Access withdrawn')}>Revoke</Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => guarded(() => legacyApi.removeNominee(n.id), 'Nominee removed')}>Remove</Button>
            </div>
          </div>
        ))}
      </CardContent></Card>

      <p className="px-1 text-[12.5px] leading-relaxed text-muted-foreground">
        Succession shares information only. It is not a will and does not transfer any asset. Nominees never get edit access.
      </p>

      <NomineeDialog
        open={nomDlg.open}
        initial={nomDlg.initial}
        onClose={() => setNomDlg({ open: false, initial: null })}
        onSave={(v: NomineeInput) => {
          const editing = nomDlg.initial;
          setNomDlg({ open: false, initial: null });
          guarded(async () => { if (editing) await legacyApi.updateNominee(editing.id, v); else await legacyApi.addNominee(v); });
        }}
      />
      <StepUpDialog
        open={pending !== null}
        onCancel={() => setPending(null)}
        onDone={() => { const fn = pending; setPending(null); void fn?.(); }}
      />
    </div>
  );
}
