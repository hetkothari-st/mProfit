// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { IncomeReceivedPrompt } from './IncomeReceivedPrompt';

const receipt = {
  id: 'r1', incomeId: 'i1', sourceName: 'Acme Ltd', type: 'SALARY' as const, forMonth: '2026-11',
  dueDate: '2026-11-01', expectedAmount: '50000.0000', receivedAmount: null, receivedOn: null,
  status: 'PENDING' as const, bankAccountId: 'b1',
};

const { pending, confirm, skip } = vi.hoisted(() => ({
  pending: vi.fn(),
  confirm: vi.fn().mockResolvedValue(undefined),
  skip: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock('@/api/income.api', () => ({
  incomeApi: { pendingReceipts: pending, confirmReceipt: confirm, skipReceipt: skip },
}));
vi.mock('@/api/bankAccounts.api', () => ({
  bankAccountsApi: { list: vi.fn().mockResolvedValue([{ id: 'b1', bankName: 'HDFC Bank', last4: '1234', status: 'ACTIVE' }]) },
}));

function renderPrompt() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <IncomeReceivedPrompt />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  pending.mockResolvedValue([receipt]);
  confirm.mockClear();
  skip.mockClear();
});
afterEach(cleanup);

describe('IncomeReceivedPrompt', () => {
  it('asks whether the salary arrived and shows the details', async () => {
    renderPrompt();
    expect(await screen.findByText('Has your salary arrived?')).toBeTruthy();
    expect(screen.getByText(/Acme Ltd/)).toBeTruthy();
    expect(screen.getByDisplayValue('50000')).toBeTruthy();
  });

  it('Yes sends the amount, date and account', async () => {
    renderPrompt();
    fireEvent.click(await screen.findByRole('button', { name: /Yes, received/ }));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(confirm.mock.calls[0]![0]).toBe('r1');
    expect(confirm.mock.calls[0]![1]).toMatchObject({ amount: '50000', receivedOn: '2026-11-01', bankAccountId: 'b1' });
  });

  it('Not yet hides it for the day and records nothing', async () => {
    renderPrompt();
    fireEvent.click(await screen.findByRole('button', { name: 'Not yet' }));
    await waitFor(() => expect(screen.queryByText('Has your salary arrived?')).toBeNull());
    expect(confirm).not.toHaveBeenCalled();
    expect(skip).not.toHaveBeenCalled();
  });

  it('Skip this month closes it without recording', async () => {
    renderPrompt();
    fireEvent.click(await screen.findByRole('button', { name: 'Skip this month' }));
    await waitFor(() => expect(skip).toHaveBeenCalledWith('r1'));
    expect(confirm).not.toHaveBeenCalled();
  });

  it('shows nothing when no prompt is due', async () => {
    pending.mockResolvedValue([]);
    renderPrompt();
    await waitFor(() => expect(pending).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
