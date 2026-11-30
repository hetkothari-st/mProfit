import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, FileUp, Lock, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { formatINR } from '@everypaisa/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiErrorMessage } from '@/api/client';
import { cn } from '@/lib/cn';
import { caAisApi, type ReconStatus } from '@/api/caAis.api';

const STATUS_TEXT: Record<ReconStatus, { label: string; warn: boolean }> = {
  MATCH: { label: 'Matches the books', warn: false },
  AIS_HIGHER: { label: 'AIS is higher: income may be missing from the books', warn: true },
  BOOKS_HIGHER: { label: 'Books are higher than the AIS', warn: true },
  NOT_IN_BOOKS: { label: 'In the AIS, nothing in the books', warn: true },
  NOT_IN_AIS: { label: 'In the books, nothing in the AIS', warn: true },
};
const HEAD = { INTEREST: 'Interest', DIVIDEND: 'Dividend' } as const;
const SECTION = { B1: 'TDS / TCS', B2: 'Financial transactions (SFT)', B3: 'Tax payments', B4: 'Demand and refund' } as const;

/**
 * The client's Annual Information Statement, imported from the PDF the client
 * downloads from the income-tax portal, and compared with the books.
 *
 * The reader has not been checked against real portal PDFs, so this tab says
 * so and shows every figure beside the row it came from.
 */
