import { useState } from 'react';
// import { Link } from 'react-router-dom'; — only used by the hidden failures link
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { UploadCloud, Trash2, RefreshCw, FileText, CheckCircle2, XCircle, Loader2, AlertTriangle, Download, Lock, Square, CheckSquare } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { EmptyState } from '@/components/common/EmptyState';
import { importsApi } from '@/api/imports/imports.api';
import { portfoliosApi } from '@/api/portfolios.api';
import { apiErrorMessage } from '@/api/client';
import type { ImportJobDTO, ImportStatus } from '@everypaisa/shared';
import { IMPORT_STATUS_LABELS, formatDateTimeIST } from '@everypaisa/shared';
import { ImportErrorDialog } from './ImportErrorDialog';
import { importFixHint, importIssueLabel, importHeadline, importSkippedCount, importTypeLabel } from './importIssues';
import { ImportDropzone } from './ImportDropzone';
import { PasswordPromptDialog } from '@/components/upload/PasswordPromptDialog';
import { useUploadWithPasswordRetry } from '@/hooks/useUploadWithPasswordRetry';

const STATUS_STYLES: Record<ImportStatus, string> = {
  PENDING: 'bg-muted text-muted-foreground',
  PROCESSING: 'bg-blue-500/10 text-blue-600',
  COMPLETED: 'bg-positive/10 text-positive',
  COMPLETED_WITH_ERRORS: 'bg-amber-500/10 text-amber-700',
  FAILED: 'bg-negative/10 text-negative',
  NEEDS_PASSWORD: 'bg-amber-500/10 text-amber-700',
};

const STATUS_ICONS: Record<ImportStatus, typeof FileText> = {
  PENDING: Loader2,
  PROCESSING: Loader2,
  COMPLETED: CheckCircle2,
  COMPLETED_WITH_ERRORS: AlertTriangle,
  FAILED: XCircle,
  NEEDS_PASSWORD: Lock,
};

