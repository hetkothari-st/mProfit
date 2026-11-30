import {
  Bike,
  Briefcase,
  Car,
  Flame,
  Gem,
  GraduationCap,
  HeartPulse,
  Home,
  Palmtree,
  PiggyBank,
  Plane,
  ShieldCheck,
  Smartphone,
  Sprout,
  Target,
  type LucideIcon,
} from 'lucide-react';
import type { GoalCategory } from '@/api/goals.api';

/** One symbol and tint per kind of goal, so a list of goals reads at a glance. */
const CATEGORY_VISUAL: Record<GoalCategory, { Icon: LucideIcon; tint: string }> = {
  RETIREMENT: { Icon: Palmtree, tint: 'bg-amber-500/10 text-amber-600 dark:text-amber-400' },
  CHILD_EDUCATION: { Icon: GraduationCap, tint: 'bg-violet-500/10 text-violet-600 dark:text-violet-400' },
  HOME_PURCHASE: { Icon: Home, tint: 'bg-sky-500/10 text-sky-600 dark:text-sky-400' },
  EMERGENCY_FUND: { Icon: ShieldCheck, tint: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' },
  FIRE_CORPUS: { Icon: Flame, tint: 'bg-orange-500/10 text-orange-600 dark:text-orange-400' },
  VEHICLE_PURCHASE: { Icon: Car, tint: 'bg-blue-500/10 text-blue-600 dark:text-blue-400' },
  HEALTHCARE: { Icon: HeartPulse, tint: 'bg-rose-500/10 text-rose-600 dark:text-rose-400' },
  TRAVEL: { Icon: Plane, tint: 'bg-cyan-500/10 text-cyan-600 dark:text-cyan-400' },
  WEALTH_BUILDING: { Icon: Sprout, tint: 'bg-lime-500/10 text-lime-600 dark:text-lime-400' },
  CUSTOM: { Icon: Target, tint: 'bg-slate-500/10 text-slate-600 dark:text-slate-300' },
};

/** A custom goal has no kind to draw from, so its name decides ("Wedding", "New bike"). */
const NAME_HINTS: Array<{ re: RegExp; Icon: LucideIcon; tint: string }> = [
  { re: /wedding|marriage|ring|jewel/i, Icon: Gem, tint: 'bg-pink-500/10 text-pink-600 dark:text-pink-400' },
  { re: /bike|scooter|cycle/i, Icon: Bike, tint: 'bg-blue-500/10 text-blue-600 dark:text-blue-400' },
  { re: /car\b|vehicle|suv/i, Icon: Car, tint: 'bg-blue-500/10 text-blue-600 dark:text-blue-400' },
  { re: /phone|laptop|gadget|iphone/i, Icon: Smartphone, tint: 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400' },
  { re: /business|startup|shop/i, Icon: Briefcase, tint: 'bg-stone-500/10 text-stone-600 dark:text-stone-300' },
  { re: /house|flat|home|apartment/i, Icon: Home, tint: 'bg-sky-500/10 text-sky-600 dark:text-sky-400' },
  { re: /trip|travel|vacation|holiday|tour/i, Icon: Plane, tint: 'bg-cyan-500/10 text-cyan-600 dark:text-cyan-400' },
  { re: /school|college|degree|education|mba|course/i, Icon: GraduationCap, tint: 'bg-violet-500/10 text-violet-600 dark:text-violet-400' },
  { re: /saving|savings|fund|corpus/i, Icon: PiggyBank, tint: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' },
];

export function goalVisual(category: GoalCategory, name: string): { Icon: LucideIcon; tint: string } {
  if (category === 'CUSTOM' || category === 'WEALTH_BUILDING') {
    const hit = NAME_HINTS.find((h) => h.re.test(name));
    if (hit) return hit;
  }
  return CATEGORY_VISUAL[category];
}
