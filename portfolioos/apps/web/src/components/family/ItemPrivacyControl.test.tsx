// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from '@/pages/split/testUtils';
import { itemSharesApi } from '@/api/itemShares.api';
import { familiesApi } from '@/api/family/families.api';
import { ItemPrivacyControl } from './ItemPrivacyControl';

vi.mock('@/api/itemShares.api', () => ({ itemSharesApi: { get: vi.fn(), set: vi.fn() } }));
vi.mock('@/api/family/families.api', () => ({ familiesApi: { list: vi.fn() } }));
const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('react-hot-toast', () => ({ default: toastMock }));

const family = { id: 'f1', name: 'Fam', description: null, role: 'CONTRIBUTOR', status: 'ACTIVE', joinedAt: '', seats: null } as never;
const state = (audience: 'FAMILY' | 'ONLY_ME') => ({ entityType: 'LOAN' as const, entityId: 'l1', audience });
const radio = (name: RegExp) => screen.getByRole('radio', { name });

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('ItemPrivacyControl', () => {
  it('renders nothing for someone who is not in a family', async () => {
    vi.mocked(familiesApi.list).mockResolvedValue([]);
    const { container } = renderWithProviders(<ItemPrivacyControl entityType="LOAN" entityId="l1" />);
    await waitFor(() => expect(familiesApi.list).toHaveBeenCalled());
    expect(container.textContent).toBe('');
    expect(itemSharesApi.get).not.toHaveBeenCalled();
  });

  it('shows the saved audience and saves a change to Only me', async () => {
    vi.mocked(familiesApi.list).mockResolvedValue([family]);
    vi.mocked(itemSharesApi.get).mockResolvedValue(state('FAMILY'));
    vi.mocked(itemSharesApi.set).mockResolvedValue(state('ONLY_ME'));
    renderWithProviders(<ItemPrivacyControl entityType="LOAN" entityId="l1" />);
    await waitFor(() => expect(radio(/family/i).getAttribute('aria-checked')).toBe('true'));
    fireEvent.click(radio(/only me/i));
    await waitFor(() => expect(itemSharesApi.set).toHaveBeenCalledWith('LOAN', 'l1', 'ONLY_ME'));
    await waitFor(() => expect(radio(/only me/i).getAttribute('aria-checked')).toBe('true'));
  });

  it('a refusal (plan) shows the server message and leaves the choice unchanged', async () => {
    vi.mocked(familiesApi.list).mockResolvedValue([family]);
    vi.mocked(itemSharesApi.get).mockResolvedValue(state('FAMILY'));
    vi.mocked(itemSharesApi.set).mockRejectedValue(new Error('Keeping an item private from your family needs the PRO_ADVISOR plan'));
    renderWithProviders(<ItemPrivacyControl entityType="LOAN" entityId="l1" />);
    await waitFor(() => expect(radio(/family/i).getAttribute('aria-checked')).toBe('true'));
    fireEvent.click(radio(/only me/i));
    await waitFor(() => expect(toastMock.error).toHaveBeenCalled());
    expect(String(toastMock.error.mock.calls[0]![0])).toMatch(/PRO_ADVISOR/);
    expect(radio(/family/i).getAttribute('aria-checked')).toBe('true');
  });
});
