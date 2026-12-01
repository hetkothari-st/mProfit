// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PersonalInflationSummary } from '@everypaisa/shared';
import { BankSpendingCard } from './BankSpendingCard';

vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));
vi.mock('@/api/personalInflation.api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/personalInflation.api')>();
  return {
    ...actual,
    personalInflationApi: {
      ...actual.personalInflationApi,
      uncategorisedPayees: vi.fn().mockResolvedValue([
        { payeeKey: 'big bazaar', label: 'Big Bazaar', count: 4, total: '12000' },
      ]),
    },
  };
});

const consent = {
  given: false, givenAt: null, askNow: true, version: 'v1', grievanceContact: 'A Officer, a@x.in', aiZeroRetention: true,
};

function summary(over: Partial<PersonalInflationSummary>): PersonalInflationSummary {
  return { bank: null, spendingConsent: consent, ...over } as unknown as PersonalInflationSummary;
}

function renderCard(data: PersonalInflationSummary) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <BankSpendingCard data={data} />
    </QueryClientProvider>,
  );
}

afterEach(cleanup);

describe('BankSpendingCard', () => {
  it('keeps every part of the consent notice and the agree controls', () => {
    renderCard(summary({}));
    expect(screen.getByText('Use your bank spending to work out your own inflation')).toBeTruthy();
    for (const t of ['What we use:', 'What we keep:', 'Automated reading:', 'Your choices:']) {
      expect(screen.getByText(t)).toBeTruthy();
    }
    expect(screen.getByText(/The provider does not keep or train on this data/)).toBeTruthy();
    expect(screen.getByText(/A Officer, a@x.in/)).toBeTruthy();
    expect(screen.getByText(/I agree to EveryPaisa using my bank alert emails/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Agree and continue/ })).toBeTruthy();
  });

  it('shows categories, rates, shares, notes, payee prompt and the turn-off link when ready', async () => {
    renderCard(summary({
      spendingConsent: { ...consent, given: true, givenAt: '2026-11-07T00:00:00.000Z' },
      bank: {
        state: 'ready', confidence: '0.9100', minConfidence: '0.8000', monthsOfHistory: 11, windowMonths: 12,
        categorisedShare: '0.95', accountCoverage: '1', cardBillsCounted: true, cashHeavy: true,
        categories: [
          { category: 'rent', divisionCode: '04', annualAmount: '120000', share: '0.6', cpiRate: '0.04', ownRate: '0.07', rate: '0.07', method: 'own_price' },
        ],
        stepChanges: [{ seriesId: 's1', payeeKey: 'dps school', category: 'education', rate: '0.4' }],
        bankRate: '0.07',
      } as never,
    }));
    expect(screen.getByText('From your bank spending')).toBeTruthy();
    expect(screen.getByText('60% of spending')).toBeTruthy();
    expect(screen.getByText(/Confidence/)).toBeTruthy();
    expect(screen.getByText(/A lot of your spending is cash/)).toBeTruthy();
    expect(screen.getByText(/Card bills count/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Yes, I moved or changed' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'No, the price went up' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Turn off' })).toBeTruthy();
    expect(await screen.findByText('Help sort these payees')).toBeTruthy();
    expect(screen.getByText('Big Bazaar')).toBeTruthy();
  });

  it('lists what is still missing while building', () => {
    renderCard(summary({
      spendingConsent: { ...consent, given: true, givenAt: '2026-11-07T00:00:00.000Z' },
      bank: {
        state: 'building', confidence: '0.2000', minConfidence: '0.8000', monthsOfHistory: 2, windowMonths: 12,
        categorisedShare: '0.5', accountCoverage: '0', cardBillsCounted: false, cashHeavy: false,
        categories: [], stepChanges: [], bankRate: null,
      } as never,
    }));
    expect(screen.getByText('Building your picture')).toBeTruthy();
    expect(screen.getByText('2 of 12 months of spending')).toBeTruthy();
    expect(screen.getByText('50% of spending sorted into categories')).toBeTruthy();
    expect(screen.getByText(/No salary credits seen yet/)).toBeTruthy();
  });
});
