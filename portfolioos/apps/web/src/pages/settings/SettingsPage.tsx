import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router-dom';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Loader2 } from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DateInput } from '@/components/ui/date-input';
import { Label } from '@/components/ui/label';
import { authApi } from '@/api/auth.api';
import { useAuthStore } from '@/stores/auth.store';
import { apiErrorMessage } from '@/api/client';
import { NotificationsSection } from './NotificationsSection';
import { ItemPrivacyOverview } from '@/components/family/ItemPrivacyOverview';
import { TwoFactorSection } from './TwoFactorSection';
import { DesktopAppSection } from './DesktopAppSection';
import { DeleteAccountSection } from './DeleteAccountSection';
import { PLAN_LABEL, planActiveLine } from '@/lib/planStatus';

const schema = z.object({
  name: z.string().min(2).max(100),
  phone: z.string().optional(),
  pan: z
    .string()
    .transform((v) => v.trim().toUpperCase())
    .refine((v) => v === '' || /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(v), {
      message: 'Invalid PAN format (e.g., ABCDE1234F)',
    })
    .optional(),
  dob: z
    .string()
    .optional()
    .refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), {
      message: 'Use YYYY-MM-DD',
    }),
});
type FormValues = z.infer<typeof schema>;

export function SettingsPage() {
  const { user, setUser } = useAuthStore();

  const { register, handleSubmit, formState } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: user?.name ?? '',
      phone: user?.phone ?? '',
      // Blank rather than the masked value: submitting a masked string would
      // overwrite the real PAN with Xs. The user reveals or retypes it.
      pan: '',
      dob: user?.dob ?? '',
    },
  });

  const mutation = useMutation({
    mutationFn: authApi.updateProfile,
    onSuccess: (updated) => {
      setUser(updated);
      toast.success('Profile updated');
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Update failed')),
  });

  return (
    <div>
      <PageHeader title="Settings" description="Manage your profile and account preferences" />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Profile</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={handleSubmit((v) =>
                mutation.mutate({
                  name: v.name,
                  phone: v.phone ?? undefined,
                  pan: v.pan ? v.pan.toUpperCase() : undefined,
                  dob: v.dob ? v.dob : undefined,
                }),
              )}
              className="space-y-4"
            >
              <div>
                <Label htmlFor="name">Full name</Label>
                <Input id="name" className="mt-1" {...register('name')} />
                {formState.errors.name && (
                  <p className="text-xs text-negative mt-1">{formState.errors.name.message}</p>
                )}
              </div>
              <div>
                <Label htmlFor="email">Email</Label>
                <Input id="email" className="mt-1" value={user?.email ?? ''} disabled />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="phone">Phone</Label>
                  <Input id="phone" className="mt-1" {...register('phone')} />
                </div>
                <div>
                  <Label htmlFor="pan">PAN</Label>
                  <Input
                    id="pan"
                    className="mt-1 uppercase"
                    placeholder="ABCDE1234F"
                    maxLength={10}
                    {...register('pan')}
                  />
                  {formState.errors.pan ? (
                    <p className="text-xs text-negative mt-1">{formState.errors.pan.message}</p>
                  ) : user?.hasPan || user?.panMasked ? (
                    // The field starts blank so a save can't overwrite the
                    // real PAN with the mask; this says one is on file.
                    <p className="text-xs text-muted-foreground mt-1">
                      PAN saved: <span className="font-mono">{user.panMasked ?? 'XXXXXXXXXX'}</span>. Leave
                      blank to keep it.
                    </p>
                  ) : (
                    <p className="text-xs text-muted-foreground mt-1">No PAN saved.</p>
                  )}
                </div>
              </div>
              <div>
                <Label htmlFor="dob">Date of birth</Label>
                <DateInput id="dob" className="mt-1" {...register('dob')} />
                <p className="text-xs text-muted-foreground mt-1">
                  Used only as a password for encrypted CAS PDFs (CAMS sometimes uses PAN+DOB).
                </p>
                {formState.errors.dob && (
                  <p className="text-xs text-negative mt-1">{formState.errors.dob.message}</p>
                )}
              </div>
              <Button type="submit" disabled={mutation.isPending}>
                {mutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                Save profile
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Plan</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div>
              <div className="text-xs text-muted-foreground">Current plan</div>
              <div className="text-lg font-semibold">{user ? PLAN_LABEL[user.plan] : '—'}</div>
              {planActiveLine(user) && (
                <p className="mt-1 text-xs text-muted-foreground">{planActiveLine(user)}.</p>
              )}
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Role</div>
              <div className="font-medium">{user?.role}</div>
            </div>
            <p className="text-xs text-muted-foreground pt-2">
              To change your plan, go to{' '}
              <Link to="/pricing" className="underline underline-offset-2 hover:text-foreground">
                Pricing
              </Link>
              .
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="mt-6">
        <TwoFactorSection />

        <SignOutEverywhereCard />

        <ItemPrivacyOverview />

        <NotificationsSection />

        <DesktopAppSection />

        <Card className="mt-6">
          <CardHeader>
            <CardTitle>AI connectors</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground">
            Use your own ChatGPT or Claude with your EveryPaisa data.{' '}
            <Link to="/settings/ai-connectors" className="underline underline-offset-2 hover:text-foreground">
              Manage AI connectors
            </Link>
          </CardContent>
        </Card>

        {user?.role === 'ADMIN' && (
          <Card className="mt-6">
            <CardHeader>
              <CardTitle>Loan rates</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">
              Review and correct the lender rates shown on the EMI calculator's Live rates tab.{' '}
              <Link to="/settings/loan-rates" className="underline underline-offset-2 hover:text-foreground">
                Open loan rates
              </Link>
            </CardContent>
          </Card>
        )}

        {user?.role === 'ADMIN' && (
          <Card className="mt-6">
            <CardHeader>
              <CardTitle>Support requests</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">
              Messages users sent from Help & support.{' '}
              <Link to="/settings/support" className="underline underline-offset-2 hover:text-foreground">
                Open support requests
              </Link>
            </CardContent>
          </Card>
        )}

        {user?.role === 'ADMIN' && (
          <Card className="mt-6">
            <CardHeader>
              <CardTitle>Corporate actions</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">
              Enter a split or bonus the NSE and BSE feeds missed.{' '}
              <Link to="/settings/corporate-actions" className="underline underline-offset-2 hover:text-foreground">
                Open corporate actions
              </Link>
            </CardContent>
          </Card>
        )}
      </div>

      <div className="mt-6">
        <DeleteAccountSection />
      </div>
    </div>
  );
}

/**
 * Ends every session this account has, on every device, then this one. For a
 * lost phone or a shared computer someone forgot to sign out of.
 */
function SignOutEverywhereCard() {
  const navigate = useNavigate();
  const refreshToken = useAuthStore((st) => st.refreshToken);
  const clearSession = useAuthStore((st) => st.clearSession);
  const signOut = useMutation({
    mutationFn: () => authApi.logout(refreshToken, { everywhere: true }),
    onSuccess: () => {
      clearSession();
      toast.success('Signed out on every device');
      navigate('/login', { replace: true });
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Could not sign out everywhere')),
  });
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>Sessions</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
        <span>Sign out of EveryPaisa on every device, including this one.</span>
        <Button variant="outline" onClick={() => signOut.mutate()} disabled={signOut.isPending}>
          {signOut.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
          Sign out everywhere
        </Button>
      </CardContent>
    </Card>
  );
}
