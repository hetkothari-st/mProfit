// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const seats = vi.hoisted(() => ({ list: vi.fn(), invite: vi.fn(), resend: vi.fn(), assign: vi.fn(), unassign: vi.fn(), revoke: vi.fn(), peek: vi.fn(), accept: vi.fn() }));
const ca = vi.hoisted(() => ({ listClients: vi.fn() }));
vi.mock('@/api/caFirmSeats.api', async (orig) => ({
  ...(await orig<typeof import('@/api/caFirmSeats.api')>()),
  caFirmSeatsApi: seats,
}));
vi.mock('@/api/ca.api', async (orig) => ({ ...(await orig<typeof import('@/api/ca.api')>()), caApi: ca }));

import { StaffPage } from './StaffPage';

beforeEach(() => {
  for (const f of [...Object.values(seats), ...Object.values(ca)]) f.mockReset().mockResolvedValue(undefined);
  seats.list.mockResolvedValue([
    { id: 's1', name: 'Ramesh', invitedEmail: 'ramesh@example.test', status: 'ACTIVE', inviteExpiresAt: null, acceptedAt: '2026-11-20T00:00:00Z', clientIds: [] },
  ]);
  ca.listClients.mockResolvedValue([
    { id: 'c1', displayName: 'Asha Verma', status: 'ACTIVE', actingAs: 'ADVISOR' },
    { id: 'c2', displayName: 'Someone Else', status: 'ACTIVE', actingAs: 'STAFF' },
  ]);
  seats.invite.mockResolvedValue({ seat: {}, token: 'tok123456789', email: { emailed: true, to: 'priya@example.test', note: null } });
});
afterEach(() => cleanup());

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <StaffPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('StaffPage', () => {
  it('invites by email and shows the link to send', async () => {
    renderPage();
    fireEvent.change(screen.getByRole('textbox', { name: /staff name/i }), { target: { value: 'Priya' } });
    fireEvent.change(screen.getByRole('textbox', { name: /staff email/i }), { target: { value: 'priya@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: /invite/i }));
    await waitFor(() => expect(seats.invite).toHaveBeenCalledWith({ name: 'Priya', email: 'priya@example.test' }));
    expect(await screen.findByText(/\/firm-invite\/tok123456789/)).toBeTruthy();
    expect(screen.getByText('Emailed to priya@example.test.')).toBeTruthy();
  });

  it('says so, and keeps the link, when the email could not go', async () => {
    seats.invite.mockResolvedValue({ seat: {}, token: 'tok123456789', email: { emailed: false, to: 'p@example.test', note: 'The email could not be sent just now. Copy the link and send it yourself.' } });
    renderPage();
    fireEvent.change(screen.getByRole('textbox', { name: /staff name/i }), { target: { value: 'Priya' } });
    fireEvent.change(screen.getByRole('textbox', { name: /staff email/i }), { target: { value: 'p@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: /invite/i }));
    expect(await screen.findByText(/could not be sent just now/i)).toBeTruthy();
    expect(screen.getByText(/\/firm-invite\/tok123456789/)).toBeTruthy();
  });

  it('offers to email a pending invitation again', async () => {
    seats.list.mockResolvedValue([{ id: 's2', name: 'Meera', invitedEmail: 'meera@example.test', status: 'PENDING', inviteExpiresAt: '2099-01-01T00:00:00Z', acceptedAt: null, clientIds: [] }]);
    seats.resend.mockResolvedValue({ seat: {}, token: 'newtok1234567', email: { emailed: true, to: 'meera@example.test', note: null } });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /email again/i }));
    await waitFor(() => expect(seats.resend).toHaveBeenCalledWith('s2'));
  });

  it("assigns only the CA's own clients", async () => {
    renderPage();
    const box = await screen.findByRole('checkbox', { name: 'Asha Verma' });
    expect(screen.queryByRole('checkbox', { name: 'Someone Else' })).toBeNull();
    fireEvent.click(box);
    await waitFor(() => expect(seats.assign).toHaveBeenCalledWith('s1', 'c1'));
  });
});
