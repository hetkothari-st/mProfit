import { useState, type FormEvent } from 'react';
import { CheckCircle2, Loader2, RotateCcw } from 'lucide-react';
import {
  SUPPORT_REPLY_MAX,
  SUPPORT_STATUS_LABELS,
  SUPPORT_TOPIC_LABELS,
  formatDateTimeIST,
  type SupportAuthor,
  type SupportMessageDTO,
  type SupportTicketDTO,
} from '@everypaisa/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/cn';

interface Props {
  ticket: SupportTicketDTO;
  messages: SupportMessageDTO[];
  /** Whose screen this is: decides who "You" is and which buttons show. */
  viewer: SupportAuthor;
  /** Name shown for the person who asked, when the viewer is the team. */
  askerLabel?: string;
  busy: boolean;
  onReply: (body: string) => Promise<unknown>;
  onResolve: () => void;
  onReopen: () => void;
  /** Team only: send the reply and resolve in one step. */
  onReplyAndResolve?: (body: string) => Promise<unknown>;
  /** Hide the subject/status header when the surrounding card already shows it. */
  hideHeader?: boolean;
}

function Bubble({ own, label, when, via, children }: { own: boolean; label: string; when: string; via?: string; children: string }) {
  return (
    <li className={cn('flex', own ? 'justify-end' : 'justify-start')}>
      <div
        className={cn(
          'max-w-[92%] rounded-2xl px-3.5 py-2.5 text-sm sm:max-w-[80%]',
          own ? 'bg-accent/15 text-foreground' : 'border border-border bg-card text-foreground',
        )}
      >
        <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {label} · {when}
          {via ? ` · ${via}` : ''}
        </p>
        <p className="whitespace-pre-wrap break-words">{children}</p>
      </div>
    </li>
  );
}

/**
 * One support conversation: the opening request, every reply, a reply box, and resolve / reopen.
 * The same view serves the asker and the team; only the labels and one extra button differ.
 */
export function SupportThread({ ticket, messages, viewer, askerLabel, busy, onReply, onResolve, onReopen, onReplyAndResolve, hideHeader }: Props) {
  const [text, setText] = useState('');
  const resolved = ticket.status === 'RESOLVED';
  const teamView = viewer === 'TEAM';

  const labelFor = (author: SupportAuthor) =>
    author === viewer ? 'You' : author === 'TEAM' ? 'EveryPaisa support' : (askerLabel ?? 'User');

  const send = async (e: FormEvent, andResolve = false) => {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    await (andResolve && onReplyAndResolve ? onReplyAndResolve(body) : onReply(body));
    setText('');
  };

  return (
    <div className="space-y-4">
      {!hideHeader && (
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="break-words text-base font-semibold">{ticket.subject}</h3>
          <p className="text-xs text-muted-foreground">
            Ticket {ticket.ref} · {SUPPORT_TOPIC_LABELS[ticket.topic]}
            {ticket.pagePath ? <> · <span className="font-mono">{ticket.pagePath}</span></> : null}
          </p>
        </div>
        <Badge variant={resolved ? 'secondary' : 'outline'}>{SUPPORT_STATUS_LABELS[ticket.status]}</Badge>
      </div>
      )}

      {resolved && (
        <p role="status" className="rounded-md border border-positive/30 bg-positive/10 px-3 py-2 text-sm">
          Marked resolved
          {ticket.resolvedBy ? (ticket.resolvedBy === viewer ? ' by you' : teamView ? ' by the user' : ' by the EveryPaisa team') : ''}
          {ticket.resolvedAt ? ` on ${formatDateTimeIST(ticket.resolvedAt)}` : ''}. Replying below reopens it.
        </p>
      )}

      <ul className="space-y-3" aria-label="Conversation">
        <Bubble own={viewer === 'USER'} label={labelFor('USER')} when={formatDateTimeIST(ticket.createdAt)}>
          {ticket.message}
        </Bubble>
        {messages.map((m) => (
          <Bubble
            key={m.id}
            own={m.author === viewer}
            label={labelFor(m.author)}
            when={formatDateTimeIST(m.createdAt)}
            via={m.source === 'EMAIL' ? 'by email' : undefined}
          >
            {m.body}
          </Bubble>
        ))}
      </ul>

      <form onSubmit={(e) => void send(e)} className="space-y-2">
        <Textarea
          aria-label="Your reply"
          rows={3}
          value={text}
          maxLength={SUPPORT_REPLY_MAX}
          onChange={(e) => setText(e.target.value)}
          placeholder={teamView ? 'Reply to the user (they get it in the app and by email)' : 'Write a reply'}
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            {resolved ? (
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onReopen}>
                <RotateCcw className="mr-1.5 h-3.5 w-3.5" /> Reopen
              </Button>
            ) : (
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onResolve}>
                <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" /> Mark resolved
              </Button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {teamView && onReplyAndResolve && !resolved && (
              <Button type="button" size="sm" variant="outline" disabled={busy || !text.trim()} onClick={(e) => void send(e, true)}>
                Reply &amp; resolve
              </Button>
            )}
            <Button type="submit" size="sm" disabled={busy || !text.trim()}>
              {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />} Send reply
            </Button>
          </div>
        </div>
      </form>
    </div>
  );
}