export function ImportPage() {
  const queryClient = useQueryClient();
  const [portfolioId, setPortfolioId] = useState<string>('');
  const [viewError, setViewError] = useState<ImportJobDTO | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const passwordRetry = useUploadWithPasswordRetry({
    retryFn: async (jobId, password, save) => importsApi.reprocess(jobId, password, save),
    onSuccess: () => {
      toast.success('Password accepted — reprocessing');
      queryClient.invalidateQueries({ queryKey: ['imports'] });
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Failed')),
  });

  const { data: portfolios } = useQuery({
    queryKey: ['portfolios'],
    queryFn: () => portfoliosApi.list(),
  });

  const jobsQuery = useQuery({
    queryKey: ['imports'],
    queryFn: () => importsApi.list(),
    refetchInterval: (query) => {
      const anyRunning = query.state.data?.some(
        (j) => j.status === 'PENDING' || j.status === 'PROCESSING',
      );
      return anyRunning ? 2000 : false;
    },
  });

  const uploadMutation = useMutation({
    mutationFn: (file: File) =>
      importsApi.upload({ file, portfolioId: portfolioId || null }),
    onSuccess: () => {
      toast.success('File uploaded — import running in background');
      queryClient.invalidateQueries({ queryKey: ['imports'] });
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Upload failed')),
  });

  const removeMutation = useMutation({
    mutationFn: (id: string) => importsApi.remove(id),
    onSuccess: () => {
      toast.success('Import removed');
      queryClient.invalidateQueries({ queryKey: ['imports'] });
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Remove failed')),
  });

  const reprocessMutation = useMutation({
    mutationFn: (id: string) => importsApi.reprocess(id),
    onSuccess: () => {
      toast.success('Reprocessing started');
      queryClient.invalidateQueries({ queryKey: ['imports'] });
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Reprocess failed')),
  });

  const jobs = jobsQuery.data ?? [];

  const allIds = jobs.map((j) => j.id);
  const allSelected = allIds.length > 0 && allIds.every((id) => selected.has(id));
  const someSelected = selected.size > 0;

  function toggleOne(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(allIds));
  }

  async function bulkDelete() {
    if (!confirm(`Delete ${selected.size} import record(s)? Transactions will be kept.`)) return;
    setBulkDeleting(true);
    const ids = [...selected];
    const results = await Promise.allSettled(ids.map((id) => importsApi.remove(id)));
    const failed = results.filter((r) => r.status === 'rejected').length;
    setBulkDeleting(false);
    setSelected(new Set());
    queryClient.invalidateQueries({ queryKey: ['imports'] });
    if (failed > 0) toast.error(`${failed} deletions failed`);
    else toast.success(`Deleted ${ids.length} import${ids.length === 1 ? '' : 's'}`);
  }

  return (
    <div>
      <PageHeader
        title="Import"
        description="Upload contract notes, CAS statements, back-office CSVs or Excel files. Transactions will be parsed and added to your portfolio automatically."
      />

      {/* Failures link hidden for now — page still reachable at /import/failures.
          Restore the `Link` and `Inbox` imports when uncommenting.
      <div className="flex justify-end mb-3">
        <Link to="/import/failures">
          <Button variant="outline" size="sm">
            <Inbox className="h-3 w-3" /> View failures
          </Button>
        </Link>
      </div>
      */}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-6">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Upload a file</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="mb-3">
              <label className="text-xs text-muted-foreground block mb-1">Target portfolio (optional)</label>
              <Select value={portfolioId} onChange={(e) => setPortfolioId(e.target.value)} className="max-w-md">
                <option value="">Default / first portfolio</option>
                {portfolios?.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </div>
            <ImportDropzone
              onUpload={(file) => uploadMutation.mutate(file)}
              uploading={uploadMutation.isPending}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Supported formats</CardTitle>
          </CardHeader>
          <CardContent className="text-sm space-y-2">
            <div><span className="font-medium">PDF:</span> Zerodha contract notes, CAMS/KFintech CAS, NSDL/CDSL depository CAS</div>
            <div><span className="font-medium">Excel:</span> Broker back-office XLSX, generic workbooks</div>
            <div><span className="font-medium">CSV/TSV:</span> Generic transaction exports</div>
            <div className="pt-2 text-xs text-muted-foreground">
              Password-protected PDFs: enter your PAN when prompted after upload.
            </div>
          </CardContent>
        </Card>
      </div>

      <Card className="overflow-hidden">
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3 border-b border-border/70 pb-4">
          <div>
            <CardTitle>Import history</CardTitle>
            <p className="mt-1 text-[12.5px] text-muted-foreground">
              {jobs.length === 0 ? 'Nothing imported yet.' : `${jobs.length} ${jobs.length === 1 ? 'file' : 'files'}, newest first. Removing a record keeps its transactions.`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {someSelected && (
              <>
                <span className="text-xs text-muted-foreground">{selected.size} selected</span>
                <Button variant="destructive" size="sm" onClick={bulkDelete} disabled={bulkDeleting}>
                  {bulkDeleting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
                  Delete selected
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
                  Clear
                </Button>
              </>
            )}
            <Button variant="outline" size="sm" onClick={() => queryClient.invalidateQueries({ queryKey: ['imports'] })}>
              <RefreshCw className="h-3 w-3" /> Refresh
            </Button>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          {jobsQuery.isLoading ? (
            <div className="p-6 text-sm text-muted-foreground">Loading imports…</div>
          ) : jobs.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={UploadCloud}
                title="No imports yet"
                description="Drag & drop a contract note or CAS PDF above to get started."
              />
            </div>
          ) : (
            <>
              <div className="flex items-center gap-3 border-b border-border/60 bg-muted/30 px-5 py-2 text-[12px] text-muted-foreground">
                <button
                  type="button"
                  onClick={toggleAll}
                  aria-label={allSelected ? 'Deselect all imports' : 'Select all imports'}
                  className="flex items-center gap-2 hover:text-foreground"
                >
                  {allSelected ? <CheckSquare className="h-4 w-4 text-primary" /> : <Square className="h-4 w-4" />}
                  Select all
                </button>
              </div>
              <ul className="divide-y divide-border/60">
                {jobs.map((j) => {
                  const status = j.status as ImportStatus;
                  const pwErr = status === 'NEEDS_PASSWORD';
                  const Icon = STATUS_ICONS[status];
                  const isRunning = status === 'PROCESSING' || status === 'PENDING';
                  const issueLabel = importIssueLabel(j);
                  const headline = importHeadline(j);
                  const fixHint = importFixHint(j);
                  const isSelected = selected.has(j.id);
                  const counts = [
                    { label: 'Rows', value: j.totalRows, tone: '' },
                    { label: 'Imported', value: j.successRows, tone: 'text-positive' },
                    { label: 'Skipped', value: j.totalRows == null ? null : importSkippedCount(j), tone: 'text-muted-foreground', hint: 'Rows already imported earlier, left alone' },
                    { label: 'Failed', value: j.failedRows, tone: j.failedRows ? 'text-negative' : 'text-muted-foreground' },
                  ];
                  return (
                    <li key={j.id} className={`px-5 py-4 transition-colors hover:bg-muted/30 ${isSelected ? 'bg-accent/15' : ''}`}>
                      <div className="flex items-start gap-3.5 max-md:flex-wrap">
                        <button
                          type="button"
                          onClick={() => toggleOne(j.id)}
                          aria-label={`${isSelected ? 'Deselect' : 'Select'} ${j.fileName}`}
                          className="mt-2.5 flex shrink-0 items-center text-muted-foreground hover:text-foreground"
                        >
                          {isSelected ? <CheckSquare className="h-4 w-4 text-primary" /> : <Square className="h-4 w-4" />}
                        </button>

                        <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${STATUS_STYLES[status]}`} aria-hidden>
                          <Icon className={`h-5 w-5 ${isRunning ? 'animate-spin' : ''}`} />
                        </span>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                            <span className="min-w-0 max-w-full truncate text-[15px] font-semibold" title={j.fileName}>
                              {j.fileName}
                            </span>
                            {pwErr ? (
                              <button
                                type="button"
                                className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2.5 py-0.5 text-xs font-medium text-amber-700 transition-colors hover:bg-amber-500/20 dark:text-amber-300"
                                onClick={() => passwordRetry.openForJob(j.id, j.fileName)}
                                title="Click to enter PDF password"
                              >
                                <Lock className="h-3 w-3" />
                                {IMPORT_STATUS_LABELS[status]}
                              </button>
                            ) : (
                              <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_STYLES[status]}`}>
                                <Icon className={`h-3 w-3 ${isRunning ? 'animate-spin' : ''}`} />
                                {IMPORT_STATUS_LABELS[status]}
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-[12.5px] text-muted-foreground">
                            {importTypeLabel(j.type, j.fileName)} · {formatDateTimeIST(j.createdAt)}
                          </p>

                          {(headline || fixHint) && (
                            <div className="mt-2.5 max-w-prose rounded-lg bg-muted/40 px-3 py-2.5 text-[12.5px] leading-snug">
                              {headline && <p className="text-muted-foreground">{headline}</p>}
                              {fixHint && <p className={`font-medium text-foreground ${headline ? 'mt-1.5' : ''}`}>{fixHint}</p>}
                            </div>
                          )}

                          {/* Phones: the counts sit under the file; wider screens give them their own column. */}
                          <p className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-[12px] text-muted-foreground md:hidden">
                            {counts.filter((c) => c.value != null).map((c) => (
                              <span key={c.label}>
                                <span className={`font-semibold tabular-nums ${c.tone}`}>{c.value}</span> {c.label.toLowerCase()}
                              </span>
                            ))}
                          </p>
                        </div>

                        <dl className="hidden shrink-0 grid-cols-4 gap-5 text-center md:grid">
                          {counts.map((c) => (
                            <div key={c.label} className="min-w-[3.25rem]" title={c.hint}>
                              <dd className={`text-[17px] font-semibold tabular-nums ${c.value == null ? 'text-muted-foreground' : c.tone}`}>{c.value ?? '—'}</dd>
                              <dt className="mt-0.5 text-[11px] text-muted-foreground">{c.label}</dt>
                            </div>
                          ))}
                        </dl>

                        <div className="flex shrink-0 items-center gap-0.5 max-md:basis-full max-md:flex-wrap max-md:pl-[3.375rem]">
                          {!pwErr && issueLabel && (
                            <Button variant="ghost" size="sm" onClick={() => setViewError(j)} className="mr-1 h-8 gap-1.5 rounded-full px-3 text-amber-700 dark:text-amber-300">
                              <AlertTriangle className="h-3.5 w-3.5" />
                              {issueLabel}
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground"
                            onClick={() => importsApi.download(j.id, j.fileName)}
                            aria-label={`Download ${j.fileName}`}
                            title="Download source file"
                          >
                            <Download className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground"
                            disabled={reprocessMutation.isPending}
                            onClick={() => reprocessMutation.mutate(j.id)}
                            aria-label={`Reprocess ${j.fileName}`}
                            title="Reprocess"
                          >
                            <RefreshCw className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-8 w-8 p-0 text-muted-foreground hover:text-negative"
                            disabled={removeMutation.isPending}
                            onClick={() => {
                              if (confirm('Delete this import record? Transactions will be kept.')) {
                                removeMutation.mutate(j.id);
                              }
                            }}
                            aria-label={`Delete ${j.fileName}`}
                            title="Delete"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </CardContent>
      </Card>

      <ImportErrorDialog job={viewError} onClose={() => setViewError(null)} />
      <PasswordPromptDialog {...passwordRetry.dialogProps} />
    </div>
  );
}
