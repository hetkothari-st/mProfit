import { Decimal } from 'decimal.js';
import type { AssetClass } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { financialYearOf, financialYearRange, formatDateOnly } from '@everypaisa/shared';
import { serializeMoney, financialYearFromDate, toDecimal, premiumToAnnual } from '@everypaisa/shared';
import { isLapseRisk } from '../insurance/insurance.service.js';
import { loanPosition, OUTSTANDING_LOAN_STATUSES, type StoredLoan } from '../loans/loans.service.js';
import { outstandingLoansGiven } from '../loans/loansGiven.service.js';
import { computeCardSummary } from '../banking/creditCards.service.js';
import { getEffectiveScope, type EffectiveScope } from '../family/familyScope.service.js';
import { runAsUser } from '../../lib/requestContext.js';
import { plateOf } from '../security/piiAtRest.service.js';
import {
  bankAccountShareValue,
  bankBalanceValue,
  countedBankAccountsWhere,
  countedOwnedPropertyWhere,
  countedRentalPropertyWhere,
  ownedPropertyShareValue,
  rentalPropertyValue,
} from './netWorthRules.js';

// Human-readable labels for the AssetClass enum — used in dashboard breakdown.
// Mirrors the per-class labels in apps/web/src/pages/assetClasses/SimpleAssetPage.tsx
// (kept inline rather than imported because the API package cannot pull from /apps).
export const ASSET_CLASS_LABELS: Record<string, string> = {
  EQUITY: 'Equity', MUTUAL_FUND: 'Mutual Fund', ETF: 'ETF',
  FUTURES: 'Futures', OPTIONS: 'Options',
  BOND: 'Bond', GOVT_BOND: 'Govt Bond', CORPORATE_BOND: 'Corp Bond',
  FIXED_DEPOSIT: 'Fixed Deposit', RECURRING_DEPOSIT: 'Recurring Deposit',
  NPS: 'NPS', PPF: 'PPF', EPF: 'EPF', PMS: 'PMS', AIF: 'AIF',
  REIT: 'REIT', INVIT: 'InvIT',
  GOLD_BOND: 'Gold Bond', GOLD_ETF: 'Gold ETF',
  PHYSICAL_GOLD: 'Physical Gold', PHYSICAL_SILVER: 'Silver',
  ULIP: 'ULIP', INSURANCE: 'Insurance',
  REAL_ESTATE: 'Real Estate', PRIVATE_EQUITY: 'Private Equity',
  CRYPTOCURRENCY: 'Crypto', ART_COLLECTIBLES: 'Art', CASH: 'Cash', OTHER: 'Other',
  NSC: 'NSC', KVP: 'KVP', SCSS: 'SCSS', SSY: 'SSY',
  POST_OFFICE_MIS: 'PO MIS', POST_OFFICE_RD: 'PO RD',
  POST_OFFICE_TD: 'PO TD', POST_OFFICE_SAVINGS: 'PO Savings',
  FOREIGN_EQUITY: 'Foreign Equity', FOREX_PAIR: 'FX Pair',
};

const ZERO = new Decimal(0);

function d(v: { toString(): string } | null | undefined): Decimal {
  if (v == null) return ZERO;
  return new Decimal(v.toString());
}

function fyStart(): Date {
  // 1 April of the current Indian financial year, as a UTC date like stored trade dates.
  return new Date(`${financialYearRange(financialYearOf(new Date())).from}T00:00:00Z`);
}

function daysUntil(date: Date): number {
  return Math.ceil((date.getTime() - Date.now()) / 86_400_000);
}

/**
 * Visibility caps applied to ONE member's slice of a family view.
 *
 * `null` means unrestricted (a personal view, or an OWNER looking at the
 * family). An empty array means deny-all for that dimension — that is the
 * documented meaning of an empty FamilyMember.visibleAssetClasses, and the
 * column defaults to empty, so treating it as "unrestricted" would hand
 * every newly invited member the whole household's finances.
 */
export interface MemberVisibilityCaps {
  assetClasses: AssetClass[] | null;
  categories: readonly string[] | null;
}

/**
 * A member's portfolios as seen from one family view: personal ones plus those
 * shared into that family. Without a family (a personal view) every portfolio
 * the user created counts, as before.
 */
export function memberPortfolioWhere(userId: string, familyId?: string) {
  return familyId
    ? { userId, OR: [{ familyId: null }, { familyId }] }
    : { userId };
}

/** Deny-all is representable, so this cannot collapse to a truthiness test. */
function allows(caps: readonly string[] | null, category: string): boolean {
  return caps === null || caps.includes(category);
}