export function AisTab({ clientId, canUpload }: { clientId: string; canUpload: boolean }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['ca', clientId, 'ais'], queryFn: () => caAisApi.list(clientId) });
  const [selected, setSelected] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [fy, setFy] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const activeId = selected ?? list.data?.[0]?.id ?? null;

  const detail = useQuery({
    queryKey: ['ca', clientId, 'ais', activeId],
    queryFn: () => caAisApi.get(clientId, activeId!),
    enabled: !!activeId,
  });

  const upload = useMutation({
    mutationFn: (file: File) =>
      caAisApi.upload(clientId, { file, password: password.trim() || undefined, financialYear: fy.trim() || undefined }),
    onSuccess: (r) => {
      toast.success(r.duplicate ? 'That statement was already imported.' : 'Statement imported.');
      setSelected(r.id);
      setPassword('');
      qc.invalidateQueries({ queryKey: ['ca', clientId, 'ais'] });
    },
    onError: (e) => toast.error(apiErrorMessage(e, 'Could not import that statement')),
  });
  const remove = useMutation({
    mutationFn: (id: string) => caAisApi.remove(clientId, id),
    onSuccess: () => {
      setSelected(null);
      qc.invalidateQueries({ queryKey: ['ca', clientId, 'ais'] });
    },
    onError: (e) => toast.error(apiErrorMessage(e, 'Could not remove it')),
  });

  const d = detail.data;
  return (
    <div className="space-y-5">
      <p className="flex items-start gap-2 rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-[12.5px] text-muted-foreground">
        <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        Only you can see this. Import the Annual Information Statement PDF the client downloads from the income-tax portal. The PDF itself is not kept, only the figures read from it.
      </p>

      {canUpload ? (
        <div className="grid items-end gap-3 rounded-xl border border-border/70 p-3 sm:grid-cols-[1fr_1fr_auto]">
          <div>
            <Label htmlFor="ais-pass">PDF password (if it has one)</Label>
            <Input
              id="ais-pass"
              type="password"
              autoComplete="off"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="PAN and date of birth, e.g. abcde1234f01011990"
              className="mt-1"
            />
          </div>
          <div>
            <Label htmlFor="ais-fy">Financial year (only if it cannot be read)</Label>
            <Input id="ais-fy" value={fy} maxLength={7} onChange={(e) => setFy(e.target.value)} placeholder="2025-26" className="mt-1" />
          </div>
          <div>
            <input
              ref={fileRef}
              type="file"
              accept="application/pdf,.pdf"
              aria-label="AIS PDF file"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) upload.mutate(f);
              }}
            />
            <Button onClick={() => fileRef.current?.click()} disabled={upload.isPending}>
              <FileUp className="h-4 w-4" /> {upload.isPending ? 'Reading…' : 'Import AIS PDF'}
            </Button>
          </div>
        </div>
      ) : (
        <p className="rounded-lg border border-dashed p-3 text-[13px] text-muted-foreground">
          This client has not allowed you to upload statements, so you can read imports but not add one.
        </p>
      )}

      {list.isLoading ? (
        <div className="h-24 animate-pulse rounded-xl border border-border/60 bg-muted/20" />
      ) : !list.data?.length ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-[13px] text-muted-foreground">
          No statement imported for this client yet.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Imported statements">
            {list.data.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-pressed={s.id === activeId}
                onClick={() => setSelected(s.id)}
                className={cn(
                  'focus-ring rounded-full border px-2.5 py-1 text-[12px]',
                  s.id === activeId
                    ? 'border-foreground bg-foreground text-background'
                    : 'border-border text-muted-foreground hover:text-foreground',
                )}
              >
                FY {s.financialYear}
              </button>
            ))}
          </div>

          {d && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-muted-foreground">
                <span>
                  {d.fileName ?? 'Statement'} · read with {d.parserVersion}
                </span>
                {canUpload && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={remove.isPending}
                    onClick={() => window.confirm('Remove this imported statement?') && remove.mutate(d.id)}
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Remove
                  </Button>
                )}
              </div>

              <div
                role="note"
                className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[12.5px] text-foreground"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  This reader has not yet been checked against real portal PDFs. Verify every figure against the PDF before relying on it.
                  {d.parsed.warnings.map((w) => (
                    <span key={w} className="mt-1 block">
                      {w}
                    </span>
                  ))}
                </span>
              </div>

              <section aria-label="Comparison with the books">
                <h3 className="mb-2 text-[14px] font-medium">Compared with the books, FY {d.financialYear}</h3>
                {d.reconciliation.lines.length === 0 ? (
                  <p className="text-[13px] text-muted-foreground">No interest or dividend to compare on either side.</p>
                ) : (
                  <div className="divide-y divide-border/50 rounded-xl border border-border/70">
                    {d.reconciliation.lines.map((l) => (
                      <div key={l.head} className="grid gap-1 p-3 text-[13px] sm:grid-cols-[110px_1fr_1fr_1fr_2fr] sm:items-center">
                        <span className="font-medium">{HEAD[l.head]}</span>
                        <span>
                          <span className="block text-[11px] uppercase text-muted-foreground">AIS</span>
                          <span className="numeric">{formatINR(l.aisAmount)}</span>
                        </span>
                        <span>
                          <span className="block text-[11px] uppercase text-muted-foreground">Books</span>
                          <span className="numeric">{formatINR(l.booksAmount)}</span>
                        </span>
                        <span>
                          <span className="block text-[11px] uppercase text-muted-foreground">Difference</span>
                          <span className="numeric">{formatINR(l.difference)}</span>
                        </span>
                        <span className={STATUS_TEXT[l.status].warn ? 'text-negative' : 'text-positive'}>
                          {STATUS_TEXT[l.status].label}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                <p className="mt-2 text-[12px] text-muted-foreground">
                  The books hold only what is recorded in this client's portfolios. A lower figure may simply mean an account is not recorded here. Rows that could not be read with certainty are left out of these totals.
                </p>
              </section>

              {d.reconciliation.tdsIssues.length > 0 && (
                <section aria-label="Tax deducted issues">
                  <h3 className="mb-2 text-[14px] font-medium">Tax deducted: look at these</h3>
                  <ul className="space-y-1.5 text-[13px]">
                    {d.reconciliation.tdsIssues.map((i, n) => (
                      <li key={n} className="rounded-lg border border-border/70 px-3 py-2">
                        <span className="font-medium">{i.source ?? i.code}</span>{' '}
                        {i.kind === 'INACTIVE'
                          ? 'is marked Inactive in the AIS. It does not count until it is active.'
                          : `deducted ${formatINR(i.taxDeducted ?? '0')} but deposited ${formatINR(i.taxDeposited ?? '0')}.`}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <section aria-label="TDS and TCS rows">
                <h3 className="mb-2 text-[14px] font-medium">TDS / TCS rows read ({d.parsed.tds.length})</h3>
                {d.parsed.tds.length === 0 ? (
                  <p className="text-[13px] text-muted-foreground">No rows could be read.</p>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-border/70">
                    <table className="w-full min-w-[640px] text-[13px]">
                      <thead className="bg-muted/30 text-left text-[11.5px] uppercase tracking-wide text-muted-foreground">
                        <tr>
                          <th className="px-3 py-2 font-medium">Source</th>
                          <th className="px-3 py-2 font-medium">Code</th>
                          <th className="px-3 py-2 text-right font-medium">Paid / credited</th>
                          <th className="px-3 py-2 text-right font-medium">Deducted</th>
                          <th className="px-3 py-2 text-right font-medium">Deposited</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/50">
                        {d.parsed.tds.map((r, n) => (
                          <tr key={n}>
                            <td className="px-3 py-2">
                              {r.source ?? <span className="text-muted-foreground">not read</span>}
                              {r.inactive && <span className="ml-1 text-negative">Inactive</span>}
                            </td>
                            <td className="px-3 py-2 text-muted-foreground">{r.code}</td>
                            {r.mapped ? (
                              <>
                                <td className="numeric px-3 py-2 text-right">{formatINR(r.amountPaid ?? '0')}</td>
                                <td className="numeric px-3 py-2 text-right">{formatINR(r.taxDeducted ?? '0')}</td>
                                <td className="numeric px-3 py-2 text-right">{formatINR(r.taxDeposited ?? '0')}</td>
                              </>
                            ) : (
                              <td colSpan={3} className="px-3 py-2 text-[12px] text-negative">
                                Amounts not read with certainty. Check the PDF: {r.raw.slice(0, 120)}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section aria-label="Other parts">
                <h3 className="mb-2 text-[14px] font-medium">Other parts of the statement</h3>
                <ul className="space-y-1 text-[13px] text-muted-foreground">
                  {(['B1', 'B2', 'B3', 'B4'] as const).map((k) => (
                    <li key={k}>
                      {SECTION[k]}:{' '}
                      {d.parsed.sections[k] === 'NOT_FOUND'
                        ? 'not found in the PDF'
                        : d.parsed.sections[k] === 'EMPTY'
                          ? 'nothing listed'
                          : 'listed'}
                      {k === 'B2' && d.parsed.sft.length > 0 && ` (${d.parsed.sft.length}: reported transactions, not income, shown for your reference only)`}
                    </li>
                  ))}
                </ul>
                {d.parsed.sft.length > 0 && (
                  <ul className="mt-2 space-y-1 text-[12.5px]">
                    {d.parsed.sft.map((s, n) => (
                      <li key={n} className="rounded-lg border border-border/60 px-3 py-1.5">
                        {s.code}
                        {s.source ? ` · ${s.source}` : ''}
                        {s.amounts.length ? ` · ${s.amounts.map((a) => formatINR(a)).join(', ')}` : ''}
                      </li>
                    ))}
                  </ul>
                )}
                {d.parsed.taxPayments.length > 1 && (
                  <details className="mt-2 text-[12.5px]">
                    <summary className="cursor-pointer text-muted-foreground">Tax payments, as printed</summary>
                    <ul className="mt-1 space-y-0.5">
                      {d.parsed.taxPayments.map((l, n) => (
                        <li key={n}>{l}</li>
                      ))}
                    </ul>
                  </details>
                )}
                {d.parsed.demandRefund.length > 1 && (
                  <details className="mt-2 text-[12.5px]">
                    <summary className="cursor-pointer text-muted-foreground">Demand and refund, as printed</summary>
                    <ul className="mt-1 space-y-0.5">
                      {d.parsed.demandRefund.map((l, n) => (
                        <li key={n}>{l}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
}
