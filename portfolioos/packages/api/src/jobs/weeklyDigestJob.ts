import cron from 'node-cron';
import { logger } from '../lib/logger.js';
import { sendWeeklyDigests } from '../services/weeklyDigest/weeklyDigest.service.js';

let running = false;

async function run(): Promise<void> {
  if (running) { logger.warn('[weekly-digest.cron] still running, skipping'); return; }
  running = true;
  try {
    logger.info({ out: await sendWeeklyDigests() }, '[weekly-digest.cron] done');
  } catch (err) {
    // Cron entrypoint: nothing upstream to rethrow to; next week retries.
    logger.error({ err }, '[weekly-digest.cron] failed');
  } finally { running = false; }
}

/** Sundays 19:00 IST, well after the 23:30 snapshot of the previous night. ENABLE_WEEKLY_DIGEST_CRON=false disables it. */
export function startWeeklyDigestJob(): void {
  if (process.env.ENABLE_WEEKLY_DIGEST_CRON === 'false') return;
  cron.schedule('0 19 * * 0', () => void run(), { timezone: 'Asia/Kolkata' });
  logger.info('[weekly-digest.cron] scheduled (Sun 19:00 IST)');
}
