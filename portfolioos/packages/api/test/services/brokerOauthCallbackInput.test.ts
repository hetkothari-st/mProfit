import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';

const handle = vi.fn();
vi.mock('../../src/ingestion/fno/brokerOauth/index.js', () => ({
  setupBrokerCredential: vi.fn(),
  startBrokerOauth: vi.fn(),
  handleBrokerCallback: handle,
  completeBrokerOauth: vi.fn(),
  getBrokerStatus: vi.fn(),
  refreshSession: vi.fn(),
}));
vi.mock('../../src/lib/prisma.js', () => ({ prisma: {} }));

const { callback } = await import('../../src/controllers/brokerOauth.controller.js');

const STATE = 'ab'.repeat(24);

function run(brokerId: string, query: Record<string, string>) {
  let code = 200;
  let html = '';
  const res = {
    status(c: number) {
      code = c;
      return this;
    },
    send(b: string) {
      html = b;
      return this;
    },
  } as unknown as Response;
  const req = { params: { brokerId }, query } as unknown as Request;
  return callback(req, res).then(() => ({ code, html }));
}

beforeEach(() => {
  handle.mockReset().mockResolvedValue({ brokerId: 'zerodha', state: STATE, nonce: 'n'.repeat(48) });
});

describe('broker callback input validation', () => {
  it('parks a valid Kite callback', async () => {
    const r = await run('zerodha', { state: STATE, request_token: 'rt', status: 'success' });
    expect(r.code).toBe(200);
    expect(handle).toHaveBeenCalledWith({ brokerId: 'zerodha', state: STATE, credential: 'rt' });
  });

  it('parks a valid Upstox callback', async () => {
    await run('upstox', { state: STATE, code: 'c1' });
    expect(handle).toHaveBeenCalledWith({ brokerId: 'upstox', state: STATE, credential: 'c1' });
  });

  it('rejects a malformed state without touching the service', async () => {
    const r = await run('zerodha', { state: 'short', request_token: 'rt' });
    expect(r.code).toBe(400);
    expect(handle).not.toHaveBeenCalled();
  });

  it('rejects a missing login code', async () => {
    const r = await run('zerodha', { state: STATE });
    expect(r.code).toBe(400);
    expect(handle).not.toHaveBeenCalled();
  });

  it('rejects a broker that does not use the callback', async () => {
    const r = await run('angel', { state: STATE, code: 'c' });
    expect(r.code).toBe(400);
    expect(handle).not.toHaveBeenCalled();
  });

  it('rejects a failed Kite status', async () => {
    const r = await run('zerodha', { state: STATE, request_token: 'rt', status: 'error' });
    expect(r.code).toBe(400);
    expect(handle).not.toHaveBeenCalled();
  });
});
