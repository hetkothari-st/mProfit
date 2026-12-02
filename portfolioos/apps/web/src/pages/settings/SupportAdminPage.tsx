import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import {
  SUPPORT_STATUSES,
  SUPPORT_STATUS_LABELS,
  SUPPORT_TOPIC_LABELS,
  formatDateTimeIST,
  type AdminSupportTicketDTO,
  type SupportStatus,
} from '@everypaisa/shared';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { apiErrorMessage } from '@/api/client';
import { SupportThread } from '@/pages/support/SupportThread';
import { supportAdminApi } from '@/api/support.api';
import { useAuthStore } from '@/stores/auth.store';

const QUERY_KEY = ['admin-support-tickets'];

function Conversation({ ticket, onChanged }: { ticket: AdminSupportTicketDTO; onChanged: () => void }) {
  const qc = useQueryClient();
  const key = ['admin-support-thread', ticket.id];
  const thread = useQuery({ queryKey: key, queryFn: () => supportAdminApi.thread(ticket.id) });
  const onError = (err: unknown) => toast.error(apiErrorMessage(err, "That didn't work"));
  const done = (data: Awaited<ReturnType<typeof supportAdminApi.thread>>) => {
    qc.setQueryData(key, data);
    onChanged();
  };
  const reply = useMutation({
    mutationFn: ({ body, resolve }: { body: string; resolve?: boolean }) => supportAdminApi.reply(ticket.id, body, resolve),
    onSuccess: (d) => { toast.success('Reply sent'); done(d); },
    onError,
  });
  const setStatus = useMutation({
    mutationFn: async (status: SupportStatus) => {
      await supportAdminApi.update(ticket.id, { status });
      return supportAdminApi.thread(ticket.id);
    },
    onSuccess: done,
    onError,
  });
  if (thread.isLoading) return <p className="text-sm text-muted-foreground">Loading conversation...</p>;
  if (thread.isError || !thread.data) return <p className="text-sm text-negative">{apiErrorMessage(thread.error, 'Could not load the conversation.')}</p>;
  return (
    <SupportThread
      ticket={thread.data}
      messages={thread.data.messages}
      viewer="TEAM"
      hideHeader
      askerLabel={ticket.user.name ?? ticket.user.email}
      busy={reply.isPending || setStatus.isPending}
      onReply={(body) => reply.mutateAsync({ body })}
      onReplyAndResolve={(body) => reply.mutateAsync({ body, resolve: true })}
      onResolve={() => setStatus.mutate('RESOLVED')}
      onReopen={() => setStatus.mutate('OPEN')}
    />
  );
}

function TicketCard({ ticket, onChanged }: { ticket: AdminSupportTicketDTO; onChanged: () => void }) {
  const [note, setNote] = useState(ticket.adminNote ?? '');
  const [open, setOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const onError = (err: unknown) => toast.error(apiErrorMessage(err, "That didn't work"));
  const setStatus = useMutation({
    mutationFn: (status: SupportStatus) => supportAdminApi.update(ticket.id, { status }),
    onSuccess: onChanged,
    onError,
  });
  const saveNote = useMutation({
    mutationFn: () => supportAdminApi.update(ticket.id, { adminNote: note }),
    onSuccess: () => { toast.success('Note saved'); onChanged(); },
    onError,
  });

  return (
    <Card>
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-medium break-words">{ticket.subject}</p>
            <p className="text-xs text-muted-foreground">
              {SUPPORT_TOPIC_LABELS[ticket.topic]} · {formatDateTimeIST(ticket.createdAt)}
              {ticket.pagePath ? <> · <span className="font-mono">{ticket.pagePath}</span></> : null}
            </p>
            <p className="mt-0.5 text-sm">
              {ticket.user.name ? `${ticket.user.name} · ` : ''}
              <a className="underline underline-offset-2" href={`mailto:${ticket.user.email}`}>{ticket.user.email}</a>
            </p>
          </div>
          <div className="flex flex-col items-end gap-2">
            <Select
              aria-label={`Status of ${ticket.subject}`}
              className="h-9 w-auto"
              value={ticket.status}
              disabled={setStatus.isPending}
              onChange={(e) => setStatus.mutate(e.target.value as SupportStatus)}
            >
              {SUPPORT_STATUSES.map((s) => (
                <option key={s} value={s}>{SUPPORT_STATUS_LABELS[s]}</option>
              ))}
            </Select>
            {!ticket.emailDelivered && <Badge variant="outline">Email to the team did not send</Badge>}
          </div>
        </div>
        {open ? (
          <div className="border-t border-border pt-4">
            <Conversation ticket={ticket} onChanged={onChanged} />
          </div>
        ) : (
          <p className="line-clamp-3 whitespace-pre-wrap break-words rounded-md bg-muted/40 px-3 py-2 text-sm">{ticket.message}</p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button size="sm" variant={open ? 'ghost' : 'default'} onClick={() => setOpen((v) => !v)}>
            {open ? 'Close conversation' : ticket.lastAuthor === 'USER' && ticket.lastMessageAt !== ticket.createdAt ? 'Open (new reply from user)' : 'Open & reply'}
          </Button>
          <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setNoteOpen((v) => !v)}>
            {noteOpen ? 'Hide private note' : note ? 'Private note ●' : 'Add private note'}
          </Button>
        </div>
        {noteOpen && (
          <div className="rounded-md border border-dashed border-border p-3">
            <Label htmlFor={`note-${ticket.id}`} className="text-xs text-muted-foreground">Private note, the user never sees this</Label>
            <Textarea id={`note-${ticket.id}`} className="mt-1" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="mt-2 flex justify-end">
              <Button size="sm" variant="outline" disabled={saveNote.isPending || note === (ticket.adminNote ?? '')} onClick={() => saveNote.mutate()}>
                Save note
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Settings - Support requests. The server gate (ADMIN + a session signed in with a second factor) is the
 * control that matters; the role check here only avoids showing a page whose every request would fail.
 */
export function SupportAdminPage() {
  const isAdmin = useAuthStore((s) => s.user?.role) === 'ADMIN';
  const qc = useQueryClient();
  const [filter, setFilter] = useState<SupportStatus | ''>('');
  const query = useQuery({
    queryKey: [...QUERY_KEY, filter],
    queryFn: () => supportAdminApi.list(filter || undefined),
    enabled: isAdmin,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: QUERY_KEY });

  if (!isAdmin) {
    return <p className="text-sm text-muted-foreground">This page is for the EveryPaisa team.</p>;
  }

  return (
    <div>
      <PageHeader
        eyebrow="Settings"
        title="Support requests"
        description="Messages from Help & support. Reply here or by replying to the email in the support inbox: either way the user sees it in the app and gets it by email. Both of you can mark a request resolved."
        actions={
          <Select aria-label="Filter by status" className="h-9 w-auto" value={filter} onChange={(e) => setFilter(e.target.value as SupportStatus | '')}>
            <option value="">All requests</option>
            {SUPPORT_STATUSES.map((s) => (
              <option key={s} value={s}>{SUPPORT_STATUS_LABELS[s]}</option>
            ))}
          </Select>
        }
      />
      {query.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading...</p>
      ) : query.isError ? (
        <p className="text-sm text-negative">{apiErrorMessage(query.error, 'Could not load support requests.')}</p>
      ) : (query.data ?? []).length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing here.</p>
      ) : (
        <ul className="space-y-3">
          {query.data!.map((t) => (
            <li key={t.id}>
              <TicketCard ticket={t} onChanged={() => void refresh()} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
