import { formatINR } from '@everypaisa/shared';
import { renderInviteShell } from '../notifications/caInviteEmail.template.js';
import type { WeekSummary } from './weeklyDigest.compute.js';

const inr = (v: { toString(): string }, sign = false): string => formatINR(v.toString(), { compact: true, showSign: sign });

export interface WeeklyDigestEmailInput { summary: WeekSummary; upcomingAlerts: string[]; unreadAlerts: number; url: string }

export function renderWeeklyWealthEmail(i: WeeklyDigestEmailInput): { html: string; text: string; subject: string } {
  const s = i.summary;
  const dir = s.change.isZero() ? 'flat' : s.change.gt(0) ? 'up' : 'down';
  const pct = s.changePct ? ` (${s.changePct.gt(0) ? '+' : ''}${s.changePct.toFixed(1)}%)` : '';
  const lines = [
    `Net worth ${inr(s.current)}, ${dir === 'flat' ? 'unchanged' : `${dir} ${inr(s.change.abs())}${pct}`} since last week.`,
  ];
  if (s.movers.length) {
    lines.push('', 'Biggest moves:');
    for (const m of s.movers) lines.push(`${m.label}: ${inr(m.change, true)}`);
  }
  if (i.upcomingAlerts.length) {
    lines.push('', 'Coming up this week:', ...i.upcomingAlerts.slice(0, 5));
  }
  if (i.unreadAlerts > 0) lines.push('', `${i.unreadAlerts} unread alert${i.unreadAlerts === 1 ? '' : 's'} waiting for you.`);
  if (s.estimated) lines.push('', 'Some prices were not fully up to date, so treat these figures as an estimate.');
  const rendered = renderInviteShell({
    title: 'Your week in wealth',
    heading: 'Your week in wealth',
    preheader: dir === 'flat' ? 'Your net worth was steady this week.' : `Your net worth is ${dir} this week.`,
    message: lines.join('\n'),
    acceptUrl: i.url,
    buttonLabel: 'Open EveryPaisa',
    closingHtml: 'You get this because you turned on the weekly summary. Turn it off any time in Settings, Notifications.',
    expiresOn: null,
  });
  return { ...rendered, subject: 'Your week in wealth' };
}
