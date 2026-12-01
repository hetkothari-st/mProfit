import cron from 'node-cron';
import pino from 'pino';
import { prisma } from '../lib/prisma.js';
import { runAsSystem, runAsUser } from '../lib/requestContext.js';
import { notifyPendingReceipts, PROMPTED_INCOME_TYPES } from '../services/income/incomeReceipts.service.js';

const logger = pino({ name: 'incomeReceiptJob' });

/**
 * Each morning: for everyone with an active salary or rent entry, create the
 * month's "did it arrive?" prompt if its pay day has passed, then send the
 * in-app alert and the push. Users are listed under runAsSystem; each one's
 * work runs under runAsUser so row-level security applies. One user's failure
 * is logged and the rest still run.
 */
export async function runIncomeReceiptJob(): Promise<void> {
  let userIds: string[];
  try {
    userIds = await runAsSystem(async () =>
      (
        await prisma.income.findMany({
          where: { isActive: true, type: { in: [...PROMPTED_INCOME_TYPES] } },
          select: { userId: true },
          distinct: ['userId'],
        })
      ).map((r) => r.userId),
    );
  } catch (err) {
    logger.error({ err }, '[incomeReceipts] failed to list users');
    return;
  }
  let failed = 0;
  let notified = 0;
  for (const userId of userIds) {
    try {
      notified += await runAsUser(userId, () => notifyPendingReceipts(userId));
    } catch (err) {
      failed++;
      logger.error({ err, userId }, '[incomeReceipts] failed for user');
    }
  }
  logger.info({ users: userIds.length, notified, failed }, '[incomeReceipts] daily run complete');
}

export function startIncomeReceiptJob(): void {
  if (process.env.ENABLE_ALERT_CRONS === 'false') return;
  // 09:00 IST: a salary day's notification lands in the morning.
  cron.schedule('0 9 * * *', () => void runIncomeReceiptJob(), { timezone: 'Asia/Kolkata' });
  logger.info('[incomeReceiptJob] scheduled daily at 09:00 IST');
}
