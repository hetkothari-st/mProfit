// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({
  listMemories: vi.fn(),
  deleteMemory: vi.fn(),
  clearMemories: vi.fn(),
}));
vi.mock('@/api/aiAssistant.api', () => ({ aiAssistantApi: api }));

import { MemoryDialog } from './MemoryDialog';

const items = [
  { id: 'a', kind: 'PREFERENCE', text: 'No crypto', updatedAt: '2026-12-03T00:00:00Z' },
  { id: 'b', kind: 'GOAL', text: 'Retire at 55', updatedAt: '2026-12-02T00:00:00Z' },
];

beforeEach(() => {
  api.listMemories.mockReset().mockResolvedValue(items);
  api.deleteMemory.mockReset().mockResolvedValue(undefined);
  api.clearMemories.mockReset().mockResolvedValue(undefined);
});
afterEach(() => cleanup());

describe('What I remember', () => {
  it('lists what is kept when opened', async () => {
    render(<MemoryDialog open onOpenChange={() => {}} />);
    expect(await screen.findByText('No crypto')).toBeTruthy();
    expect(screen.getByText('Retire at 55')).toBeTruthy();
  });

  it('does not load while closed', () => {
    render(<MemoryDialog open={false} onOpenChange={() => {}} />);
    expect(api.listMemories).not.toHaveBeenCalled();
  });

  it('deletes one item', async () => {
    render(<MemoryDialog open onOpenChange={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Forget: No crypto' }));
    await waitFor(() => expect(api.deleteMemory).toHaveBeenCalledWith('a'));
    expect(screen.queryByText('No crypto')).toBeNull();
    expect(screen.getByText('Retire at 55')).toBeTruthy();
  });

  it('puts the item back and says so when deleting fails', async () => {
    api.deleteMemory.mockRejectedValue(new Error('offline'));
    render(<MemoryDialog open onOpenChange={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Forget: No crypto' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('No crypto')).toBeTruthy();
  });

  it('clears everything', async () => {
    render(<MemoryDialog open onOpenChange={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Forget everything' }));
    await waitFor(() => expect(api.clearMemories).toHaveBeenCalled());
    expect(await screen.findByText(/Nothing yet/)).toBeTruthy();
  });
});
