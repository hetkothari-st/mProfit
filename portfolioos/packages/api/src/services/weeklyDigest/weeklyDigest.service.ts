/** Weekly "Week in Wealth": email (and a figure-free web push) for users who opted in. */
import { prisma } from '../../lib/prisma.js';
import { runAsSystem, runAsUser } from '../../lib/requestContext.js';
import { logger } from '../../lib/logger.js';
import { env } from '../../config/env.js';
import { sendEmail } from '../notifications/email.service.js';
import { sendPushToUser } from '../notifications/webPush.service.js';
import { parseBreakdown, summariseWeek, type SnapshotInput } from './weeklyDigest.compute.js';
import { renderWeeklyWealthEmail } from './weeklyDigest.email.js';

const DAY_MS = 86_400_000;

export interface WeeklyDigestPrefs { weeklyDigest: boolean }

export async function getWeeklyDigestPref(userId: string): Promise<WeeklyDigestPrefs> {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { weeklyDigest: true } });
  return { weeklyDigest: u.weeklyDigest };
}

export async function setWeeklyDigestPref(userId: string, weeklyDigest: boolean): Promise<WeeklyDigestPrefs> {
  const u = await prisma.user.update({ where: { id: userId }, data: { weeklyDigest }, select: { weeklyDigest: true } });
  return { weeklyDigest: u.weeklyDigest };
}

function toInput(row: { netWorthAfterLiabilities: { toString(): string }; breakdownJson: unknown; dataQuality: string }): SnapshotInput {
  return { netWorthAfterLiabilities: row.netWorthAfterLiabilities.toString(), breakdown: parseBreakdown(row.breakdownJson), dataQuality: row.dataQuality };
}

/** Sends one user's digest. Returns false when there is nothing honest to say (no snapshot a week apart). */
export async function sendWeeklyDigestToUser(userId: string, email: string, now: Date = new Date()): Promise<boolean> {
  return runAsUser(userId, async () => {
    const latest = await prisma.netWorthSnapshot.findFirst({ where: { userId }, orderBy: { asOf: 'desc' } });
    if (!latest || now.getTime() - latest.asOf.getTime() > 3 * DAY_MS) return false; // stale: snapshot job is not running for them
    // Closest snapshot at or before 7 days earlier, but not older than 14 days.
    const target = new Date(latest.asOf.getTime() - 7 * DAY_MS);
    const prev = await prisma.netWorthSnapshot.findFirst({
      where: { userId, asOf: { lte: target, gte: new Date(target.getTime() - 7 * DAY_MS) } },
      orderBy: { asOf: 'desc' },
    });
    if (!prev) return false;
    const summary = summariseWeek(toInput(latest), toInput(prev));
    const weekAhead = new Date(now.getTime() + 7 * DAY_MS);
    const [upcoming, unreadAlerts] = await Promise.all([
      prisma.alert.findMany({
        where: { userId, isActive: true, triggerDate: { gte: now, lte: weekAhead } },
        orderBy: { triggerDate: 'asc' },
        take: 5,
        select: { title: true },
      }),
      prisma.alert.count({ where: { userId, isActive: true, isRead: false } }),
    ]);
    const mail = renderWeeklyWealthEmail({ summary, upcomingAlerts: upcoming.map((a) => a.title), unreadAlerts, url: `${env.FRONTEND_URL}/dashboard` });
    const r = await sendEmail({ to: email, subject: mail.subject, html: mail.html, text: mail.text });
    // Push never carries figures: lock screens are public.
    await sendPushToUser(userId, { title: 'Your week in wealth', body: 'Your weekly summary is ready.', url: '/dashboard', tag: 'weekly-digest' });
    return r.sent;
  });
}

export async function sendWeeklyDigests(now: Date = new Date()): Promise<{ emails: number; skipped: number }> {
  const users = await runAsSystem(() =>
    prisma.user.findMany({
      where: { weeklyDigest: true, isActive: true, deletionScheduledFor: null },
      select: { id: true, email: true },
    }),
  );
  let emails = 0;
  let skipped = 0;
  for (const u of users) {
    try {
      if (!u.email) { skipped++; continue; }
      if (await sendWeeklyDigestToUser(u.id, u.email, now)) emails++; else skipped++;
    } catch (err) {
      // Sanctioned catch: one user's failure must not stop the rest.
      logger.error({ err, userId: u.id }, '[weekly-digest] failed for user');
    }
  }
  return { emails, skipped };
}
