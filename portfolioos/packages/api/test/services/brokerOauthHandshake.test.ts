import { beforeEach, describe, expect, it, vi } from 'vitest';

// The broker callback is public, so it used to attach the broker session to
// whoever STARTED the login. An attacker could start a login on their own
// account, send the victim the broker link, and receive the victim's broker
// token. The callback now only parks the code behind a nonce that exists
// solely on the page the broker's browser lands on; the signed-in user's own
// session has to present it.

const store = new Map<string, string>();
vi.mock('../../src/lib/oauthState.js', () => ({
  putOAuthValue: vi.fn(async (purpose: string, state: string, value: string) => {
    store.set(`${purpose}:${state}`, value);
  }),
  consumeOAuthState: vi.fn(async (state: string, purpose: string) => {
    const k = `${purpose}:${state}`;
    const v = store.get(k) ?? null;
    store.delete(k);
    return v;
  }),
}));

const credFind = vi.fn();
const credUpdate = vi.fn();
vi.mock('../../src/lib/prisma.js', () => ({
  prisma: { brokerCredential: { findFirst: credFind, update: credUpdate } },
}));

const exchange = vi.fn();
vi.mock('../../src/ingestion/fno/brokerOauth/kite.oauth.js', () => ({
  buildKiteLoginUrl: vi.fn(),
  exchangeKiteRequestToken: exchange,
}));
vi.mock('../../src/ingestion/fno/brokerOauth/upstox.oauth.js', () => ({
  buildUpstoxLoginUrl: vi.fn(),
  exchangeUpstoxAuthCode: vi.fn(),
  refreshUpstoxToken: vi.fn(),
}));
vi.mock('../../src/ingestion/fno/brokerOauth/angel.oauth.js', () => ({
  angelLoginWithTotp: vi.fn(),
  refreshAngelSession: vi.fn(),
  generateTotp: vi.fn(),
}));

const { handleBrokerCallback, completeBrokerOauth } = await import(
  '../../src/ingestion/fno/brokerOauth/index.js'
);
const { encryptSecret } = await import('../../src/lib/secrets.js');

const STATE = 'a1'.repeat(24);
const ATTACKER = 'user-attacker';
const VICTIM = 'user-victim';

function credFor(userId: string) {
  return {
    id: `cred-${userId}`,
    userId,
    brokerId: 'zerodha',
    apiKey: encryptSecret('key'),
    apiSecret: encryptSecret('secret'),
    redirectUri: null,
    loginState: STATE,
    loginStateExpiresAt: new Date(Date.now() + 60_000),
  };
}

beforeEach(() => {
  store.clear();
  credFind.mockReset().mockImplementation(async ({ where }: { where: { userId: string } }) =>
    where.userId === ATTACKER ? credFor(ATTACKER) : null,
  );
  credUpdate.mockReset().mockResolvedValue({});
  exchange.mockReset().mockResolvedValue({ accessToken: 'tok', expiresAt: new Date(Date.now() + 3600_000) });
});

describe('broker OAuth handshake', () => {
  it('does not bind a session at callback time', async () => {
    const r = await handleBrokerCallback({ brokerId: 'zerodha', state: STATE, requestToken: 'rt' });
    expect(r.nonce).toMatch(/^[0-9a-f]{48}$/);
    expect(exchange).not.toHaveBeenCalled();
    expect(credUpdate).not.toHaveBeenCalled();
  });

  it('lets the user who holds the nonce finish their own login', async () => {
    const { nonce } = await handleBrokerCallback({ brokerId: 'zerodha', state: STATE, requestToken: 'rt' });
    await completeBrokerOauth({ userId: ATTACKER, brokerId: 'zerodha', state: STATE, nonce });
    expect(exchange).toHaveBeenCalledWith(expect.objectContaining({ requestToken: 'rt' }));
    expect(credUpdate).toHaveBeenCalledTimes(1);
  });

  it('refuses the account that started the login when it lacks the nonce', async () => {
    await handleBrokerCallback({ brokerId: 'zerodha', state: STATE, requestToken: 'rt' });
    await expect(
      completeBrokerOauth({ userId: ATTACKER, brokerId: 'zerodha', state: STATE, nonce: 'f'.repeat(48) }),
    ).rejects.toThrow();
    expect(exchange).not.toHaveBeenCalled();
    expect(credUpdate).not.toHaveBeenCalled();
  });

  it('refuses another user presenting the state and nonce', async () => {
    const { nonce } = await handleBrokerCallback({ brokerId: 'zerodha', state: STATE, requestToken: 'rt' });
    await expect(
      completeBrokerOauth({ userId: VICTIM, brokerId: 'zerodha', state: STATE, nonce }),
    ).rejects.toThrow();
    expect(exchange).not.toHaveBeenCalled();
  });

  it('accepts a parked code only once', async () => {
    const { nonce } = await handleBrokerCallback({ brokerId: 'zerodha', state: STATE, requestToken: 'rt' });
    await completeBrokerOauth({ userId: ATTACKER, brokerId: 'zerodha', state: STATE, nonce });
    await expect(
      completeBrokerOauth({ userId: ATTACKER, brokerId: 'zerodha', state: STATE, nonce }),
    ).rejects.toThrow();
    expect(exchange).toHaveBeenCalledTimes(1);
  });

  it('rejects a malformed state at the callback', async () => {
    await expect(
      handleBrokerCallback({ brokerId: 'zerodha', state: 'short', requestToken: 'rt' }),
    ).rejects.toThrow();
  });
});
