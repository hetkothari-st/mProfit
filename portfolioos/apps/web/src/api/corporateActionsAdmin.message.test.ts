import { describe, it, expect } from 'vitest';
import { corporateActionResultMessage } from './corporateActionsAdmin.api';

const base = { corporateActionId: 'c', symbol: 'TESTX', type: 'SPLIT' as const, exDate: '2025-06-16', ratio: '2' };

describe('corporateActionResultMessage', () => {
  it('says units changed, and how many holdings, when something was booked', () => {
    const m = corporateActionResultMessage({ ...base, created: true, portfoliosApplied: 2, transactionsBooked: 2 }, true);
    expect(m).toBe('TESTX split saved (ratio 2). Units changed in 2 holdings.');
  });

  it('never says "applied" when nothing was booked, and says why', () => {
    // The feed had already stored it and the only holding was bought after the ex-date.
    const m = corporateActionResultMessage({ ...base, created: false, portfoliosApplied: 1, transactionsBooked: 0 }, true);
    expect(m).toContain('already stored');
    expect(m).toContain('No holdings changed');
    expect(m).toMatch(/bought on or after the ex-date/i);
    expect(m).not.toMatch(/applied to 1 portfolio/i);
  });

  it('says nobody holds the stock when there is no holder', () => {
    const m = corporateActionResultMessage({ ...base, created: true, portfoliosApplied: 0, transactionsBooked: 0 }, true);
    expect(m).toContain('saved');
    expect(m).toMatch(/nobody holds it/i);
  });

  it('says the nightly job will apply it when apply-now was off', () => {
    const m = corporateActionResultMessage({ ...base, created: true, portfoliosApplied: 0, transactionsBooked: 0 }, false);
    expect(m).toBe('TESTX split saved (ratio 2). The nightly job will apply it to holdings.');
  });

  it('says singular for one holding', () => {
    const m = corporateActionResultMessage({ ...base, type: 'BONUS', created: true, portfoliosApplied: 1, transactionsBooked: 1 }, true);
    expect(m).toBe('TESTX bonus saved (ratio 2). Units changed in 1 holding.');
  });
});
