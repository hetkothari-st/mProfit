// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from '@/pages/split/testUtils';
import { itemSharesApi } from '@/api/itemShares.api';
import { familiesApi } from '@/api/family/families.api';
import { ItemPrivacyOverview } from './ItemPrivacyOverview';
import { ItemPrivacyBadge } from './ItemPrivacyBadge';

vi.mock('@/api/itemShares.api', () => ({ itemSharesApi: { get: vi.fn(), set: vi.fn(), mine: vi.fn(), bulk: vi.fn() } }));
vi.mock('@/api/family/families.api', () => ({ familiesApi: { list: vi.fn(), members: vi.fn() } }));
vi.mock('@/stores/auth.store', () => ({ useAuthStore: (sel: (s: unknown) => unknown) => sel({ user: { id: 'me' } }) }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const family = { id: 'f1', name: 'Fam', description: null, role: 'CONTRIBUTOR', status: 'ACTIVE', joinedAt: '', seats: null } as never;
const members = [{ userId: 'me', name: 'Me', status: 'ACTIVE' }, { userId: 'u-asha', name: 'Asha', status: 'ACTIVE' }] as never;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(familiesApi.list).mockResolvedValue([family]);
  vi.mocked(familiesApi.members).mockResolvedValue(members);
});
afterEach(cleanup);

describe('ItemPrivacyOverview', () => {
  it('renders nothing outside a family', async () => {
    vi.mocked(familiesApi.list).mockResolvedValue([]);
    const { container } = renderWithProviders(<ItemPrivacyOverview />);
    await waitFor(() => expect(familiesApi.list).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });

  it('lists restricted items with who sees them, and reopens one to the family', async () => {
    vi.mocked(itemSharesApi.mine).mockResolvedValue([
      { entityType: 'LOAN', entityId: 'l1', audience: 'ONLY_ME', label: 'Bank One' },
      { entityType: 'INSURANCE', entityId: 'p1', audience: 'SPECIFIC', granteeUserIds: ['u-asha'], label: 'Insurer One' },
    ]);
    vi.mocked(itemSharesApi.set).mockResolvedValue({ entityType: 'LOAN', entityId: 'l1', audience: 'FAMILY' });
    renderWithProviders(<ItemPrivacyOverview />);
    expect(await screen.findByText('Bank One')).toBeTruthy();
    expect(screen.getByText('Only you')).toBeTruthy();
    expect(screen.getByText('Insurer One')).toBeTruthy();
    expect(await screen.findByText('Shared with Asha')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Share with family' })[0]!);
    await waitFor(() => expect(itemSharesApi.set).toHaveBeenCalledWith('LOAN', 'l1', 'FAMILY'));
  });

  it('a preset applies one audience to all of a kind', async () => {
    vi.mocked(itemSharesApi.mine).mockResolvedValue([]);
    vi.mocked(itemSharesApi.bulk).mockResolvedValue({ count: 3 });
    renderWithProviders(<ItemPrivacyOverview />);
    expect(await screen.findByText(/Nothing yet/)).toBeTruthy();
    const loanRow = screen.getByText('All my loans').parentElement!.parentElement!;
    fireEvent.click(Array.from(loanRow.querySelectorAll('button')).find((b) => /only me/i.test(b.textContent ?? ''))!);
    await waitFor(() => expect(itemSharesApi.bulk).toHaveBeenCalledWith('LOAN', 'ONLY_ME', undefined));
  });

  it('bank accounts have a preset, an account link and a note that cash goes with it', async () => {
    vi.mocked(itemSharesApi.mine).mockResolvedValue([
      { entityType: 'BANK_ACCOUNT', entityId: 'b1', audience: 'ONLY_ME', label: 'Alpha Bank xxxx1111' },
    ]);
    vi.mocked(itemSharesApi.bulk).mockResolvedValue({ count: 2 });
    renderWithProviders(<ItemPrivacyOverview />);
    const link = (await screen.findByText('Alpha Bank xxxx1111')) as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/bank-accounts/b1');
    expect(screen.getByText(/also hides your imported statement lines and cash entries/)).toBeTruthy();
    const row = screen.getByText('All my bank accounts').parentElement!.parentElement!;
    fireEvent.click(Array.from(row.querySelectorAll('button')).find((b) => /only me/i.test(b.textContent ?? ''))!);
    await waitFor(() => expect(itemSharesApi.bulk).toHaveBeenCalledWith('BANK_ACCOUNT', 'ONLY_ME', undefined));
  });

  it('a Specific-people preset needs at least one person', async () => {
    vi.mocked(itemSharesApi.mine).mockResolvedValue([]);
    vi.mocked(itemSharesApi.bulk).mockResolvedValue({ count: 1 });
    renderWithProviders(<ItemPrivacyOverview />);
    await screen.findByText(/Nothing yet/);
    const insRow = screen.getByText('All my insurance policies').parentElement!.parentElement!;
    fireEvent.click(Array.from(insRow.querySelectorAll('button')).find((b) => /specific/i.test(b.textContent ?? ''))!);
    const apply = (await screen.findByRole('button', { name: 'Apply to all' })) as HTMLButtonElement;
    expect(apply.disabled).toBe(true);
    fireEvent.click(await screen.findByLabelText('Asha'));
    fireEvent.click(apply);
    await waitFor(() => expect(itemSharesApi.bulk).toHaveBeenCalledWith('INSURANCE', 'SPECIFIC', ['u-asha']));
  });
});

describe('ItemPrivacyBadge', () => {
  it('shows a lock only on items I restricted', async () => {
    vi.mocked(itemSharesApi.mine).mockResolvedValue([
      { entityType: 'LOAN', entityId: 'l1', audience: 'ONLY_ME', label: 'x' },
      { entityType: 'LOAN', entityId: 'l2', audience: 'SPECIFIC', granteeUserIds: ['a', 'b'], label: 'y' },
    ]);
    const a = renderWithProviders(<ItemPrivacyBadge entityType="LOAN" entityId="l1" />);
    expect(await screen.findByLabelText('Only you can see this')).toBeTruthy();
    expect(a.container.textContent).toBe('Only me');
    a.unmount();
    const b = renderWithProviders(<ItemPrivacyBadge entityType="LOAN" entityId="l2" />);
    expect(await screen.findByLabelText('Shared with 2 people')).toBeTruthy();
    expect(b.container.textContent).toBe('Shared with 2');
    b.unmount();
    const c = renderWithProviders(<ItemPrivacyBadge entityType="LOAN" entityId="l3" />);
    await waitFor(() => expect(itemSharesApi.mine).toHaveBeenCalled());
    expect(c.container.textContent).toBe('');
  });
});