export async function getDashboardNetWorth(
  userId: string,
  portfolioId?: string,
  caps: MemberVisibilityCaps = { assetClasses: null, categories: null },
  /**
   * The family in view, when this is one member's slice of a family view. The
   * member's portfolios are then limited to their personal ones plus those
   * shared into THIS family — not ones they shared into another household,
   * which hold money that household's members put in.
   */
  familyId?: string,
) {
  const now = new Date();
  const in30Days = new Date(now.getTime() + 30 * 86_400_000);
  const canSee = (category: string) => allows(caps.categories, category);

  // ── 1. Financial portfolio ───────────────────────────────────────────
  const holdings = await prisma.holdingProjection.findMany({
    where: {
      portfolio: memberPortfolioWhere(userId, familyId),
      ...(portfolioId ? { portfolioId } : {}),
      // Intersect with the caller's asset-class grant. `[]` is deny-all and
      // `{ in: [] }` matches nothing, which is exactly right.
      ...(caps.assetClasses === null ? {} : { assetClass: { in: caps.assetClasses } }),
    },
    include: { portfolio: true },
  });

  // For assets without a live price (FD, Gold, Bonds, EPF…) use totalCost
  // as effective value so they appear in allocation and net worth totals.
  const effectiveVal = (h: { currentValue: { toString(): string } | null; totalCost: { toString(): string } }) =>
    h.currentValue !== null ? d(h.currentValue) : d(h.totalCost);

  const portfolioValue = holdings.reduce((s, h) => s.plus(effectiveVal(h)), ZERO);
  const portfolioInvested = holdings.reduce((s, h) => s.plus(d(h.totalCost)), ZERO);
  const portfolioPnL = portfolioValue.minus(portfolioInvested);
  const portfolioPnLPct = portfolioInvested.greaterThan(0)
    ? portfolioPnL.dividedBy(portfolioInvested).times(100).toNumber()
    : 0;

  // ── 2. Vehicles ──────────────────────────────────────────────────────
  const vehicles = await prisma.vehicle.findMany({
    where: { userId, ...(canSee('VEHICLE') ? {} : { id: { in: [] } }) },
    include: {
      challans: { where: { status: 'PENDING' } },
    },
  });

  const vehicleValue = vehicles.reduce((s, v) => s.plus(d(v.currentValue)), ZERO);
  const pendingChallans = vehicles.reduce((n, v) => n + v.challans.length, 0);

  const vehicleAlerts: Array<{
    vehicleId: string;
    label: string;
    type: string;
    expiryDate: string;
    daysUntil: number;
  }> = [];
  for (const v of vehicles) {
    const label = [v.make, v.model, plateOf(v)].filter(Boolean).join(' ');
    const checks: Array<[Date | null, string]> = [
      [v.insuranceExpiry, 'Insurance'],
      [v.pucExpiry, 'PUC'],
      [v.fitnessExpiry, 'Fitness'],
      [v.roadTaxExpiry, 'Road Tax'],
    ];
    for (const [expiry, type] of checks) {
      if (expiry && expiry <= in30Days) {
        vehicleAlerts.push({
          vehicleId: v.id,
          label,
          type,
          expiryDate: expiry.toISOString().slice(0, 10),
          daysUntil: daysUntil(expiry),
        });
      }
    }
  }

  // ── 3. Rental ────────────────────────────────────────────────────────
  const properties = await prisma.rentalProperty.findMany({
    where: { userId, ...(canSee('RENTAL') ? {} : { id: { in: [] } }) },
    include: {
      tenancies: {
        where: { isActive: true },
        include: { rentReceipts: { where: { status: 'OVERDUE' } } },
      },
    },
  });

  // ── 3b. Real estate, bank balances, and holdings counted elsewhere ──
  // Net worth follows the same rules as the Will Maker's estate (see
  // netWorthRules.ts). Owned property and bank balances count; a rental that
  // an owned property links to is the same flat and counts once; inactive
  // rentals don't count. `properties` above still feeds rent and overdue
  // figures, which are about tenancies, not value.
  const [countedRentals, ownedProperties, bankAccounts] = await Promise.all([
    canSee('RENTAL')
      ? countedRentalPropertyWhere(userId).then((where) =>
          prisma.rentalProperty.findMany({ where, select: { currentValue: true, purchasePrice: true } }),
        )
      : Promise.resolve([]),
    canSee('OWNED_PROPERTY')
      ? prisma.ownedProperty.findMany({
          where: countedOwnedPropertyWhere(userId),
          select: { ownershipType: true, ownershipPercent: true, currentValue: true, purchasePrice: true },
        })
      : Promise.resolve([]),
    canSee('BANK_ACCOUNT')
      ? prisma.bankAccount.findMany({
          where: countedBankAccountsWhere(userId),
          select: { currentBalance: true, jointHolders: true },
        })
      : Promise.resolve([]),
  ]);
  const rentalValue = countedRentals.reduce((s, r) => s.plus(rentalPropertyValue(r)), ZERO);
  const ownedPropertyTotal = ownedProperties.reduce((s, p) => s.plus(ownedPropertyShareValue(p)), ZERO);
  const realEstateValue = ownedPropertyTotal.plus(rentalValue);
  const realEstateCount = countedRentals.length + ownedProperties.filter((p) => p.ownershipType !== 'COMPANY').length;
  const bankValue = bankAccounts.reduce((s, b) => s.plus(bankAccountShareValue(b)), ZERO);
  const hasFundedBank = bankAccounts.some((b) => bankBalanceValue(b).greaterThan(0));

  // Holdings as net worth counts them. A statement import mirrors each bank
  // account as a CASH holding, so with a funded bank account on file those
  // are already in `bankValue`. A PF-backed holding is valued from its PF
  // account's balance, which is the authoritative figure. "Investments"
  // (portfolio.currentValue) stays the plain sum of holdings, as on Analytics.
  const pfAccounts = await prisma.providentFundAccount.findMany({
    where: { userId },
    select: { type: true, currentBalance: true, assetKey: true },
  });
  const pfKeys = new Set(pfAccounts.map((p) => p.assetKey));
  const pfHoldingValue = new Map<string, Decimal>();
  const netWorthByClass: Record<string, Decimal> = {};
  for (const h of holdings) {
    if (pfKeys.has(h.assetKey)) {
      pfHoldingValue.set(h.assetKey, (pfHoldingValue.get(h.assetKey) ?? ZERO).plus(effectiveVal(h)));
      continue;
    }
    if (h.assetClass === 'CASH' && hasFundedBank) continue;
    netWorthByClass[h.assetClass] = (netWorthByClass[h.assetClass] ?? ZERO).plus(effectiveVal(h));
  }
  for (const pf of pfAccounts) {
    if (!allows(caps.assetClasses, pf.type)) continue;
    const fromHoldings = pfHoldingValue.get(pf.assetKey);
    // In a single-portfolio view, a PF account counts only if that portfolio holds it.
    if (portfolioId && !fromHoldings) continue;
    const value = pf.currentBalance !== null ? d(pf.currentBalance) : fromHoldings ?? ZERO;
    netWorthByClass[pf.type] = (netWorthByClass[pf.type] ?? ZERO).plus(value);
  }
  const holdingsInNetWorth = Object.values(netWorthByClass).reduce((s, v) => s.plus(v), ZERO);

  // Money lent to others and still owed back — an asset, not a liability.
  // Shares the LOAN visibility grant with loans taken.
  const loansGiven = canSee('LOAN')
    ? await outstandingLoansGiven(userId)
    : { count: 0, total: ZERO };
  const loansGivenValue = loansGiven.total;
  const monthlyRent = properties.reduce((s, p) => {
    return s.plus(p.tenancies.reduce((t, tn) => t.plus(d(tn.monthlyRent)), ZERO));
  }, ZERO);
  const overdueCount = properties.reduce((n, p) => {
    return n + p.tenancies.reduce((t, tn) => t + tn.rentReceipts.length, 0);
  }, 0);

  // YTD rental income: the money that actually arrived since April 1, summed
  // from PAYMENT ledger entries rather than from `RentReceipt.receivedAmount`.
  // Those used to be the same number — before the ledger, `receivedAmount`
  // only moved when cash did. The ledger widened it to "amount settled against
  // this month", which a DISCOUNT also does, so summing it reported a waiver
  // as income. DEPOSIT is excluded for the same reason: money held is not
  // money earned. See test/regressions/rental-discount-not-income.test.ts.
  const fy = fyStart();
  const rentPayments = await prisma.rentLedgerEntry.findMany({
    where: {
      tenancy: { property: { userId } },
      entryType: 'PAYMENT',
      entryDate: { gte: fy },
    },
    select: { amount: true },
  });
  const rentalIncomeYTD = rentPayments.reduce((s, p) => s.plus(d(p.amount)), ZERO);

  // YTD expenses
  const expenses = await prisma.propertyExpense.findMany({
    where: { property: { userId }, paidOn: { gte: fy } },
  });
  const rentalExpenseYTD = expenses.reduce((s, e) => s.plus(d(e.amount)), ZERO);

  // ── 4. Insurance ─────────────────────────────────────────────────────
  const storedPolicies = await prisma.insurancePolicy.findMany({
    where: { userId, status: 'ACTIVE', ...(canSee('INSURANCE') ? {} : { id: { in: [] } }) },
    orderBy: { nextPremiumDue: 'asc' },
  });
  // A policy whose premium is past due AND past grace has probably lapsed, though
  // its status still says ACTIVE. Counting it inflated "active policies", cover
  // and premiums; it is reported separately instead.
  const policies = storedPolicies.filter((p) => !isLapseRisk(p));
  const lapsedPoliciesCount = storedPolicies.length - policies.length;

  const totalSumAssured = policies.reduce((s, p) => s.plus(d(p.sumAssured)), ZERO);
  const annualPremium = policies.reduce(
    (s, p) => s.plus(premiumToAnnual(d(p.premiumAmount), p.premiumFrequency)),
    ZERO,
  );
  const upcomingRenewals = policies
    .filter((p) => p.nextPremiumDue && p.nextPremiumDue <= in30Days)
    .map((p) => ({
      policyId: p.id,
      insurer: p.insurer,
      type: p.type,
      planName: p.planName,
      nextPremiumDue: p.nextPremiumDue!.toISOString().slice(0, 10),
      daysUntil: daysUntil(p.nextPremiumDue!),
      amount: serializeMoney(d(p.premiumAmount)),
    }));

  // ── 5. Loans & Liabilities ───────────────────────────────────────────
  // ACTIVE and DEFAULT loans: a defaulted loan is still owed (see OUTSTANDING_LOAN_STATUSES).
  const activeLoans = await prisma.loan.findMany({
    where: { userId, status: { in: OUTSTANDING_LOAN_STATUSES }, ...(canSee('LOAN') ? {} : { id: { in: [] } }) },
    include: { payments: { orderBy: { paidOn: 'asc' } } },
  });

  const activeCards = await prisma.creditCard.findMany({
    where: { userId, status: 'ACTIVE', ...(canSee('CREDIT_CARD') ? {} : { id: { in: [] } }) },
    include: { statements: { orderBy: { dueDate: 'desc' } } },
  });

  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);

  let totalOutstanding = ZERO;
  let monthlyEmiTotal = ZERO;
  const upcomingEmis: Array<{
    loanId: string;
    lenderName: string;
    emiDate: string;
    emiAmount: string;
    daysUntil: number;
  }> = [];
  const overdueEmis: Array<{
    loanId: string;
    lenderName: string;
    daysOverdue: number;
  }> = [];

  for (const loan of activeLoans) {
    // Outstanding balance: the Loans page's definition (principal when the
    // schedule cannot be built) - see loanPosition.
    const position = loanPosition(loan as unknown as StoredLoan);
    totalOutstanding = totalOutstanding.plus(position.outstanding);
    // A defaulted loan's EMIs are not being paid to a schedule: it counts as
    // debt, but not towards monthly EMIs or EMI reminders.
    if (loan.status !== 'ACTIVE') continue;
    monthlyEmiTotal = monthlyEmiTotal.plus(d(loan.emiAmount));
    // "Overdue" is the loans module's one rule (missed after the loan was added,
    // at most 30 days late); earlier unmarked EMIs are assumed paid, as the
    // outstanding balance already does. The old code reported the earliest
    // unmarked EMI however old, so a loan added mid-tenure read "140 days overdue".
    if (position.missedEmi) {
      const lateMs = today.getTime() - new Date(position.missedEmi.date + 'T00:00:00Z').getTime();
      overdueEmis.push({
        loanId: loan.id,
        lenderName: loan.lenderName,
        daysOverdue: Math.max(1, Math.round(lateMs / 86_400_000)),
      });
    }
    const next = position.nextDue;
    if (next) {
      const daysDiff = Math.ceil((new Date(next.date + 'T00:00:00Z').getTime() - today.getTime()) / 86_400_000);
      if (daysDiff <= 30) {
        upcomingEmis.push({
          loanId: loan.id,
          lenderName: loan.lenderName,
          emiDate: next.date,
          emiAmount: next.emiAmount,
          daysUntil: daysDiff,
        });
      }
    }
  }

  upcomingEmis.sort((a, b) => a.daysUntil - b.daysUntil);

  // Credit card outstanding
  let totalCreditCardOutstanding = ZERO;
  for (const card of activeCards) {
    if (card.outstandingBalance) {
      totalCreditCardOutstanding = totalCreditCardOutstanding.plus(d(card.outstandingBalance));
    } else {
      // Sum PENDING/PARTIAL statements as proxy for outstanding
      const cardSummary = computeCardSummary(card);
      totalCreditCardOutstanding = totalCreditCardOutstanding.plus(
        new Decimal(cardSummary.outstanding),
      );
    }
  }

  const totalLiabilities = totalOutstanding.plus(totalCreditCardOutstanding);

  // Interest paid YTD across loans (financial year April → March).
  const currentFy = financialYearFromDate(today);
  let interestPaidYTD = ZERO;
  let principalPaidYTD = ZERO;
  for (const loan of activeLoans) {
    for (const p of loan.payments) {
      if (!p.interestPart && !p.principalPart) continue;
      if (financialYearFromDate(p.paidOn) !== currentFy) continue;
      if (p.interestPart) interestPaidYTD = interestPaidYTD.plus(d(p.interestPart));
      if (p.principalPart) principalPaidYTD = principalPaidYTD.plus(d(p.principalPart));
    }
  }

  // ── 6. Expanded allocation (all tangible assets) ─────────────────────
  const totalTangible = holdingsInNetWorth
    .plus(vehicleValue)
    .plus(realEstateValue)
    .plus(bankValue)
    .plus(loansGivenValue);
  const allocationBreakdown: Array<{
    key: string;
    label: string;
    value: string;
    numericValue: number;
    percent: number;
    category: string;
  }> = [];

  // Financial holdings grouped by class
  for (const [cls, val] of Object.entries(netWorthByClass).sort((a, b) =>
    b[1].comparedTo(a[1]),
  )) {
    allocationBreakdown.push({
      key: cls,
      label: ASSET_CLASS_LABELS[cls] ?? cls,
      value: serializeMoney(val),
      numericValue: val.toNumber(),
      percent: totalTangible.greaterThan(0) ? val.dividedBy(totalTangible).times(100).toNumber() : 0,
      category: 'FINANCIAL',
    });
  }

  if (vehicleValue.greaterThan(0)) {
    allocationBreakdown.push({
      key: 'VEHICLE',
      label: 'Vehicles',
      value: serializeMoney(vehicleValue),
      numericValue: vehicleValue.toNumber(),
      percent: totalTangible.greaterThan(0) ? vehicleValue.dividedBy(totalTangible).times(100).toNumber() : 0,
      category: 'VEHICLE',
    });
  }

  if (realEstateValue.greaterThan(0)) {
    allocationBreakdown.push({
      key: 'REAL_ESTATE',
      label: 'Real Estate',
      value: serializeMoney(realEstateValue),
      numericValue: realEstateValue.toNumber(),
      percent: totalTangible.greaterThan(0) ? realEstateValue.dividedBy(totalTangible).times(100).toNumber() : 0,
      category: 'REAL_ESTATE',
    });
  }

  if (bankValue.greaterThan(0)) {
    allocationBreakdown.push({
      key: 'BANK_ACCOUNT',
      label: 'Bank balances',
      value: serializeMoney(bankValue),
      numericValue: bankValue.toNumber(),
      percent: totalTangible.greaterThan(0) ? bankValue.dividedBy(totalTangible).times(100).toNumber() : 0,
      category: 'FINANCIAL',
    });
  }

  if (loansGivenValue.greaterThan(0)) {
    allocationBreakdown.push({
      key: 'LOAN_GIVEN',
      label: 'Loans given',
      value: serializeMoney(loansGivenValue),
      numericValue: loansGivenValue.toNumber(),
      percent: totalTangible.greaterThan(0) ? loansGivenValue.dividedBy(totalTangible).times(100).toNumber() : 0,
      category: 'FINANCIAL',
    });
  }

  allocationBreakdown.sort((a, b) => b.numericValue - a.numericValue);

  // ── 6. Unified alerts (urgent first) ─────────────────────────────────
  const alerts: Array<{
    type: string;
    title: string;
    description: string;
    urgency: 'HIGH' | 'MEDIUM' | 'LOW';
    daysUntil: number | null;
  }> = [];

  for (const va of vehicleAlerts) {
    alerts.push({
      type: 'VEHICLE_EXPIRY',
      title: `${va.type} expiring — ${va.label}`,
      description: `Expires ${va.expiryDate}`,
      urgency: va.daysUntil <= 7 ? 'HIGH' : va.daysUntil <= 15 ? 'MEDIUM' : 'LOW',
      daysUntil: va.daysUntil,
    });
  }

  for (const r of upcomingRenewals) {
    alerts.push({
      type: 'INSURANCE_RENEWAL',
      title: `${r.insurer} ${r.type} premium due`,
      description: `₹${new Decimal(r.amount).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')} due ${formatDateOnly(r.nextPremiumDue)}`,
      urgency: r.daysUntil <= 7 ? 'HIGH' : r.daysUntil <= 15 ? 'MEDIUM' : 'LOW',
      daysUntil: r.daysUntil,
    });
  }

  if (overdueCount > 0) {
    alerts.push({
      type: 'RENT_OVERDUE',
      title: `${overdueCount} rent receipt${overdueCount > 1 ? 's' : ''} overdue`,
      description: 'Review rental properties for overdue payments',
      urgency: 'HIGH',
      daysUntil: null,
    });
  }

  if (pendingChallans > 0) {
    alerts.push({
      type: 'CHALLAN_PENDING',
      title: `${pendingChallans} pending traffic challan${pendingChallans > 1 ? 's' : ''}`,
      description: 'Pay or contest pending challans to avoid penalties',
      urgency: 'MEDIUM',
      daysUntil: null,
    });
  }

  // Loan EMI alerts: at most one overdue line and one "due this week" line, however many loans or months.
  // Anything due further out than a week is on the Loans page, not an alert.
  if (overdueEmis.length === 1) {
    const emi = overdueEmis[0]!;
    alerts.push({
      type: 'LOAN_EMI_OVERDUE',
      title: `${emi.lenderName} EMI overdue`,
      description: `EMI is ${emi.daysOverdue} day${emi.daysOverdue !== 1 ? 's' : ''} overdue`,
      urgency: 'HIGH',
      daysUntil: -emi.daysOverdue,
    });
  } else if (overdueEmis.length > 1) {
    const worst = Math.max(...overdueEmis.map((e) => e.daysOverdue));
    alerts.push({
      type: 'LOAN_EMI_OVERDUE',
      title: `${overdueEmis.length} EMIs overdue`,
      description: `${overdueEmis.map((e) => e.lenderName).join(', ')} - the oldest is ${worst} day${worst !== 1 ? 's' : ''} late`,
      urgency: 'HIGH',
      daysUntil: -worst,
    });
  }

  const soonEmis = upcomingEmis.filter((e) => e.daysUntil <= 7);
  if (soonEmis.length === 1) {
    const emi = soonEmis[0]!;
    alerts.push({
      type: 'LOAN_EMI_DUE',
      title: `${emi.lenderName} EMI due in ${emi.daysUntil} day${emi.daysUntil !== 1 ? 's' : ''}`,
      description: `EMI of ₹${new Decimal(emi.emiAmount).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')} due on ${formatDateOnly(emi.emiDate)}`,
      urgency: 'HIGH',
      daysUntil: emi.daysUntil,
    });
  } else if (soonEmis.length > 1) {
    alerts.push({
      type: 'LOAN_EMI_DUE',
      title: `${soonEmis.length} EMIs due this week`,
      description: soonEmis.map((e) => `${e.lenderName} ${formatDateOnly(e.emiDate)}`).join(', '),
      urgency: 'HIGH',
      daysUntil: soonEmis[0]!.daysUntil,
    });
  }

  alerts.sort((a, b) => {
    const urgencyOrder = { HIGH: 0, MEDIUM: 1, LOW: 2 };
    if (urgencyOrder[a.urgency] !== urgencyOrder[b.urgency]) {
      return urgencyOrder[a.urgency] - urgencyOrder[b.urgency];
    }
    if (a.daysUntil != null && b.daysUntil != null) return a.daysUntil - b.daysUntil;
    return 0;
  });

  // ── 7. Net worth totals ──────────────────────────────────────────────
  // totalNetWorth = gross assets (unchanged for backward compat)
  // netWorthAfterLiabilities = assets − all outstanding loans & CC balances
  const totalNetWorth = totalTangible;
  const netWorthAfterLiabilities = totalNetWorth.minus(totalLiabilities);

  return {
    totalNetWorth: serializeMoney(totalNetWorth),
    totalLiabilities: serializeMoney(totalLiabilities),
    netWorthAfterLiabilities: serializeMoney(netWorthAfterLiabilities),

    portfolio: {
      currentValue: serializeMoney(portfolioValue),
      totalInvested: serializeMoney(portfolioInvested),
      unrealisedPnL: serializeMoney(portfolioPnL),
      unrealisedPnLPct: portfolioPnLPct,
      /** Holdings as net worth counts them: no CASH already in bank balances, PF at its account balance. */
      countedInNetWorth: serializeMoney(holdingsInNetWorth),
    },

    bankAccounts: {
      count: bankAccounts.length,
      totalValue: serializeMoney(bankValue),
    },

    realEstate: {
      count: realEstateCount,
      totalValue: serializeMoney(realEstateValue),
      ownedValue: serializeMoney(ownedPropertyTotal),
      rentalValue: serializeMoney(rentalValue),
      monthlyRent: serializeMoney(monthlyRent),
      incomeYTD: serializeMoney(rentalIncomeYTD),
      expenseYTD: serializeMoney(rentalExpenseYTD),
      netYTD: serializeMoney(rentalIncomeYTD.minus(rentalExpenseYTD)),
      overdueCount,
    },

    vehicles: {
      count: vehicles.length,
      totalValue: serializeMoney(vehicleValue),
      pendingChallans,
      expiringItems: vehicleAlerts,
    },

    insurance: {
      activePoliciesCount: policies.length,
      lapsedPoliciesCount,
      totalSumAssured: serializeMoney(totalSumAssured),
      annualPremiumTotal: serializeMoney(annualPremium),
      upcomingRenewals,
    },

    liabilities: {
      totalOutstanding: serializeMoney(totalOutstanding),
      monthlyEmiTotal: serializeMoney(monthlyEmiTotal),
      loanCount: activeLoans.length,
      creditCardCount: activeCards.length,
      totalCreditCardOutstanding: serializeMoney(totalCreditCardOutstanding),
      interestPaidYTD: serializeMoney(interestPaidYTD),
      principalPaidYTD: serializeMoney(principalPaidYTD),
      financialYear: currentFy,
      upcomingEmis,
      overdueEmis,
    },

    allocationBreakdown,
    alerts: alerts.slice(0, 10),
  };
}

