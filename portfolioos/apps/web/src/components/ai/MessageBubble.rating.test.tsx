// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MessageBubble } from './MessageBubble';
import type { UiMessage } from '@/hooks/useAIAssistant';

afterEach(() => cleanup());

const base: UiMessage = {
  id: 'local_1',
  role: 'assistant',
  content: 'Your emergency fund covers about six months.',
  card: null,
  createdAt: '2026-12-03T06:00:00.000Z',
};

function show(message: UiMessage, onRate = vi.fn()) {
  render(
    <MemoryRouter>
      <MessageBubble message={message} onRate={onRate} />
    </MemoryRouter>,
  );
  return onRate;
}

describe('answer rating buttons', () => {
  it('rates up and down against the stored answer id', () => {
    const onRate = show({ ...base, serverId: 'srv_1' });
    fireEvent.click(screen.getByRole('button', { name: 'Helpful' }));
    fireEvent.click(screen.getByRole('button', { name: 'Not helpful' }));
    expect(onRate).toHaveBeenNthCalledWith(1, 'srv_1', 1);
    expect(onRate).toHaveBeenNthCalledWith(2, 'srv_1', -1);
  });

  it('clears the rating when the active thumb is pressed again', () => {
    const onRate = show({ ...base, serverId: 'srv_1', feedback: 1 });
    const up = screen.getByRole('button', { name: 'Helpful' });
    expect(up.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(up);
    expect(onRate).toHaveBeenCalledWith('srv_1', null);
  });

  it('shows no buttons before the answer is saved, while streaming, or when locked', () => {
    show({ ...base });
    expect(screen.queryByRole('button', { name: 'Helpful' })).toBeNull();
    cleanup();
    show({ ...base, serverId: 'srv_1', isStreaming: true });
    expect(screen.queryByRole('button', { name: 'Helpful' })).toBeNull();
    cleanup();
    show({ ...base, serverId: 'srv_1', locked: true });
    expect(screen.queryByRole('button', { name: 'Helpful' })).toBeNull();
  });

  it('shows none on a user message', () => {
    show({ ...base, role: 'user', serverId: undefined });
    expect(screen.queryByRole('button', { name: 'Helpful' })).toBeNull();
  });
});
