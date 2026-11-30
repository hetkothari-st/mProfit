// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/api/ca.api', async (orig) => ({
  ...(await orig<typeof import('@/api/ca.api')>()),
  caApi: { listClients: vi.fn().mockResolvedValue([]) },
}));
vi.mock('@/api/caInvoice.api', () => ({ caInvoiceApi: { defaults: vi.fn(), create: vi.fn() } }));

import { NewInvoiceDialog } from './NewInvoiceDialog';

afterEach(() => cleanup());

const profile = { userId: 'u', firmName: 'Iyer & Co.', address: 'Pune', stateCode: '27', gstin: '27AAPFU0939F1ZV', invoicePrefix: 'IC', paymentNote: null };

describe('NewInvoiceDialog on a phone', () => {
  it('gives the line description its own full-width row, instead of squeezing it to nothing', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <NewInvoiceDialog open onOpenChange={() => {}} profile={profile} />
      </QueryClientProvider>,
    );
    const description = screen.getByRole('textbox', { name: /line 1 description/i });
    const row = description.parentElement!;
    // With the five fixed-width columns the description collapsed to 0px at 375px.
    expect(row.className).toContain('grid-cols-2');
    expect(row.className).toContain('sm:grid-cols-[1fr_80px_110px_70px_auto]');
    expect(description.className).toContain('col-span-2');
    expect(description.className).toContain('sm:col-span-1');
  });
});
