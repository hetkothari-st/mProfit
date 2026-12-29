import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { CalendarDays, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { notificationsApi } from '@/api/notifications.api';
import { apiErrorMessage } from '@/api/client';

const KEY = ['notification-weekly-digest'];

/** Opt-in "Week in Wealth": Sunday evening email with net worth change, biggest moves and what is due. Default off. */
export function WeeklyDigestCard() {
  const qc = useQueryClient();
  const pref = useQuery({ queryKey: KEY, queryFn: () => notificationsApi.getWeeklyDigest() });
  const save = useMutation({
    mutationFn: (v: boolean) => notificationsApi.setWeeklyDigest(v),
    onSuccess: (saved) => {
      qc.setQueryData(KEY, saved);
      toast.success(saved.weeklyDigest ? 'Weekly summary on' : 'Weekly summary off');
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Couldn't save - try again")),
  });

  return (
    <Card className="mt-6">
      <CardHeader>
        <div className="flex items-center gap-2">
          <CalendarDays className="h-4 w-4 text-accent-ink/70" />
          <CardTitle>Week in Wealth</CardTitle>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">A short email every Sunday evening with how your net worth moved and what is coming up.</p>
      </CardHeader>
      <CardContent>
        {pref.isLoading ? (
          <div className="flex items-center justify-center py-3">
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          </div>
        ) : pref.isError || !pref.data ? (
          <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
            <span>Couldn't load this setting.</span>
            <Button size="sm" variant="outline" onClick={() => void pref.refetch()}>Try again</Button>
          </div>
        ) : (
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 shrink-0 accent-[hsl(var(--accent))]"
              checked={pref.data.weeklyDigest}
              disabled={save.isPending}
              onChange={(e) => save.mutate(e.target.checked)}
            />
            <span>Email me my weekly summary. It includes your own net worth figures, so it is off until you turn it on.</span>
          </label>
        )}
      </CardContent>
    </Card>
  );
}
