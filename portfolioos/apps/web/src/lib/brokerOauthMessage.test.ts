import { describe, expect, it } from 'vitest';
import { readBrokerOauthMessage } from './brokerOauthMessage';

const API = 'https://api.example.test';
const popup = {} as Window;
const other = {} as Window;
const good = { type: 'broker_oauth_result', payload: { ok: true, brokerId: 'zerodha' } };

describe('readBrokerOauthMessage', () => {
  it('accepts the result from our popup on the API origin', () => {
    expect(readBrokerOauthMessage({ origin: API, source: popup, data: good }, popup, API)).toEqual({
      ok: true,
      brokerId: 'zerodha',
      error: undefined,
    });
  });

  it('passes through the pending-login nonce for the signed-in app to complete', () => {
    const pending = {
      type: 'broker_oauth_result',
      payload: { ok: true, brokerId: 'zerodha', pending: true, state: 'a'.repeat(48), nonce: 'b'.repeat(48) },
    };
    const r = readBrokerOauthMessage({ origin: API, source: popup, data: pending }, popup, API);
    expect(r).toMatchObject({ ok: true, pending: true, state: 'a'.repeat(48), nonce: 'b'.repeat(48) });
  });

  it('ignores a message from any other origin', () => {
    expect(
      readBrokerOauthMessage({ origin: 'https://evil.test', source: popup, data: good }, popup, API),
    ).toBeNull();
  });

  it('ignores a message from a window that is not our popup', () => {
    expect(readBrokerOauthMessage({ origin: API, source: other, data: good }, popup, API)).toBeNull();
    expect(readBrokerOauthMessage({ origin: API, source: popup, data: good }, null, API)).toBeNull();
  });

  it('ignores other message types and coerces a truthy non-boolean ok to false', () => {
    expect(
      readBrokerOauthMessage({ origin: API, source: popup, data: { type: 'x' } }, popup, API),
    ).toBeNull();
    expect(
      readBrokerOauthMessage(
        { origin: API, source: popup, data: { type: 'broker_oauth_result', payload: { ok: 'yes' } } },
        popup,
        API,
      )?.ok,
    ).toBe(false);
  });
});
