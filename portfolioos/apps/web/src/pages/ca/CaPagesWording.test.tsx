// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * Two pages describe the same relationship from opposite ends, and used the
 * same words for opposite things ("Waiting to accept" on both). Each page's
 * title now matches the sidebar item that opens it, says in one line whose
 * books it is about, and an invitation says who is waiting on whom.
 */

const ca = vi.hoisted(() => ({ listClients: vi.fn() }));
const pro = vi.hoisted(() => ({ grants: vi.fn(), activity: vi.fn() }));
const seats = vi.hoisted(() => ({ list: vi.fn(), invite: vi.fn(), resend: vi.fn(), assign: vi.fn(), unassign: vi.fn(), revoke: vi.fn() }));
vi.mock('@/hooks/useEntitlement', () => ({ useEntitlement: () => ({ allowed: true }) }));
vi.mock('@/api/ca.api', async (orig) => ({
  ...(await orig<typeof import('@/api/ca.api')>()),
  caApi: ca,
  professionalAccessApi: pro,
}));
vi.mock('@/api/caFirmSeats.api', async (orig) => ({ ...(await orig<typeof import('@/api/caFirmSeats.api')>()), caFirmSeatsApi: seats }));
vi.mock('@/api/caDocumentRequests.api', async (orig) => ({
  ...(await orig<typeof import('@/api/caDocumentRequests.api')>()),
  caDocumentRequestsApi: { mine: vi.fn().mockResolvedValue([]) },
}));
vi.mock('@/api/caClientList.api', async (orig) => ({
  ...(await orig<typeof import('@/api/caClientList.api')>()),
  caClientListApi: { overview: vi.fn().mockResolvedValue({ fy: '2025-26', rows: [], total: 0, page: 1, limit: 50, counts: {} }) },
}));

import { CaWorkspacePage } from './CaWorkspacePage';
import { StaffPage } from './StaffPage';
import { ProfessionalAccessPage } from '../settings/ProfessionalAccessPage';

beforeEach(() => {
  ca.listClients.mockReset().mockResolvedValue([]);
  pro.grants.mockReset().mockResolvedValue([]);
  pro.activity.mockReset().mockResolvedValue([]);
  seats.list.mockReset().mockResolvedValue([]);
});
afterEach(() => cleanup());

function renderPage(ui: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Client books (the CA\'s page)', () => {
  it('is titled like its sidebar item and says whose books these are', async () => {
    ca.listClients.mockResolvedValue([]);
    renderPage(<CaWorkspacePage />);
    expect(await screen.findByRole('heading', { name: 'Client books' })).toBeTruthy();
    expect(screen.getByText(/books you keep for your clients/i)).toBeTruthy();
  });

  it('says an invited client is the one being waited on', async () => {
    ca.listClients.mockResolvedValue([
      { id: 'c1', status: 'PENDING', displayName: 'Asha Verma', displayEmail: 'asha@example.test', initiatedBy: 'ADVISOR', invitedEmail: 'asha@example.test', inviteExpiresAt: '2099-01-01T00:00:00Z' },
    ]);
    renderPage(<CaWorkspacePage />);
    expect(await screen.findByText('Invited, waiting for the client')).toBeTruthy();
    expect(screen.getByText('Waiting for Asha Verma to accept')).toBeTruthy();
    expect(screen.queryByText('Waiting to accept')).toBeNull();
  });
});

describe('Account Access (the user\'s page)', () => {
  it('is titled like its sidebar item and says it is about your own books', async () => {
    renderPage(<ProfessionalAccessPage />);
    expect(await screen.findByRole('heading', { name: 'Account Access' })).toBeTruthy();
    expect(screen.getByText(/let into your own books/i)).toBeTruthy();
  });

  it('says an invited accountant is the one being waited on', async () => {
    pro.grants.mockResolvedValue([
      { clientId: 'g1', name: 'Rahul CA', status: 'PENDING', initiatedBy: 'CLIENT', invitedEmail: 'rahul@example.test', advisor: null, inviteExpiresAt: '2099-01-01T00:00:00Z', staff: [] },
    ]);
    renderPage(<ProfessionalAccessPage />);
    expect(await screen.findByText('Invited, waiting for them to accept')).toBeTruthy();
    expect(screen.getByText('Waiting for Rahul CA to accept')).toBeTruthy();
    expect(screen.queryByText('Waiting to accept')).toBeNull();
  });
});

describe('Staff', () => {
  it('says which staff member an open invitation is waiting on', async () => {
    seats.list.mockResolvedValue([
      { id: 's1', name: 'Meera', invitedEmail: 'meera@example.test', status: 'PENDING', inviteExpiresAt: '2099-01-01T00:00:00Z', acceptedAt: null, clientIds: [] },
    ]);
    renderPage(<StaffPage />);
    expect(await screen.findByText(/Invited, waiting for Meera to accept/)).toBeTruthy();
    expect(screen.queryByText(/Not accepted yet/)).toBeNull();
  });
});
