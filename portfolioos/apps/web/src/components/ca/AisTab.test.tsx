// @vitest-environment jsdom
// Synthetic data only: no real AIS was available (see the API parser tests).
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AisDetail } from '@/api/caAis.api';

const list = vi.fn();
const get = vi.fn();
const upload = vi.fn();
vi.mock('@/api/caAis.api', () => ({
  caAisApi: {
    list: (...a: unknown[]) => list(...a),
    get: (...a: unknown[]) => get(...a),
    upload: (...a: unknown[]) => upload(...a),
    remove: vi.fn(),
  },
}));

import { AisTab } from './AisTab';

const detail: AisDetail = {
  id: 's1',
  financialYear: '2025-26',
  fileName: 'ais.pdf',
  parserVersion: 'ais.pdf.v1',
  createdAt: '2026-11-30T00:00:00Z',
  parsed: {
    sections: { B1: 'PARSED', B2: 'PARSED', B3: 'EMPTY', B4: 'NOT_FOUND' },
    tds: [
      { code: 'TDS-194A', category: 'INTEREST', source: 'TESTBANK LIMITED', tan: 'ABCD12345E', mapped: true, amountPaid: '10000.00', taxDeducted: '1000.00', taxDeposited: '0.00', inactive: false, raw: '' },
      { code: 'TDS-194', category: 'DIVIDEND', source: null, tan: null, mapped: false, amountPaid: null, taxDeducted: null, taxDeposited: null, inactive: false, raw: 'garbled row text' },
    ],
    sft: [{ code: 'SFT-016(SB)', source: 'TESTBANK', amounts: ['9999.00'], raw: '' }],
    taxPayments: [],
    demandRefund: [],
    unmappedRows: 1,
    warnings: ['1 TDS/TCS row(s) could not be read with certainty and are left out of the totals. Check them against the PDF.'],
  },
  reconciliation: {
    lines: [{ head: 'INTEREST', aisAmount: '10000.00', booksAmount: '9000.00', difference: '1000.00', status: 'AIS_HIGHER' }],
    tdsIssues: [{ kind: 'DEPOSIT_SHORT', code: 'TDS-194A', source: 'TESTBANK LIMITED', taxDeducted: '1000.00', taxDeposited: '0.00' }],
    unmappedRows: 1,
    totals: { taxDeducted: '1000.00', taxDeposited: '0.00' },
  },
};

beforeEach(() => {
  list.mockReset().mockResolvedValue([{ id: 's1', financialYear: '2025-26', fileName: 'ais.pdf', parserVersion: 'ais.pdf.v1', createdAt: '', rows: 2, unreadRows: 1 }]);
  get.mockReset().mockResolvedValue(detail);
  upload.mockReset().mockResolvedValue({ id: 's1', duplicate: false });
});
afterEach(() => cleanup());

function renderTab(canUpload = true) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <AisTab clientId="c1" canUpload={canUpload} />
    </QueryClientProvider>,
  );
}

describe('AisTab', () => {
  it('always warns that the reader is unverified, and shows unread rows beside their text', async () => {
    renderTab();
    expect(await screen.findByRole('note')).toHaveProperty('textContent', expect.stringContaining('not yet been checked against real portal PDFs'));
    expect(screen.getAllByText(/could not be read with certainty/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/garbled row text/)).toBeTruthy();
  });

  it('shows the comparison, the deposit shortfall, and SFT as reference only', async () => {
    renderTab();
    expect(await screen.findByText(/AIS is higher: income may be missing/i)).toBeTruthy();
    expect(screen.getByText(/deducted .*1,000.* but deposited .*0/i)).toBeTruthy();
    expect(screen.getByText(/not income, shown for your reference only/i)).toBeTruthy();
    expect(screen.getByText(/Demand and refund: not found in the PDF/i)).toBeTruthy();
  });

  it('uploads the chosen PDF with the password and year', async () => {
    renderTab();
    await screen.findByRole('note');
    fireEvent.change(screen.getByLabelText(/PDF password/i), { target: { value: 'abcde1234f01011990' } });
    const file = new File(['%PDF'], 'ais.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText('AIS PDF file'), { target: { files: [file] } });
    await waitFor(() => expect(upload).toHaveBeenCalledWith('c1', { file, password: 'abcde1234f01011990', financialYear: undefined }));
  });

  it('hides the import controls from a CA without the imports right', async () => {
    renderTab(false);
    await screen.findByRole('note');
    expect(screen.queryByRole('button', { name: /import ais pdf/i })).toBeNull();
    expect(screen.getByText(/has not allowed you to upload/i)).toBeTruthy();
  });
});
