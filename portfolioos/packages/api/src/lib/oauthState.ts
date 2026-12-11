import crypto from 'node:crypto';
import { Redis } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from './logger.js';

/**
 * Single-use CSRF state for OAuth flows that link a third-party account to
 * the signed-in user.
 *
 * Without this, the callback has no way to tell "the user I am about to link
 * this account to is the user who started the flow". An attacker completes
 * consent with their OWN third-party account, captures the resulting code or
 * request token, and gets a logged-in victim to open the callback URL. The
 * victim's browser posts it under the victim's session and the ATTACKER's
 * mailbox or broker account is bound to the VICTIM's account — after which
 * every scheduled sync pulls attacker-authored data into the victim's books.
 *
 * ingestion/fno/brokerOauth already did this correctly against a DB column. This
 * module is the equivalent for the flows that had no state at all (Gmail,
 * and the older Kite path in connectors.controller), kept in Redis because
 * these have no natural row to hang it on.
 */

const TTL_SECONDS = 10 * 60;

export type OAuthPurpose = 'gmail' | 'kite' | 'broker_pending';

/** Fallback when Redis is unreachable — dev convenience, same semantics. */
const memory = new Map<string, { value: string; expiresAt: number }>();

let redis: Redis | null = null;
/**
 * The Redis client, but only when its connection is actually ready.
 *
 * While Redis is connecting or down, callers get null and use the in-memory
 * store immediately. Queueing instead makes each command wait out a full
 * reconnect back-off before failing, which turned a Redis blip into Gmail and
 * Kite connect requests that hung for seconds. consumeOAuthState checks
 * memory after a Redis miss, so a state issued during a blip still validates
 * once Redis is back.
 */
function client(): Redis | null {
  if (!redis) {
    try {
      redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
      redis.on('error', (err: Error) => logger.warn({ err }, 'oauthState.redis.error'));
    } catch (err) {
      logger.warn({ err }, 'oauthState.redis.unavailable — using in-memory store');
      return null;
    }
  }
  return redis.status === 'ready' ? redis : null;
}

function key(purpose: OAuthPurpose, state: string): string {
  return `oauth:state:${purpose}:${state}`;
}

export async function issueOAuthState(userId: string, purpose: OAuthPurpose): Promise<string> {
  const state = crypto.randomBytes(32).toString('hex');
  await putOAuthValue(purpose, state, userId);
  return state;
}

/**
 * Stores a short-lived value under a caller-chosen state. Same Redis-or-memory
 * semantics as issueOAuthState; used to park a broker's authorisation code
 * until the signed-in user's own session claims it.
 */
export async function putOAuthValue(
  purpose: OAuthPurpose,
  state: string,
  value: string,
  ttlSeconds: number = TTL_SECONDS,
): Promise<void> {
  const c = client();
  if (c) {
    try {
      await c.set(key(purpose, state), value, 'EX', ttlSeconds);
      return;
    } catch (err) {
      logger.warn({ err }, 'oauthState.set failed — falling back to memory');
    }
  }
  memory.set(key(purpose, state), { value, expiresAt: Date.now() + ttlSeconds * 1000 });
}

/**
 * Returns the userId that started the flow, or null if the state is unknown,
 * expired or already used. Single-use: a replayed state never validates twice.
 */
export async function consumeOAuthState(
  state: string,
  purpose: OAuthPurpose,
): Promise<string | null> {
  if (!state) return null;
  const k = key(purpose, state);
  const c = client();
  if (c) {
    try {
      const value = await c.get(k);
      if (value) {
        await c.del(k);
        return value;
      }
    } catch (err) {
      logger.warn({ err }, 'oauthState.get failed — falling back to memory');
    }
  }
  const entry = memory.get(k);
  if (!entry) return null;
  memory.delete(k);
  if (entry.expiresAt < Date.now()) return null;
  return entry.value;
}
