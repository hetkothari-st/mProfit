import { describe, it, expect, vi, beforeEach } from 'vitest';

const updateMany = vi.fn();
vi.mock('../../src/lib/prisma.js', () => ({ prisma: { aiConversation: { updateMany } } }));

const { setMessageFeedback, FEEDBACK_NOTE_MAX } = await import('../../src/ai/conversationStore.js');

beforeEach(() => updateMany.mockReset());

describe('setMessageFeedback', () => {
  it('only touches the caller’s own, unlocked assistant answers', async () => {
    updateMany.mockResolvedValue({ count: 1 });
    await setMessageFeedback('u1', 'm1', 1, null);
    expect(updateMany.mock.calls[0]![0].where).toEqual({ id: 'm1', userId: 'u1', role: 'ASSISTANT', locked: false });
  });

  it('returns false when nothing matched (wrong id, another user’s, a user message)', async () => {
    updateMany.mockResolvedValue({ count: 0 });
    expect(await setMessageFeedback('u1', 'nope', -1, null)).toBe(false);
  });

  it('stores the rating, a trimmed capped note and a timestamp', async () => {
    updateMany.mockResolvedValue({ count: 1 });
    await setMessageFeedback('u1', 'm1', -1, `  ${'x'.repeat(FEEDBACK_NOTE_MAX + 50)}  `);
    const data = updateMany.mock.calls[0]![0].data;
    expect(data.feedbackRating).toBe(-1);
    expect(data.feedbackNote).toHaveLength(FEEDBACK_NOTE_MAX);
    expect(data.feedbackAt).toBeInstanceOf(Date);
  });

  it('clears the rating, note and time together on null', async () => {
    updateMany.mockResolvedValue({ count: 1 });
    await setMessageFeedback('u1', 'm1', null, 'ignored');
    expect(updateMany.mock.calls[0]![0].data).toEqual({ feedbackRating: null, feedbackNote: null, feedbackAt: null });
  });
});