/**
 * Scope-aware net-worth aggregator.
 *
 * Personal view (no family): thin wrapper around getDashboardNetWorth.
 * Family view: fan out per readable user, sum numeric totals, concat
 * alerts + allocationBreakdown, merge counts. CONTRIBUTOR/VIEWER see
 * only their own personal view for now (family portfolios show up via
 * portfolio list + analytics scope). OWNER sees the aggregated view
 * across every active member of the family.
 *
 * Category filtering (visibleCategories) is applied at the merge step
 * for CONTRIBUTOR/VIEWER — restricted categories are zeroed out. Assets
 * inside restricted categories still contribute to the OWNERs' view.
 */
export type DashboardNetWorth = Awaited<ReturnType<typeof getDashboardNetWorth>>;

export async function getDashboardNetWorthForScope(
  callerId: string,
  opts: { familyId?: string; portfolioId?: string } = {},
): Promise<DashboardNetWorth> {
  const scope = await getEffectiveScope(callerId, { familyId: opts.familyId });

  // Personal view (no family selected): plain single-user dashboard.
  if (scope.familyId === null) {
    return getDashboardNetWorth(callerId, opts.portfolioId);
  }

  // Family view — fan out across every active member. Each pass picks up
  // that user's own personal portfolios plus any family portfolios they
  // created (family portfolios still carry `userId = creator`, so a
  // per-user fetch collects them exactly once through their creator's pass).
  //
  // The caller's visibility caps are applied to OTHER members' slices only.
  // You always see your own finances in full: the caps are a grant an OWNER
  // makes about what you may see OF THE FAMILY, not a restriction on your
  // own data.
  //
  // These caps used to be ignored here entirely, with a comment claiming the
  // frontend filtered per widget. It did not, so a VIEWER saw every member's
  // complete net worth. Totals must be built from permitted rows — you cannot
  // filter a number after it has been summed.
  const caps: MemberVisibilityCaps = {
    assetClasses: scope.allowedAssetClasses,
    categories: scope.allowedCategories,
  };
  const perMember = await Promise.all(
    scope.readableUserIds.map((uid) =>
      uid === callerId
        ? getDashboardNetWorth(uid, opts.portfolioId, undefined, scope.familyId!)
        : runAsUser(uid, () => getDashboardNetWorth(uid, opts.portfolioId, caps, scope.familyId!)),
    ),
  );
  return mergeNetWorthResults(perMember);
}

