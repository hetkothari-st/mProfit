import {
  Car,
  Coins,
  CreditCard,
  HandCoins,
  LineChart,
  PiggyBank,
  Shield,
  TrendingUp,
  Wallet,
  type LucideIcon,
} from 'lucide-react';

/**
 * What a new account can add during onboarding. Every item writes a real
 * record through an existing API, so the dashboard has numbers to show the
 * moment the flow ends.
 *
 * Property is deliberately absent: the dashboard's net worth reads rental
 * properties only, so a Real Estate entry made here would not show up there.
 */
export type OnboardingItemId =
  | 'mutualFunds'
  | 'stocks'
  | 'fixedDeposits'
  | 'retirement'
  | 'gold'
  | 'vehicles'
  | 'loans'
  | 'creditCards'
  | 'insurance';

export interface OnboardingItem {
  id: OnboardingItemId;
  label: string;
  /** Shown under the heading of this item's quick-add step. */
  prompt: string;
  icon: LucideIcon;
}

export const ONBOARDING_GROUPS: Array<{ heading: string; items: OnboardingItem[] }> = [
  {
    heading: 'Savings & investments',
    items: [
      {
        id: 'mutualFunds',
        label: 'Mutual funds',
        prompt: 'Add each fund with roughly how much you have invested.',
        icon: LineChart,
      },
      {
        id: 'stocks',
        label: 'Stocks',
        prompt: 'Add the shares you hold and your average buy price.',
        icon: TrendingUp,
      },
      {
        id: 'fixedDeposits',
        label: 'Fixed deposits',
        prompt: 'Add each FD with its amount and maturity date.',
        icon: PiggyBank,
      },
      {
        id: 'retirement',
        label: 'PPF / EPF / NPS',
        prompt: 'Enter the current balance of each account.',
        icon: Wallet,
      },
    ],
  },
  {
    heading: 'Physical assets',
    items: [
      { id: 'gold', label: 'Gold', prompt: 'Add the gold you own by weight.', icon: Coins },
      {
        id: 'vehicles',
        label: 'Vehicles',
        prompt: 'Add each vehicle and roughly what it is worth today.',
        icon: Car,
      },
    ],
  },
  {
    heading: 'Loans & cards',
    items: [
      {
        id: 'loans',
        label: 'Loans',
        prompt: 'Add each loan with what you still owe and your EMI.',
        icon: HandCoins,
      },
      {
        id: 'creditCards',
        label: 'Credit cards',
        prompt: 'Add each card and the amount currently due.',
        icon: CreditCard,
      },
    ],
  },
  {
    heading: 'Protection',
    items: [
      {
        id: 'insurance',
        label: 'Insurance',
        prompt: 'Add each policy with its cover and yearly premium.',
        icon: Shield,
      },
    ],
  },
];

export const ONBOARDING_ITEMS: OnboardingItem[] = ONBOARDING_GROUPS.flatMap((g) => g.items);

export function onboardingItem(id: OnboardingItemId): OnboardingItem {
  return ONBOARDING_ITEMS.find((i) => i.id === id)!;
}

/** Accent colour per item: tile glow, chart slice. */
export const ITEM_COLOR: Record<OnboardingItemId, string> = {
  mutualFunds: '#34d399',
  stocks: '#38bdf8',
  fixedDeposits: '#6366f1',
  retirement: '#c084fc',
  gold: '#facc15',
  vehicles: '#fb923c',
  loans: '#fb7185',
  creditCards: '#94a3b8',
  insurance: '#e879f9',
};

/**
 * Items that count towards "what you own". Loans, card dues and insurance are
 * recorded, but they are not assets, so they stay out of the total and chart.
 */
export const ASSET_ITEM_IDS: ReadonlySet<OnboardingItemId> = new Set([
  'mutualFunds',
  'stocks',
  'fixedDeposits',
  'retirement',
  'gold',
  'vehicles',
]);
