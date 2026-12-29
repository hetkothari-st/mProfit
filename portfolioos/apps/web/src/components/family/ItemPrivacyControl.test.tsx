// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from '@/pages/split/testUtils';
import { itemSharesApi } from '@/api/itemShares.api';
import { familiesApi } from '@/api/family/families.api';
import { ItemPrivacyControl } from './ItemPrivacyControl';

vi.mock('@/api/itemShares.api', () => ({ itemSharesApi: { get: vi.fn(), set: vi.fn(), mine: vi.fn(), bulk: vi.fn() } }));
vi.mock('@/api/family/families.api', () => ({ familiesApi: { list: vi.fn(), members: vi.fn() } }));
vi.mock('@/stores/auth.store', () => ({ useAuthStore: (sel: (s: unknown) => unknown) => sel({ user: { id: 'me' } }) }));
const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('react-hot-toast', () => ({ default: toastMock }));

const family = { id: 'f1', name: 'Fam', description: null, role: 'CONTRIBUTOR', status: 'ACTIVE', joinedAt: '', seats: null } as never;
const members = [
  { userId: 'me', name: 'Me', status: 'ACTIVE' },
  { userId: 'u-asha', name: 'Asha', status: 'ACTIVE' },
  { userId: 'u-ravi', name: 'Ravi', status: 'ACTIVE' },
  { userId: 'u-gone', name: 'Gone', status: 'REVOKED' },
] as never;
const state = (audience: 'FAMILY' | 'ONLY_ME' | 'SPECIFIC', granteeUserIds?: string[]) => ({ entityType: 'LOAN' as const, entityId: 'l1', audience, granteeUserIds });
const radio = (name: RegExp) => screen.getByRole('radio', { name });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(familiesApi.members).mockResolvedValue(members);
});
afterEach(cleanup);

describe('ItemPrivacyControl', () => {
  it('renders nothing for someone who is not in a family', async () => {
    vi.mocked(familiesApi.list).mockResolvedValue([]);
    const { container } = renderWithProviders(<ItemPrivacyControl entityType="LOAN" entityId="l1" />);
    await waitFor(() => expect(familiesApi.list).toHaveBeenCalled());
    expect(container.textContent).toBe('');
    expect(itemSharesApi.get).not.toHaveBeenCalled();
  });

  it('saves Only me', async () => {
    vi.mocked(familiesApi.list).mockResolvedValue([family]);
    vi.mocked(itemSharesApi.get).mockResolvedValue(state('FAMILY'));
    vi.mocked(itemSharesApi.set).mockResolvedValue(state('ONLY_ME'));
    renderWithProviders(<ItemPrivacyControl entityType="LOAN" entityId="l1" />);
    await waitFor(() => expect(radio(/^family$/i).getAttribute('aria-checked')).toBe('true'));
    fireEvent.click(radio(/only me/i));
    await waitFor(() => expect(itemSharesApi.set).toHaveBeenCalledWith('LOAN', 'l1', 'ONLY_ME', undefined));
  });

  it('Specific people: lists only other ACTIVE members, needs a pick, then saves the chosen ids', async () => {
    vi.mocked(familiesApi.list).mockResolvedValue([family]);
    vi.mocked(itemSharesApi.get).mockResolvedValue(state('FAMILY'));
    vi.mocked(itemSharesApi.set).mockResolvedValue(state('SPECIFIC', ['u-ravi']));
    renderWithProviders(<ItemPrivacyControl entityType="LOAN" entityId="l1" />);
    await waitFor(() => expect(radio(/specific people/i)).toBeTruthy());
    fireEvent.click(radio(/specific people/i));
    expect(await screen.findByLabelText('Ravi')).toBeTruthy();
    expect(screen.getByLabelText('Asha')).toBeTruthy();
    expect(screen.queryByLabelText('Me')).toBeNull(); // not yourself
    expect(screen.queryByLabelText('Gone')).toBeNull(); // not someone who left
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true); // an empty list is refused client-side too
    fireEvent.click(screen.getByLabelText('Ravi'));
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(itemSharesApi.set).toHaveBeenCalledWith('LOAN', 'l1', 'SPECIFIC', ['u-ravi']));
  });

  it('shows who a Specific item is shared with', async () => {
    vi.mocked(familiesApi.list).mockResolvedValue([family]);
    vi.mocked(itemSharesApi.get).mockResolvedValue(state('SPECIFIC', ['u-asha', 'u-ravi']));
    renderWithProviders(<ItemPrivacyControl entityType="LOAN" entityId="l1" />);
    expect(await screen.findByText(/Shared with Asha, Ravi/)).toBeTruthy();
    expect(radio(/specific people/i).getAttribute('aria-checked')).toBe('true');
  });

  it('a refusal (plan) shows the server message and leaves the choice unchanged', async () => {
    vi.mocked(familiesApi.list).mockResolvedValue([family]);
    vi.mocked(itemSharesApi.get).mockResolvedValue(state('FAMILY'));
    vi.mocked(itemSharesApi.set).mockRejectedValue(new Error('Keeping an item private from your family needs the PRO_ADVISOR plan'));
    renderWithProviders(<ItemPrivacyControl entityType="LOAN" entityId="l1" />);
    await waitFor(() => expect(radio(/^family$/i).getAttribute('aria-checked')).toBe('true'));
    fireEvent.click(radio(/only me/i));
    await waitFor(() => expect(toastMock.error).toHaveBeenCalled());
    expect(String(toastMock.error.mock.calls[0]![0])).toMatch(/PRO_ADVISOR/);
    expect(radio(/^family$/i).getAttribute('aria-checked')).toBe('true');
  });
});
