/**
 * Web push: store a browser's subscription and send it notifications.
 *
 * Switched off (every function a no-op, `publicKey()` null) until
 * VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are set, so the app runs the same
 * without them; the in-app popup and alert carry the prompt either way.
 * `web-push` is the reference implementation of the Web Push protocol, so
 * there is no cheaper hand-rolled option worth the risk.
 */

// web-push 4 is ESM with named exports only: a default import crashes the
// compiled server at boot (vitest hides it), so import the names.
import { setVapidDetails, sendNotification } from 'web-push';
import pino from 'pino';
import { prisma } from '../../lib/prisma.js';
import { env } from '../../config/env.js';

const logger = pino({ name: 'webPush' });

let configured: boolean | null = null;

function configure(): boolean {
  if (configured !== null) return configured;
  if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) {
    setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
    configured = true;
  } else {
    configured = false;
  }
  return configured;
}

export function pushPublicKey(): string | null {
  return configure() ? (env.VAPID_PUBLIC_KEY ?? null) : null;
}

export interface PushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export async function savePushSubscription(
  userId: string,
  sub: PushSubscriptionInput,
  userAgent: string | null,
): Promise<void> {
  await prisma.pushSubscription.upsert({
    where: { endpoint: sub.endpoint },
    update: { userId, p256dh: sub.keys.p256dh, auth: sub.keys.auth, userAgent },
    create: { userId, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth, userAgent },
  });
}

export async function removePushSubscription(userId: string, endpoint: string): Promise<void> {
  await prisma.pushSubscription.deleteMany({ where: { userId, endpoint } });
}

export async function countPushSubscriptions(userId: string): Promise<number> {
  return prisma.pushSubscription.count({ where: { userId } });
}

export interface PushPayload {
  title: string;
  body: string;
  /** Path the notification opens. */
  url: string;
  /** Same tag replaces an earlier notification instead of stacking. */
  tag?: string;
}

/**
 * Send to every device the user subscribed. A subscription the push service
 * reports gone (404/410) is deleted; any other failure is logged and the rest
 * still get theirs. Returns how many devices accepted it.
 */
export async function sendPushToUser(userId: string, payload: PushPayload): Promise<number> {
  if (!configure()) return 0;
  const subs = await prisma.pushSubscription.findMany({ where: { userId } });
  let sent = 0;
  for (const s of subs) {
    try {
      await sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(payload),
        { TTL: 60 * 60 * 24 },
      );
      sent++;
      await prisma.pushSubscription.update({ where: { id: s.id }, data: { lastUsedAt: new Date() } });
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) {
        await prisma.pushSubscription.delete({ where: { id: s.id } });
      } else {
        logger.warn({ err, userId, subscriptionId: s.id }, 'push send failed');
      }
    }
  }
  return sent;
}