function mergeNetWorthResults(results: DashboardNetWorth[]): DashboardNetWorth {
  if (results.length === 0) {
    throw new Error('mergeNetWorthResults: no member results to aggregate');
  }
  if (results.length === 1) return results[0]!;

  const sumMoney = (values: string[]) =>
    serializeMoney(values.reduce((s, v) => s.plus(toDecimal(v)), new Decimal(0)));
  const sumInt = (values: number[]) => values.reduce((s, v) => s + v, 0);

  const first = results[0]!;
  const merged: DashboardNetWorth = {
    totalNetWorth: sumMoney(results.map((r) => r.totalNetWorth)),
    totalLiabilities: sumMoney(results.map((r) => r.totalLiabilities)),
    netWorthAfterLiabilities: sumMoney(results.map((r) => r.netWorthAfterLiabilities)),

    portfolio: {
      currentValue: sumMoney(results.map((r) => r.portfolio.currentValue)),
      totalInvested: sumMoney(results.map((r) => r.portfolio.totalInvested)),
      unrealisedPnL: sumMoney(results.map((r) => r.portfolio.unrealisedPnL)),
      unrealisedPnLPct: (() => {
        const invested = results.reduce(
          (s, r) => s.plus(toDecimal(r.portfolio.totalInvested)),
          new Decimal(0),
        );
        const pnl = results.reduce(
          (s, r) => s.plus(toDecimal(r.portfolio.unrealisedPnL)),
          new Decimal(0),
        );
        return invested.gt(0) ? pnl.dividedBy(invested).times(100).toNumber() : 0;
      })(),
      countedInNetWorth: sumMoney(results.map((r) => r.portfolio.countedInNetWorth)),
    },

    bankAccounts: {
      count: sumInt(results.map((r) => r.bankAccounts.count)),
      totalValue: sumMoney(results.map((r) => r.bankAccounts.totalValue)),
    },

    realEstate: {
      count: sumInt(results.map((r) => r.realEstate.count)),
      totalValue: sumMoney(results.map((r) => r.realEstate.totalValue)),
      ownedValue: sumMoney(results.map((r) => r.realEstate.ownedValue)),
      rentalValue: sumMoney(results.map((r) => r.realEstate.rentalValue)),
      monthlyRent: sumMoney(results.map((r) => r.realEstate.monthlyRent)),
      incomeYTD: sumMoney(results.map((r) => r.realEstate.incomeYTD)),
      expenseYTD: sumMoney(results.map((r) => r.realEstate.expenseYTD)),
      netYTD: sumMoney(results.map((r) => r.realEstate.netYTD)),
      overdueCount: sumInt(results.map((r) => r.realEstate.overdueCount)),
    },

    vehicles: {
      count: sumInt(results.map((r) => r.vehicles.count)),
      totalValue: sumMoney(results.map((r) => r.vehicles.totalValue)),
      pendingChallans: sumInt(results.map((r) => r.vehicles.pendingChallans)),
      expiringItems: results.flatMap((r) => r.vehicles.expiringItems),
    },

    insurance: {
      activePoliciesCount: sumInt(results.map((r) => r.insurance.activePoliciesCount)),
      lapsedPoliciesCount: sumInt(results.map((r) => r.insurance.lapsedPoliciesCount)),
      totalSumAssured: sumMoney(results.map((r) => r.insurance.totalSumAssured)),
      annualPremiumTotal: sumMoney(results.map((r) => r.insurance.annualPremiumTotal)),
      upcomingRenewals: results.flatMap((r) => r.insurance.upcomingRenewals),
    },

    liabilities: {
      totalOutstanding: sumMoney(results.map((r) => r.liabilities.totalOutstanding)),
      monthlyEmiTotal: sumMoney(results.map((r) => r.liabilities.monthlyEmiTotal)),
      loanCount: sumInt(results.map((r) => r.liabilities.loanCount)),
      creditCardCount: sumInt(results.map((r) => r.liabilities.creditCardCount)),
      totalCreditCardOutstanding: sumMoney(
        results.map((r) => r.liabilities.totalCreditCardOutstanding),
      ),
      interestPaidYTD: sumMoney(results.map((r) => r.liabilities.interestPaidYTD)),
      principalPaidYTD: sumMoney(results.map((r) => r.liabilities.principalPaidYTD)),
      // Every member is in the same FY calendar — use the first result.
      financialYear: first.liabilities.financialYear,
      upcomingEmis: results.flatMap((r) => r.liabilities.upcomingEmis),
      overdueEmis: results.flatMap((r) => r.liabilities.overdueEmis),
    },

    allocationBreakdown: mergeAllocationBreakdown(
      results.flatMap((r) => r.allocationBreakdown),
    ),
    alerts: results.flatMap((r) => r.alerts).slice(0, 10),
  };
  return merged;
}

