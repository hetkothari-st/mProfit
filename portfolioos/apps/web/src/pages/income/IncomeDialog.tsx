import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Loader2, Sparkles } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { incomeApi, type IncomeDTO, type IncomeInput, type IncomeType, type IncomeSuggestion } from '@/api/income.api';
import { INCOME_TYPE_LABEL, INCOME_TYPE_SOURCE_LABEL, INCOME_TYPE_SOURCE_PLACEHOLDER } from './incomeTypeMeta';
import { bankAccountsApi } from '@/api/bankAccounts.api';
import { apiErrorMessage } from '@/api/client';
import { formatINR, toDecimal } from '@everypaisa/shared';

interface Props {
  open: boolean;
  existing: IncomeDTO | null;
  onClose: () => void;
  onSaved: () => void;
}

const SUGGESTABLE_TYPES: IncomeType[] = ['RENTAL', 'INTEREST_DIVIDEND', 'TRADING'];

export function IncomeDialog({ open, existing, onClose, onSaved }: Props) {
  const isEdit = !!existing;
  const [type, setType] = useState<IncomeType>(existing?.type ?? 'SALARY');
  const [sourceName, setSourceName] = useState(existing?.sourceName ?? '');
  const [monthlyAmount, setMonthlyAmount] = useState(existing?.monthlyAmount ?? '');
  const [payDay, setPayDay] = useState(existing?.payDay ?? 1);
  const [isActive, setIsActive] = useState(existing?.isActive ?? true);
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [bankAccountId, setBankAccountId] = useState(existing?.bankAccountId ?? '');
  const [startThisMonth, setStartThisMonth] = useState(false);

  const prompted = type === 'SALARY' || type === 'RENTAL';
  // Offered for a new entry, or one whose prompts have not started yet.
  const thisMonthStart = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 8) + '01';
  const canStartThisMonth = prompted && (!existing || (existing.promptsFrom != null && existing.promptsFrom > thisMonthStart));
  const { data: banks } = useQuery({
    queryKey: ['bank-accounts'],
    queryFn: () => bankAccountsApi.list(),
    enabled: prompted,
    staleTime: 60_000,
  });
  const activeBanks = (banks ?? []).filter((b) => b.status !== 'CLOSED');

  const canSuggest = SUGGESTABLE_TYPES.includes(type);
  const { data: suggestions, isLoading: suggestionsLoading } = useQuery({
    queryKey: ['income', 'suggestions', type],
    queryFn: () => incomeApi.suggestions(type),
    enabled: canSuggest,
  });

  const applySuggestion = (s: IncomeSuggestion) => {
    setSourceName(s.sourceName);
    setMonthlyAmount(s.monthlyAmount);
    if (s.payDay != null) setPayDay(s.payDay);
  };

  const saveMut = useMutation({
    mutationFn: (input: IncomeInput) =>
      isEdit ? incomeApi.update(existing!.id, input) : incomeApi.create(input),
    onSuccess: () => {
      toast.success(isEdit ? 'Income updated' : 'Income added');
      onSaved();
    },
    onError: (e) => toast.error(apiErrorMessage(e)),
  });

  const submit = () => {
    if (!sourceName.trim()) return toast.error(`${INCOME_TYPE_SOURCE_LABEL[type]} required`);
    if (!monthlyAmount || toDecimal(monthlyAmount).lessThanOrEqualTo(0)) {
      return toast.error('Monthly amount required');
    }
    if (payDay < 1 || payDay > 31) return toast.error('Pay day must be between 1 and 31');
    saveMut.mutate({
      type,
      sourceName: sourceName.trim(),
      monthlyAmount,
      payDay,
      isActive,
      notes: notes.trim() || null,
      bankAccountId: prompted ? bankAccountId || null : null,
      ...(canStartThisMonth && startThisMonth ? { startThisMonth: true } : {}),
    });
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{isEdit ? 'Edit income' : 'Add income'}</DialogTitle>
        </DialogHeader>

        <div className="grid min-w-0 gap-3 py-2">
          <div>
            <Label htmlFor="type">Income type</Label>
            <Select
              id="type"
              className="mt-1"
              value={type}
              onChange={(e) => setType(e.target.value as IncomeType)}
            >
              {Object.entries(INCOME_TYPE_LABEL).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </Select>
          </div>

          {canSuggest && (
            <div className="rounded-lg border border-accent/25 bg-accent/[0.06] p-3">
              <p className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-kerned text-accent-ink/85">
                <Sparkles className="h-3 w-3" /> Fetch from your data
              </p>
              {suggestionsLoading && (
                <p className="mt-1.5 text-[12px] text-muted-foreground">
                  <Loader2 className="h-3 w-3 animate-spin inline" /> Checking…
                </p>
              )}
              {!suggestionsLoading && (suggestions ?? []).length === 0 && (
                <p className="mt-1.5 text-[12px] text-muted-foreground">
                  Nothing found yet — enter it manually below.
                </p>
              )}
              {!suggestionsLoading && (suggestions ?? []).length > 0 && (
                <div className="mt-1.5 space-y-1.5">
                  {suggestions!.map((s, i) => (
                    <button
                      key={`${s.sourceName}-${i}`}
                      type="button"
                      onClick={() => applySuggestion(s)}
                      className="flex w-full items-start justify-between gap-2 rounded-md border border-border/60 bg-card px-2.5 py-1.5 text-left text-[12.5px] hover:border-accent/50"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium text-foreground">{s.sourceName}</span>
                        <span className="block text-[11.5px] text-muted-foreground">{s.note}</span>
                      </span>
                      <span className="numeric-display shrink-0 whitespace-nowrap font-semibold text-accent-ink">
                        {formatINR(s.monthlyAmount)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div>
            <Label htmlFor="sourceName">{INCOME_TYPE_SOURCE_LABEL[type]}</Label>
            <Input
              id="sourceName"
              placeholder={INCOME_TYPE_SOURCE_PLACEHOLDER[type]}
              value={sourceName}
              onChange={(e) => setSourceName(e.target.value)}
              className="mt-1"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <Label htmlFor="monthlyAmount">Monthly amount (₹)</Label>
              <Input
                id="monthlyAmount"
                type="number"
                min="0"
                step="1"
                value={monthlyAmount}
                onChange={(e) => setMonthlyAmount(e.target.value)}
                className="mt-1"
              />
              <p className="text-[11px] text-muted-foreground mt-0.5">
                For irregular income (trading, freelance), use your recent average.
              </p>
            </div>
            <div>
              <Label htmlFor="payDay">
                {type === 'SALARY' ? 'Salary date (day of month)' : type === 'RENTAL' ? 'Rent date (day of month)' : 'Typical credit day'}
              </Label>
              <Input
                id="payDay"
                type="number"
                min="1"
                max="31"
                value={payDay}
                onChange={(e) => setPayDay(Number(e.target.value))}
                className="mt-1"
              />
              <p className="text-[11px] text-muted-foreground mt-0.5">
                {type === 'RENTAL'
                  ? 'From next month we ask on this day whether it arrived. If you track this rent in the Rental section, you are asked there instead.'
                  : prompted
                  ? 'From next month we ask you on this day whether it arrived.'
                  : 'Day of month this is usually credited'}
              </p>
            </div>
          </div>

          {prompted && (
            <div>
              <Label htmlFor="incomeBank">Credited to</Label>
              <Select id="incomeBank" className="mt-1" value={bankAccountId} onChange={(e) => setBankAccountId(e.target.value)}>
                <option value="">Not sure yet</option>
                {activeBanks.map((b) => (
                  <option key={b.id} value={b.id}>{b.bankName} ····{b.last4}</option>
                ))}
              </Select>
              <p className="text-[11px] text-muted-foreground mt-0.5">The account your bank balance and books are updated for when you say yes.</p>
            </div>
          )}

          {canStartThisMonth && (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={startThisMonth}
                onChange={(e) => setStartThisMonth(e.target.checked)}
              />
              <span>
                Ask me about this month too
                <span className="block text-[11px] text-muted-foreground">
                  Otherwise the first question comes next month. Tick this if the pay for this month is due or already in.
                </span>
              </span>
            </label>
          )}

          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
            Currently active
          </label>

          <div>
            <Label htmlFor="notes">Notes</Label>
            <Textarea
              id="notes"
              className="mt-1"
              rows={2}
              value={notes ?? ''}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={saveMut.isPending}>
            {saveMut.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            {isEdit ? 'Save' : 'Add'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
