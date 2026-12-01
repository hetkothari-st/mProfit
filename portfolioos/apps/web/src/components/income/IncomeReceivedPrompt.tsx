import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Loader2 } from 'lucide-react';
import { formatINR } from '@everypaisa/shared';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { DateInput } from '@/components/ui/date-input';
import { incomeApi, type IncomeReceiptDTO } from '@/api/income.api';
import { bankAccountsApi } from '@/api/bankAccounts.api';
import { apiErrorMessage } from '@/api/client';

export const PENDING_RECEIPTS_KEY = ['income', 'receipts', 'pending'] as const;

const SNOOZE_PREFIX = 'income-prompt-snooze:';
const todayIso = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

// "Not yet" hides a prompt for the rest of the day. Browser storage can be
// unavailable (private windows), in which case the prompt simply comes back.
function snoozedToday(id: string): boolean {
  try {
    return localStorage.getItem(SNOOZE_PREFIX + id) === todayIso();
  } catch {
    return false;
  }
}
function snooze(id: string): boolean {
  try {
    localStorage.setItem(SNOOZE_PREFIX + id, todayIso());
    return true;
  } catch {
    return false; // storage unavailable: the prompt returns on the next visit
  }
}
function unsnooze(id: string): boolean {
  try {
    localStorage.removeItem(SNOOZE_PREFIX + id);
    return true;
  } catch {
    return false;
  }
}

const monthLabel = (m: string) =>
  new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/**
 * "Did your salary arrive?" — shown once the pay day has passed, one prompt at
 * a time. A tap on the push notification lands on /income?receipt=<id>, which
 * clears that prompt's snooze so it opens straight away.
 */
export function IncomeReceivedPrompt() {
  const qc = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const [, bump] = useState(0);

  const { data: pending } = useQuery({
    queryKey: PENDING_RECEIPTS_KEY,
    queryFn: () => incomeApi.pendingReceipts(),
    staleTime: 5 * 60_000,
    refetchInterval: 30 * 60_000,
    refetchOnWindowFocus: true,
    retry: false,
  });

  const wanted = useMemo(() => new URLSearchParams(location.search).get('receipt'), [location.search]);
  useEffect(() => {
    if (!wanted) return;
    unsnooze(wanted);
    bump((n) => n + 1);
    void qc.invalidateQueries({ queryKey: PENDING_RECEIPTS_KEY });
    // Drop the parameter so a refresh does not re-open an answered prompt.
    const next = new URLSearchParams(location.search);
    next.delete('receipt');
    navigate({ pathname: location.pathname, search: next.toString() }, { replace: true });
  }, [wanted]); // eslint-disable-line react-hooks/exhaustive-deps

  const current = (pending ?? []).find((r) => !snoozedToday(r.id)) ?? null;
  if (!current) return null;
  return <PromptDialog key={current.id} receipt={current} onClosed={() => bump((n) => n + 1)} />;
}

function PromptDialog({ receipt, onClosed }: { receipt: IncomeReceiptDTO; onClosed: () => void }) {
  const qc = useQueryClient();
  const isRent = receipt.type === 'RENTAL';
  const [amount, setAmount] = useState(receipt.expectedAmount.replace(/\.?0+$/, '') || '0');
  const today = todayIso();
  const [receivedOn, setReceivedOn] = useState(receipt.dueDate <= today ? receipt.dueDate : today);
  const [bankAccountId, setBankAccountId] = useState(receipt.bankAccountId ?? '');

  const { data: banks } = useQuery({ queryKey: ['bank-accounts'], queryFn: () => bankAccountsApi.list(), staleTime: 60_000 });
  const activeBanks = (banks ?? []).filter((b) => b.status !== 'CLOSED');

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: PENDING_RECEIPTS_KEY });
    void qc.invalidateQueries({ queryKey: ['income'] });
    void qc.invalidateQueries({ queryKey: ['bank-accounts'] });
    void qc.invalidateQueries({ queryKey: ['alerts'] });
    void qc.invalidateQueries({ queryKey: ['alerts-unread'] });
    onClosed();
  };

  const yes = useMutation({
    mutationFn: () => incomeApi.confirmReceipt(receipt.id, { amount, receivedOn, bankAccountId: bankAccountId || null }),
    onSuccess: () => {
      toast.success(isRent ? 'Rent recorded' : 'Salary recorded');
      refresh();
    },
    onError: (e) => toast.error(apiErrorMessage(e)),
  });
  const skip = useMutation({
    mutationFn: () => incomeApi.skipReceipt(receipt.id),
    onSuccess: refresh,
    onError: (e) => toast.error(apiErrorMessage(e)),
  });
  const busy = yes.isPending || skip.isPending;

  const notYet = () => {
    snooze(receipt.id);
    onClosed();
  };

  return (
    <Dialog open onOpenChange={(v) => !v && !busy && notYet()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{isRent ? 'Has the rent arrived?' : 'Has your salary arrived?'}</DialogTitle>
          <DialogDescription>
            {receipt.sourceName} · {monthLabel(receipt.forMonth)} · due {receipt.dueDate.split('-').reverse().join('/')}
          </DialogDescription>
        </DialogHeader>

        <div className="grid min-w-0 gap-3">
          <p className="numeric-display text-3xl font-semibold">{formatINR(receipt.expectedAmount, { fractionDigits: 0 })}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="rcv-amount">Amount received (₹)</Label>
              <Input id="rcv-amount" inputMode="decimal" className="mt-1" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
            <div>
              <Label htmlFor="rcv-date">Received on</Label>
              <DateInput id="rcv-date" className="mt-1" value={receivedOn} max={today} onChange={(e) => setReceivedOn(e.target.value)} />
            </div>
          </div>
          <div>
            <Label htmlFor="rcv-bank">Credited to</Label>
            <Select id="rcv-bank" className="mt-1" value={bankAccountId} onChange={(e) => setBankAccountId(e.target.value)}>
              <option value="">No bank account (cash flow only)</option>
              {activeBanks.map((b) => (
                <option key={b.id} value={b.id}>{b.bankName} ····{b.last4}</option>
              ))}
            </Select>
          </div>
          <p className="text-[12px] text-muted-foreground">
            Saying yes adds it to your cash flow, your bank balance and your books.
          </p>
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="ghost" onClick={() => skip.mutate()} disabled={busy}>Skip this month</Button>
          <Button variant="outline" onClick={notYet} disabled={busy}>Not yet</Button>
          <Button onClick={() => yes.mutate()} disabled={busy}>
            {yes.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            Yes, received
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
