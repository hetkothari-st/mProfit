import { useCallback, useEffect, useState } from 'react';
import { Bookmark, Trash2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { aiAssistantApi, type AiMemoryItem } from '@/api/aiAssistant.api';

const KIND_LABEL: Record<AiMemoryItem['kind'], string> = {
  PREFERENCE: 'Preference',
  CONSTRAINT: 'Limit',
  GOAL: 'Goal',
  LIFE_EVENT: 'Life event',
  OTHER: 'Note',
};

/**
 * "What I remember": everything the assistant keeps about the client across
 * chats, with a way to delete any item or all of it. Opened from the assistant
 * header. The list loads when the dialog opens, so it is never stale.
 */
export function MemoryDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [items, setItems] = useState<AiMemoryItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setItems(await aiAssistantApi.listMemories());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load what I remember.');
    }
  }, []);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const removeOne = async (id: string) => {
    const before = items;
    setItems((cur) => (cur ? cur.filter((m) => m.id !== id) : cur));
    try {
      await aiAssistantApi.deleteMemory(id);
    } catch (err) {
      setItems(before);
      setError(err instanceof Error ? err.message : 'Could not delete that.');
    }
  };

  const removeAll = async () => {
    const before = items;
    setItems([]);
    try {
      await aiAssistantApi.clearMemories();
    } catch (err) {
      setItems(before);
      setError(err instanceof Error ? err.message : 'Could not clear the list.');
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>What I remember</DialogTitle>
          <DialogDescription>
            Things you told me that should carry over to later chats. I keep only what you say, never account or ID
            numbers, and you can delete any of it.
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-sm text-negative">
            {error}
          </p>
        )}
        {items === null && !error && <p className="text-sm text-muted-foreground">Loading…</p>}
        {items !== null && items.length === 0 && (
          <p className="text-sm text-muted-foreground">
            Nothing yet. If you tell me a preference or a limit, like "no crypto", I'll offer to keep it.
          </p>
        )}
        {items !== null && items.length > 0 && (
          <>
            <ul className="max-h-72 space-y-2 overflow-y-auto pr-1">
              {items.map((m) => (
                <li key={m.id} className="flex items-start gap-2 rounded-lg border border-border/70 px-3 py-2">
                  <Bookmark className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={1.9} />
                  <div className="min-w-0 flex-1 text-sm">
                    <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{KIND_LABEL[m.kind]}</div>
                    <div className="break-words">{m.text}</div>
                  </div>
                  <button
                    type="button"
                    aria-label={`Forget: ${m.text}`}
                    onClick={() => void removeOne(m.id)}
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.9} />
                  </button>
                </li>
              ))}
            </ul>
            <button
              type="button"
              onClick={() => void removeAll()}
              className="self-start text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
            >
              Forget everything
            </button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