export function mergeAllocationBreakdown(
  slices: DashboardNetWorth['allocationBreakdown'],
): DashboardNetWorth['allocationBreakdown'] {
  // Merge on category + key. Keying on the label merged a rental-property
  // slice (key REAL_ESTATE, category REAL_ESTATE) into a REAL_ESTATE
  // asset-class slice, since both are labelled "Real Estate".
  const byKey = new Map<string, DashboardNetWorth['allocationBreakdown'][number]>();
  for (const s of slices) {
    const key = `${s.category}:${s.key}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, { ...s });
      continue;
    }
    const combinedValue = toDecimal(existing.value).plus(toDecimal(s.value));
    // numericValue is what the web ring draws. It must follow the merged
    // value — left alone it kept the first member's figure, so the family
    // ring showed one member's slice beside a household total.
    byKey.set(key, {
      ...existing,
      value: serializeMoney(combinedValue),
      numericValue: combinedValue.toNumber(),
    });
  }
  // Recompute each share against the merged total.
  //
  // This writes `percent`, the field the rows actually carry and every
  // consumer reads (healthScore.service, the web AllocationSlice type). It
  // previously wrote a NEW `pct` field, which nothing read — so a merged
  // family allocation kept each slice's stale per-member percentage while the
  // correct household figure sat in a field no caller knew about. Percentages
  // cannot be carried across a merge; they have to be re-derived against the
  // new denominator, and into the name the caller is looking at.
  const rows = Array.from(byKey.values());
  const total = rows.reduce((s, r) => s.plus(toDecimal(r.value)), new Decimal(0));
  return rows
    .map((r) => ({
      ...r,
      percent: total.gt(0) ? toDecimal(r.value).dividedBy(total).times(100).toNumber() : 0,
    }))
    .sort((a, b) => toDecimal(b.value).minus(toDecimal(a.value)).toNumber());
}
