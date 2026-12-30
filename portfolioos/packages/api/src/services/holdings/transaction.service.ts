import { Decimal } from 'decimal.js';
import type { Money, Quantity } from '@everypaisa/shared';
import type { AssetClass, Exchange, Prisma, TransactionType } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { logger } from '../../lib/logger.js';
import { AppError, BadRequestError, ForbiddenError, NotFoundError } from '../../lib/errors.js';
import { ensureStockMaster, resolveMutualFundId } from './masterData.service.js';
import { recomputeForAsset } from './holdingsProjection.js';
import { computeAssetKey, extractUnderlyingFromAssetName } from './assetKey.js';
import { naturalKeyHash } from '../imports/sourceHash.js';
import { findDuplicateTransaction } from '../imports/duplicateMatch.js';
import { persistCapitalGainsForAsset } from '../tax/capitalGains.service.js';
import { updateStockPricesFromYahoo } from '../../priceFeeds/yahoo.service.js';
import { refreshAllHoldingPrices } from './holdings.service.js';
import { getEffectiveScope, portfolioChildReadableWhere, assetClassWhere } from '../family/familyScope.service.js';
import { runAsUser } from '../../lib/requestContext.js';
import { ownersWithCashHidden } from '../family/bankPrivacy.js';
import { formatDateOnly } from '@everypaisa/shared';

export interface CreateTransactionInput {
  portfolioId: string;
  transactionType: TransactionType;
  assetClass: AssetClass;

  stockSymbol?: string;
  stockName?: string;
  exchange?: Exchange;

  schemeCode?: string;
  schemeName?: string;
  amcName?: string;

  assetName?: string;
  isin?: string;

  tradeDate: string;
  settlementDate?: string;
  quantity: number | string;
  price: number | string;

  brokerage?: number | string;
  stt?: number | string;
  stampDuty?: number | string;
  exchangeCharges?: number | string;
  gst?: number | string;
  sebiCharges?: number | string;
  otherCharges?: number | string;

  strikePrice?: number | string;
  expiryDate?: string;
  optionType?: 'CALL' | 'PUT';
  lotSize?: number;

  maturityDate?: string;
  interestRate?: number | string;
  interestFrequency?: string;

  broker?: string;
  orderNo?: string;
  tradeNo?: string;
  narration?: string;

  // Ingestion lineage + idempotency (§3.3, §3.4, §4.5). Callers that already
  // computed a deterministic key (e.g. the importer's file-hash path) pass it
  // here; otherwise createTransaction derives one from (broker, orderNo,
  // tradeNo) when those are present.
  sourceAdapter?: string;
  sourceAdapterVer?: string;
  sourceHash?: string;

  /**
   * Set by the UI when the user has looked at the duplicate we found and said
   * "record it anyway" — two genuine fills of the same size on the same day
   * are legal, we just refuse to assume it.
   */
  allowDuplicate?: boolean;

  // Forex: trade-time currency snapshot for non-INR transactions. `currency`
  // null/undefined → INR (backward compat). `fxRateAtTrade` is the base→INR
  // rate frozen at tradeDate (Rule 115); `inrEquivalent` is the INR value of
  // grossAmount and is used when projecting into HoldingProjection.
  currency?: string;
  fxRateAtTrade?: number | string;
  inrEquivalent?: number | string;
}

function d(v: number | string | undefined | null, fallback = 0): Decimal {
  if (v === undefined || v === null || v === '') return new Decimal(fallback);
  // Callers outside the HTTP schema (CA workspace, imports) reach here too.
  // Decimal() accepts "NaN"/"Infinity", which Postgres numeric would store.
  let out: Decimal;
  try {
    out = new Decimal(v);
  } catch {
    throw new BadRequestError(`Invalid number: ${String(v).slice(0, 40)}`);
  }
  if (!out.isFinite()) throw new BadRequestError(`Invalid number: ${String(v).slice(0, 40)}`);
  return out;
}

function toDateOnly(str: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) throw new BadRequestError(`Invalid date: ${str}`);
  return new Date(`${str}T00:00:00.000Z`);
}

async function assertPortfolio(userId: string, portfolioId: string) {
  const p = await prisma.portfolio.findUnique({ where: { id: portfolioId } });
  if (!p) throw new NotFoundError('Portfolio not found');
  if (p.userId !== userId) throw new ForbiddenError();
  return p;
}

async function resolveAssetRefs(
  input: CreateTransactionInput,
): Promise<{ stockId: string | null; fundId: string | null; assetName: string | null; isin: string | null }> {
  const isStock = ['EQUITY', 'FUTURES', 'OPTIONS', 'ETF', 'FOREIGN_EQUITY'].includes(input.assetClass);
  const isFund = input.assetClass === 'MUTUAL_FUND';

  if (isStock && input.stockSymbol) {
    // Foreign equity defaults to NASDAQ when no exchange supplied — keeps
    // domestic exchange (NSE) for everything else. Exchange enum exposes
    // NSE/BSE/MCX/NFO/BFO today; foreign exchanges still pass through as
    // strings via Prisma so the symbol lookup works even if the enum lacks
    // a NASDAQ value (we surface symbol+name; price feed runs via Yahoo).
    const exchange = input.exchange ?? (input.assetClass === 'FOREIGN_EQUITY' ? 'NASDAQ' : 'NSE');
    const stock = await ensureStockMaster({
      symbol: input.stockSymbol,
      exchange,
      name: input.stockName,
      isin: input.isin,
    });
    return { stockId: stock.id, fundId: null, assetName: stock.name, isin: stock.isin ?? input.isin ?? null };
  }

  if (isFund) {
    const fundId = await resolveMutualFundId({
      schemeCode: input.schemeCode,
      isin: input.isin,
      schemeName: input.schemeName || input.assetName
    });

    if (fundId) {
      const fund = await prisma.mutualFundMaster.findUnique({ where: { id: fundId } });
      if (fund) {
        return { stockId: null, fundId: fund.id, assetName: fund.schemeName, isin: fund.isin ?? input.isin ?? null };
      }
    }
  }

  if (!input.assetName && !input.schemeName && !input.stockSymbol) {
    throw new BadRequestError('Asset name or symbol is required');
  }
  return { stockId: null, fundId: null, assetName: input.schemeName || input.assetName || null, isin: input.isin ?? null };
}

/** Types that acquire units: charges add to their cost. */
const BUYISH_TYPES: ReadonlySet<string> = new Set([
  'BUY',
  'SWITCH_IN',
  'SIP',
  'DIVIDEND_REINVEST',
  'RIGHTS_ISSUE',
  'BONUS',
  'OPENING_BALANCE',
  'MERGER_IN',
  'DEMERGER_IN',
]);

/**
 * Net amount from gross and charges. An acquisition costs gross + charges;
 * anything else nets gross − charges. Exported so every write path (the
 * client's own form and a professional's correction alike) derives it the same
 * way.
 */
export function netAmountFor(transactionType: string, gross: Decimal, charges: Decimal): Decimal {
  return BUYISH_TYPES.has(transactionType) ? gross.plus(charges) : gross.minus(charges);
}

function computeGrossAndNet(
  input: CreateTransactionInput,
): { gross: Decimal; charges: Decimal; net: Decimal } {
  const qty = d(input.quantity);
  const price = d(input.price);
  const gross = qty.times(price);

  const charges = d(input.brokerage)
    .plus(d(input.stt))
    .plus(d(input.stampDuty))
    .plus(d(input.exchangeCharges))
    .plus(d(input.gst))
    .plus(d(input.sebiCharges))
    .plus(d(input.otherCharges));

  const net = netAmountFor(input.transactionType, gross, charges);
  return { gross, charges, net };
}

function deriveSourceHash(userId: string, input: CreateTransactionInput): string | null {
  if (input.sourceHash) return input.sourceHash;
  if (input.broker && input.orderNo && input.tradeNo) {
    return naturalKeyHash({
      userId,
      broker: input.broker,
      orderNo: input.orderNo,
      tradeNo: input.tradeNo,
    });
  }
  return null;
}

export interface CreateTransactionOptions {
  /**
   * What to do when the row duplicates one already on the books.
   * 'error' (default) → 409, so a person decides. Interactive callers.
   * 'skip'            → return the existing row, the way sourceHash does.
   *                     For importers and background jobs, which must never
   *                     fail a whole batch over a repeat.
   */
  onDuplicate?: 'error' | 'skip';
  /** Rows written by this import job are not duplicates of each other. */
  ignoreImportJobId?: string;
  /**
   * Called instead of an insert when an existing row is returned, so importers
   * can count what they skipped without counting rows before and after.
   */
  onExisting?: (existingId: string, because: 'sourceHash' | 'duplicate') => void;
}

export async function createTransaction(
  userId: string,
  input: CreateTransactionInput,
  opts: CreateTransactionOptions = {},
) {
  await assertPortfolio(userId, input.portfolioId);

  const qty = d(input.quantity);
  const price = d(input.price);
  if (qty.lte(0)) throw new BadRequestError('Quantity must be > 0');
  if (price.lt(0)) throw new BadRequestError('Price cannot be negative');

  // Idempotency gate: if the caller can identify this event deterministically
  // (either an explicit hash or a broker-provided natural key) and we've
  // already ingested it, silently return the existing row. Manual entries
  // without any source tracking have sourceHash=NULL and are exempted from
  // dedup — we can't tell a double-click from two genuine trades.
  const sourceHash = deriveSourceHash(userId, input);
  if (sourceHash) {
    const existing = await prisma.transaction.findUnique({ where: { sourceHash } });
    if (existing) {
      opts.onExisting?.(existing.id, 'sourceHash');
      return toTransactionDTO(existing);
    }
  }

  const refs = await resolveAssetRefs(input);
  const { gross, net } = computeGrossAndNet(input);
  // F&O assetKey requires underlying + type + strike + expiry. For
  // FUTURES/OPTIONS we derive these from the input (stockSymbol or
  // stockName as the underlying source). Falls through to equity scheme
  // for everything else.
  const isFno = input.assetClass === 'FUTURES' || input.assetClass === 'OPTIONS';
  const assetKey = isFno && input.expiryDate
    ? computeAssetKey({
        foUnderlying:
          input.stockSymbol ??
          extractUnderlyingFromAssetName(input.assetName) ??
          input.assetName ??
          'UNKNOWN',
        foInstrumentType:
          input.assetClass === 'FUTURES' ? 'FUTURES' : input.optionType ?? 'CALL',
        foStrikePrice: input.strikePrice ? String(input.strikePrice) : null,
        foExpiryDate: input.expiryDate,
      })
    : computeAssetKey(refs);

  // Second gate, for the same event arriving by a different road: a trade in
  // a CAS, again in a contract note, again typed in. Those carry three
  // different source hashes, so the gate above lets all three through.
  if (!input.allowDuplicate) {
    const dupe = await findDuplicateTransaction(
      {
        portfolioId: input.portfolioId,
        assetKey,
        transactionType: input.transactionType,
        tradeDate: toDateOnly(input.tradeDate),
        quantity: qty.toString(),
        price: price.toString(),
      },
      {
        ignoreImportJobId: opts.ignoreImportJobId,
        naturalKey: { broker: input.broker, orderNo: input.orderNo, tradeNo: input.tradeNo },
      },
    );
    if (dupe) {
      if (opts.onDuplicate === 'skip') {
        const existing = await prisma.transaction.findUnique({ where: { id: dupe.id } });
        if (existing) {
          opts.onExisting?.(existing.id, 'duplicate');
          return toTransactionDTO(existing);
        }
      } else {
        throw new AppError(
          `A ${input.transactionType} of ${qty.toString()} ${refs.assetName ?? input.assetName ?? 'this asset'} at ${price.toString()} on ${formatDateOnly(input.tradeDate)} is already recorded. Record it again only if this is a second, genuine trade.`,
          409,
          'DUPLICATE_TRANSACTION',
          { existingTransactionId: dupe.id },
        );
      }
    }
  }

  const data: Prisma.TransactionUncheckedCreateInput = {
    portfolioId: input.portfolioId,
    assetClass: input.assetClass,
    transactionType: input.transactionType,
    stockId: refs.stockId,
    fundId: refs.fundId,
    assetName: refs.assetName,
    isin: refs.isin,
    assetKey,
    tradeDate: toDateOnly(input.tradeDate),
    settlementDate: input.settlementDate ? toDateOnly(input.settlementDate) : null,
    quantity: qty.toString(),
    price: price.toString(),
    grossAmount: gross.toString(),
    brokerage: d(input.brokerage).toString(),
    stt: d(input.stt).toString(),
    stampDuty: d(input.stampDuty).toString(),
    exchangeCharges: d(input.exchangeCharges).toString(),
    gst: d(input.gst).toString(),
    sebiCharges: d(input.sebiCharges).toString(),
    otherCharges: d(input.otherCharges).toString(),
    netAmount: net.toString(),
    strikePrice: input.strikePrice ? d(input.strikePrice).toString() : null,
    expiryDate: input.expiryDate ? toDateOnly(input.expiryDate) : null,
    optionType: input.optionType ?? null,
    lotSize: input.lotSize ?? null,
    maturityDate: input.maturityDate ? toDateOnly(input.maturityDate) : null,
    interestRate: input.interestRate ? d(input.interestRate).toString() : null,
    interestFrequency: input.interestFrequency ?? null,
    broker: input.broker ?? null,
    exchange: input.exchange ?? null,
    orderNo: input.orderNo ?? null,
    tradeNo: input.tradeNo ?? null,
    narration: input.narration ?? null,
    sourceAdapter: input.sourceAdapter ?? null,
    sourceAdapterVer: input.sourceAdapterVer ?? null,
    sourceHash: sourceHash,
    currency: input.currency ? input.currency.toUpperCase() : null,
    fxRateAtTrade: input.fxRateAtTrade ? d(input.fxRateAtTrade).toString() : null,
    inrEquivalent: input.inrEquivalent ? d(input.inrEquivalent).toString() : null,
  };

  const tx = await prisma.transaction.create({ data });

  await recomputeForAsset(tx.portfolioId, assetKey);

  // Fire-and-forget price refresh so the new holding's current value shows
  // immediately without the user having to click "Refresh".
  const priceable = ['EQUITY', 'ETF', 'MUTUAL_FUND', 'FOREIGN_EQUITY'] as AssetClass[];
  if (priceable.includes(input.assetClass)) {
    updateStockPricesFromYahoo({ onlyHeld: true })
      .then(() => refreshAllHoldingPrices())
      .catch((err) => logger.warn({ err }, '[transaction] background price refresh failed'));
  }

  return toTransactionDTO(tx);
}

export async function updateTransaction(
  userId: string,
  id: string,
  input: Partial<CreateTransactionInput>,
) {
  const existing = await prisma.transaction.findUnique({ where: { id } });
  if (!existing) throw new NotFoundError('Transaction not found');
  await assertPortfolio(userId, existing.portfolioId);

  const targetPortfolioId = input.portfolioId ?? existing.portfolioId;
  if (input.portfolioId && input.portfolioId !== existing.portfolioId) {
    await assertPortfolio(userId, input.portfolioId);
  }

  const merged: CreateTransactionInput = {
    portfolioId: targetPortfolioId,
    assetClass: input.assetClass ?? existing.assetClass,
    transactionType: input.transactionType ?? existing.transactionType,
    tradeDate: input.tradeDate ?? existing.tradeDate.toISOString().slice(0, 10),
    settlementDate:
      input.settlementDate ??
      (existing.settlementDate ? existing.settlementDate.toISOString().slice(0, 10) : undefined),
    quantity: input.quantity ?? existing.quantity.toString(),
    price: input.price ?? existing.price.toString(),

    stockSymbol: input.stockSymbol,
    stockName: input.stockName,
    exchange: input.exchange ?? existing.exchange ?? undefined,
    schemeCode: input.schemeCode,
    schemeName: input.schemeName,
    amcName: input.amcName,
    assetName: input.assetName ?? existing.assetName ?? undefined,
    isin: input.isin ?? existing.isin ?? undefined,

    brokerage: input.brokerage ?? existing.brokerage.toString(),
    stt: input.stt ?? existing.stt.toString(),
    stampDuty: input.stampDuty ?? existing.stampDuty.toString(),
    exchangeCharges: input.exchangeCharges ?? existing.exchangeCharges.toString(),
    gst: input.gst ?? existing.gst.toString(),
    sebiCharges: input.sebiCharges ?? existing.sebiCharges.toString(),
    otherCharges: input.otherCharges ?? existing.otherCharges.toString(),

    strikePrice:
      input.strikePrice ?? (existing.strikePrice ? existing.strikePrice.toString() : undefined),
    expiryDate:
      input.expiryDate ??
      (existing.expiryDate ? existing.expiryDate.toISOString().slice(0, 10) : undefined),
    optionType: input.optionType ?? existing.optionType ?? undefined,
    lotSize: input.lotSize ?? existing.lotSize ?? undefined,
    maturityDate:
      input.maturityDate ??
      (existing.maturityDate ? existing.maturityDate.toISOString().slice(0, 10) : undefined),
    interestRate:
      input.interestRate ??
      (existing.interestRate ? existing.interestRate.toString() : undefined),
    interestFrequency: input.interestFrequency ?? existing.interestFrequency ?? undefined,

    broker: input.broker ?? existing.broker ?? undefined,
    orderNo: input.orderNo ?? existing.orderNo ?? undefined,
    tradeNo: input.tradeNo ?? existing.tradeNo ?? undefined,
    narration: input.narration ?? existing.narration ?? undefined,

    // Forex carry-through. existing.currency/fxRateAtTrade may be null for
    // legacy INR rows; preserve null unless caller overrides.
    currency: input.currency ?? (existing as { currency?: string | null }).currency ?? undefined,
    fxRateAtTrade:
      input.fxRateAtTrade ??
      ((existing as { fxRateAtTrade?: { toString(): string } | null }).fxRateAtTrade
        ? (existing as { fxRateAtTrade: { toString(): string } }).fxRateAtTrade.toString()
        : undefined),
    inrEquivalent:
      input.inrEquivalent ??
      ((existing as { inrEquivalent?: { toString(): string } | null }).inrEquivalent
        ? (existing as { inrEquivalent: { toString(): string } }).inrEquivalent.toString()
        : undefined),
  };

  const qty = d(merged.quantity);
  const price = d(merged.price);
  if (qty.lte(0)) throw new BadRequestError('Quantity must be > 0');
  if (price.lt(0)) throw new BadRequestError('Price cannot be negative');

  // Re-resolve asset refs so changes to assetName/isin/symbol propagate to
  // stockId/fundId and the computed assetKey.
  const refs = await resolveAssetRefs(merged);
  const { gross, net } = computeGrossAndNet(merged);

  const isFno = merged.assetClass === 'FUTURES' || merged.assetClass === 'OPTIONS';
  const newAssetKey =
    isFno && merged.expiryDate
      ? computeAssetKey({
          foUnderlying:
            merged.stockSymbol ??
            extractUnderlyingFromAssetName(merged.assetName) ??
            merged.assetName ??
            'UNKNOWN',
          foInstrumentType:
            merged.assetClass === 'FUTURES' ? 'FUTURES' : merged.optionType ?? 'CALL',
          foStrikePrice: merged.strikePrice ? String(merged.strikePrice) : null,
          foExpiryDate: merged.expiryDate,
        })
      : computeAssetKey(refs);

  // An edit can land on top of a row that already exists — correcting a date
  // or a quantity is exactly how one trade becomes two identical ones.
  if (!input.allowDuplicate) {
    const dupe = await findDuplicateTransaction(
      {
        portfolioId: targetPortfolioId,
        assetKey: newAssetKey,
        transactionType: merged.transactionType,
        tradeDate: toDateOnly(merged.tradeDate),
        quantity: qty.toString(),
        price: price.toString(),
      },
      {
        excludeId: id,
        naturalKey: { broker: merged.broker, orderNo: merged.orderNo, tradeNo: merged.tradeNo },
      },
    );
    if (dupe) {
      throw new AppError(
        `Saving this would match a ${merged.transactionType} of ${qty.toString()} ${refs.assetName ?? merged.assetName ?? 'this asset'} at ${price.toString()} already recorded on ${formatDateOnly(merged.tradeDate)}. Save it only if both are genuine.`,
        409,
        'DUPLICATE_TRANSACTION',
        { existingTransactionId: dupe.id },
      );
    }
  }

  const patch: Prisma.TransactionUncheckedUpdateInput = {
    portfolioId: targetPortfolioId,
    transactionType: merged.transactionType,
    assetClass: merged.assetClass,
    stockId: refs.stockId,
    fundId: refs.fundId,
    assetName: refs.assetName,
    isin: refs.isin,
    assetKey: newAssetKey,
    tradeDate: toDateOnly(merged.tradeDate),
    settlementDate: merged.settlementDate ? toDateOnly(merged.settlementDate) : null,
    quantity: qty.toString(),
    price: price.toString(),
    grossAmount: gross.toString(),
    brokerage: d(merged.brokerage).toString(),
    stt: d(merged.stt).toString(),
    stampDuty: d(merged.stampDuty).toString(),
    exchangeCharges: d(merged.exchangeCharges).toString(),
    gst: d(merged.gst).toString(),
    sebiCharges: d(merged.sebiCharges).toString(),
    otherCharges: d(merged.otherCharges).toString(),
    netAmount: net.toString(),
    strikePrice: merged.strikePrice ? d(merged.strikePrice).toString() : null,
    expiryDate: merged.expiryDate ? toDateOnly(merged.expiryDate) : null,
    optionType: merged.optionType ?? null,
    lotSize: merged.lotSize ?? null,
    maturityDate: merged.maturityDate ? toDateOnly(merged.maturityDate) : null,
    interestRate: merged.interestRate ? d(merged.interestRate).toString() : null,
    interestFrequency: merged.interestFrequency ?? null,
    exchange: merged.exchange ?? null,
    broker: merged.broker ?? null,
    orderNo: merged.orderNo ?? null,
    tradeNo: merged.tradeNo ?? null,
    narration: merged.narration ?? null,
    currency: merged.currency ? merged.currency.toUpperCase() : null,
    fxRateAtTrade: merged.fxRateAtTrade ? d(merged.fxRateAtTrade).toString() : null,
    inrEquivalent: merged.inrEquivalent ? d(merged.inrEquivalent).toString() : null,
  };

  const updated = await prisma.transaction.update({ where: { id }, data: patch });

  const oldAssetKey =
    existing.assetKey ??
    computeAssetKey({
      stockId: existing.stockId,
      fundId: existing.fundId,
      isin: existing.isin,
      assetName: existing.assetName,
    });
  const movedAsset = oldAssetKey !== newAssetKey;
  const movedPortfolio = existing.portfolioId !== updated.portfolioId;
  if (movedAsset || movedPortfolio) {
    // Old (portfolio, assetKey) bucket lost a row → recompute so its
    // projection + capital-gains drop the moved transaction. §5.1 task 10.
    await recomputeForAsset(existing.portfolioId, oldAssetKey);
    await persistCapitalGainsForAsset(existing.portfolioId, oldAssetKey);
  }
  await recomputeForAsset(updated.portfolioId, newAssetKey);
  await persistCapitalGainsForAsset(updated.portfolioId, newAssetKey);

  return toTransactionDTO(updated);
}

export async function deleteTransaction(userId: string, id: string): Promise<void> {
  const existing = await prisma.transaction.findUnique({ where: { id } });
  if (!existing) throw new NotFoundError('Transaction not found');
  await assertPortfolio(userId, existing.portfolioId);

  await prisma.transaction.delete({ where: { id } });

  const assetKey =
    existing.assetKey ??
    computeAssetKey({
      stockId: existing.stockId,
      fundId: existing.fundId,
      isin: existing.isin,
      assetName: existing.assetName,
    });
  await recomputeForAsset(existing.portfolioId, assetKey);
  // Cascade FIFO recompute. onDelete:Cascade wipes CGs tied via
  // sellTransactionId, but CGs referencing this row via the bare-string
  // buyTransactionId would dangle without this — §5.1 task 10 / BUG-004.
  await persistCapitalGainsForAsset(existing.portfolioId, assetKey);
}

export async function getTransaction(userId: string, id: string) {
  const tx = await prisma.transaction.findUnique({
    where: { id },
    include: {
      stock: { select: { symbol: true, name: true, isin: true, exchange: true } },
      fund: { select: { schemeCode: true, schemeName: true, amcName: true, isin: true } },
      photos: { select: { id: true, fileName: true, mimeType: true, sizeBytes: true }, orderBy: { createdAt: 'asc' } },
    },
  });
  if (!tx) throw new NotFoundError('Transaction not found');
  await assertPortfolio(userId, tx.portfolioId);
  return toTransactionDTO(tx);
}

export const TRANSACTION_SORT_KEYS = ['date', 'amount', 'asset', 'type', 'quantity'] as const;
export type TransactionSortKey = (typeof TRANSACTION_SORT_KEYS)[number];

export interface ListTransactionsQuery {
  portfolioId?: string;
  assetClass?: AssetClass;
  transactionType?: TransactionType;
  from?: string;
  to?: string;
  /** Free text: every word must match the asset name, symbol, scheme, AMC, ISIN or broker. */
  q?: string;
  sort?: TransactionSortKey;
  dir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

const MAX_SEARCH_TERMS = 5;

/**
 * "reliance ltd" -> each word must appear somewhere in the row (AND across words, OR across fields), so
 * word order does not matter and "hdfc bluechip" finds "HDFC Top 100 ... Bluechip". Prisma parameterises
 * `contains`, so user text is never interpolated into SQL.
 */
export function searchWhere(q: string | undefined): Prisma.TransactionWhereInput | null {
  const terms = (q ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, MAX_SEARCH_TERMS);
  if (terms.length === 0) return null;
  const has = (t: string) => ({ contains: t, mode: 'insensitive' as const });
  return {
    AND: terms.map((t) => ({
      OR: [
        { assetName: has(t) },
        { isin: has(t) },
        { broker: has(t) },
        { stock: { is: { OR: [{ symbol: has(t) }, { name: has(t) }] } } },
        { fund: { is: { OR: [{ schemeName: has(t) }, { schemeCode: has(t) }, { amcName: has(t) }] } } },
      ],
    })),
  };
}

type SortableRow = {
  tradeDate: Date;
  createdAt: Date;
  transactionType: string;
  netAmount: Prisma.Decimal;
  quantity: Prisma.Decimal;
  assetName: string | null;
  stock?: { name: string } | null;
  fund?: { schemeName: string } | null;
};

const displayName = (r: SortableRow): string => r.stock?.name ?? r.fund?.schemeName ?? r.assetName ?? '';

/** Orders rows by the chosen column; ties fall back to newest-first so paging is stable. */
export function sortTransactionRows<T extends SortableRow>(
  rows: T[],
  sort: TransactionSortKey = 'date',
  dir: 'asc' | 'desc' = 'desc',
): T[] {
  const sign = dir === 'asc' ? 1 : -1;
  const primary = (a: T, b: T): number => {
    switch (sort) {
      case 'amount':
        return a.netAmount.comparedTo(b.netAmount);
      case 'quantity':
        return a.quantity.comparedTo(b.quantity);
      case 'type':
        return a.transactionType.localeCompare(b.transactionType);
      case 'asset':
        return displayName(a).localeCompare(displayName(b), 'en', { sensitivity: 'base' });
      default:
        return a.tradeDate.getTime() - b.tradeDate.getTime();
    }
  };
  return [...rows].sort(
    (a, b) =>
      sign * primary(a, b) ||
      b.tradeDate.getTime() - a.tradeDate.getTime() ||
      b.createdAt.getTime() - a.createdAt.getTime(),
  );
}

/**
 * Most rows one page returns. The API validator already allows 1000, and the
 * FD / Post Office pages ask for 500; this used to clip every request to 200
 * without saying so, so the 201st installment silently vanished from a page
 * that showed "all" transactions. Callers that need everything page through
 * (`pagination.totalPages`).
 */
export const MAX_TRANSACTION_PAGE_SIZE = 1000;

export function resolvePageSize(requested: number | null | undefined): number {
  return requested && requested > 0 ? Math.min(requested, MAX_TRANSACTION_PAGE_SIZE) : 50;
}

/**
 * Sorts the database can apply exactly as `sortTransactionRows` does. `type` is left out (Postgres orders
 * an enum by declaration, the comparator by spelling) and so is `asset` (its key is a joined name).
 */
const DB_SORTABLE = new Set<TransactionSortKey>(['date', 'amount', 'quantity']);

function dbOrderBy(sort: TransactionSortKey, dir: 'asc' | 'desc'): Prisma.TransactionOrderByWithRelationInput[] {
  // Same tie-breaks as the comparator (newest trade, then newest entry), plus id so pages never overlap.
  const tail: Prisma.TransactionOrderByWithRelationInput[] = [{ createdAt: 'desc' }, { id: 'asc' }];
  if (sort === 'amount') return [{ netAmount: dir }, { tradeDate: 'desc' }, ...tail];
  if (sort === 'quantity') return [{ quantity: dir }, { tradeDate: 'desc' }, ...tail];
  return [{ tradeDate: dir }, ...tail];
}

/**
 * One page, paged by the database: reads `pageSize` rows, not the user's whole history. Only for the
 * common case (the caller's own transactions, sorted by date / amount / quantity); anything else returns
 * null and takes the load-everything path below, which is unchanged.
 */
async function listTransactionsPaged(userId: string, q: ListTransactionsQuery, familyId?: string) {
  const sort = q.sort ?? 'date';
  if (!DB_SORTABLE.has(sort)) return null;
  const prepared = await prepareTransactionFilter(userId, q, familyId);
  if (!prepared) return { empty: true as const };
  const { scope, where, include } = prepared;
  if (scope.readableUserIds.some((u) => u !== scope.callerId)) return null;

  const page = q.page && q.page > 0 ? q.page : 1;
  const pageSize = resolvePageSize(q.pageSize);
  const full = { ...where, ...portfolioChildReadableWhere(scope) };
  const [rows, total] = await Promise.all([
    prisma.transaction.findMany({
      where: full,
      include,
      orderBy: dbOrderBy(sort, q.dir ?? 'desc'),
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.transaction.count({ where: full }),
  ]);
  return {
    empty: false as const,
    items: rows.map(toTransactionDTO),
    pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
  };
}

/** Scope, filters and includes shared by the paged and load-everything paths; null = nothing visible. */
async function prepareTransactionFilter(userId: string, q: ListTransactionsQuery, familyId?: string) {
  const scope = await getEffectiveScope(userId, familyId ? { familyId } : {});

  // A CONTRIBUTOR/VIEWER whose visibility excludes the requested asset
  // class outright sees nothing, rather than silently falling back to
  // an unfiltered (and thus over-broad) query.
  if (
    q.assetClass &&
    scope.allowedAssetClasses !== null &&
    !scope.allowedAssetClasses.includes(q.assetClass)
  ) {
    return null;
  }

  const where: Prisma.TransactionWhereInput = {};
  if (q.portfolioId) where.portfolioId = q.portfolioId;
  if (q.assetClass) where.assetClass = q.assetClass;
  else Object.assign(where, assetClassWhere(scope));
  if (q.transactionType) where.transactionType = q.transactionType;
  if (q.from || q.to) {
    where.tradeDate = {};
    if (q.from) (where.tradeDate as any).gte = toDateOnly(q.from);
    if (q.to) (where.tradeDate as any).lte = toDateOnly(q.to);
  }
  const search = searchWhere(q.q);
  if (search) where.AND = [search];

  const include = {
    stock: { select: { symbol: true, name: true, isin: true, exchange: true } },
    fund: { select: { schemeCode: true, schemeName: true, amcName: true, isin: true } },
    photos: { select: { id: true, fileName: true, mimeType: true, sizeBytes: true }, orderBy: { createdAt: 'asc' as const } },
  };
  return { scope, where, include };
}

/** Every row matching the filters, in the requested order (no paging). */
async function loadFilteredTransactions(userId: string, q: ListTransactionsQuery, familyId?: string) {
  const prepared = await prepareTransactionFilter(userId, q, familyId);
  if (!prepared) return [];
  const { scope, where, include } = prepared;

  // Own personal transactions + any family-shared portfolio's transactions
  // are readable in the caller's own RLS context (membership-based policy).
  // Other members' *personal* portfolios need a per-member `runAsUser` fan-
  // out, same as `listPortfoliosWithScope` — the single-owner RLS branch on
  // Transaction only opens for `portfolio.userId = current`.
  const otherUserIds = scope.readableUserIds.filter((u) => u !== scope.callerId);
  // Members who keep a bank account from this viewer: none of their cash rows (statement lines) are shown,
  // in their personal portfolios or in family-shared ones they own (per-item-sharing-spec.md section 15).
  const cashHidden = await ownersWithCashHidden(otherUserIds, scope.callerId);
  const noHiddenCash = cashHidden.size === 0
    ? {}
    : { NOT: { assetClass: 'CASH' as const, portfolio: { userId: { in: [...cashHidden] } } } };

  const [ownRows, ...perMemberRows] = await Promise.all([
    prisma.transaction.findMany({
      where: { ...where, ...portfolioChildReadableWhere(scope), ...noHiddenCash },
      include,
    }),
    ...otherUserIds.map((uid) =>
      runAsUser(uid, () =>
        prisma.transaction.findMany({
          where: { ...where, portfolio: { userId: uid, familyId: null }, ...(cashHidden.has(uid) ? { NOT: { assetClass: 'CASH' as const } } : {}) },
          include,
        }),
      ),
    ),
  ]);

  return sortTransactionRows([...ownRows, ...perMemberRows.flat()], q.sort, q.dir);
}

export async function listTransactions(
  userId: string,
  q: ListTransactionsQuery,
  familyId?: string,
) {
  const paged = await listTransactionsPaged(userId, q, familyId);
  if (paged) {
    if (paged.empty) {
      return { items: [], pagination: { page: q.page && q.page > 0 ? q.page : 1, pageSize: resolvePageSize(q.pageSize), total: 0, totalPages: 1 } };
    }
    return { items: paged.items, pagination: paged.pagination };
  }
  const allRows = await loadFilteredTransactions(userId, q, familyId);

  const page = q.page && q.page > 0 ? q.page : 1;
  const pageSize = resolvePageSize(q.pageSize);
  const skip = (page - 1) * pageSize;
  const rows = allRows.slice(skip, skip + pageSize);

  return {
    items: rows.map(toTransactionDTO),
    pagination: {
      page,
      pageSize,
      total: allRows.length,
      totalPages: Math.max(1, Math.ceil(allRows.length / pageSize)),
    },
  };
}

/** All rows matching the filters, for export. Same filters, search and order as the list. */
export async function listTransactionsForExport(userId: string, q: ListTransactionsQuery, familyId?: string) {
  const rows = await loadFilteredTransactions(userId, q, familyId);
  return rows.map(toTransactionDTO);
}

type TransactionWithRefs = Prisma.TransactionGetPayload<{
  include: {
    stock: { select: { symbol: true; name: true; isin: true; exchange: true } };
    fund: { select: { schemeCode: true; schemeName: true; amcName: true; isin: true } };
  };
}>;

export function toTransactionDTO(tx: TransactionWithRefs | Prisma.TransactionGetPayload<Record<string, never>>) {
  const anyTx = tx as any;
  return {
    id: tx.id,
    portfolioId: tx.portfolioId,
    assetClass: tx.assetClass,
    transactionType: tx.transactionType,
    stockId: tx.stockId,
    fundId: tx.fundId,
    assetKey: (tx as { assetKey?: string | null }).assetKey ?? null,
    assetName: anyTx.stock?.name ?? anyTx.fund?.schemeName ?? tx.assetName ?? null,
    symbol: anyTx.stock?.symbol ?? null,
    schemeCode: anyTx.fund?.schemeCode ?? null,
    amcName: anyTx.fund?.amcName ?? null,
    isin: tx.isin,
    exchange: tx.exchange,
    tradeDate: tx.tradeDate.toISOString().slice(0, 10),
    settlementDate: tx.settlementDate ? tx.settlementDate.toISOString().slice(0, 10) : null,
    // Money + quantity fields leave as strings (§3.2). Prisma's Decimal
    // has a stable .toString() with full precision; we forward that.
    quantity: tx.quantity.toString() as Quantity,
    price: tx.price.toString() as Money,
    grossAmount: tx.grossAmount.toString() as Money,
    brokerage: tx.brokerage.toString() as Money,
    stt: tx.stt.toString() as Money,
    stampDuty: tx.stampDuty.toString() as Money,
    exchangeCharges: tx.exchangeCharges.toString() as Money,
    gst: tx.gst.toString() as Money,
    sebiCharges: tx.sebiCharges.toString() as Money,
    otherCharges: tx.otherCharges.toString() as Money,
    netAmount: tx.netAmount.toString() as Money,
    strikePrice: tx.strikePrice ? (tx.strikePrice.toString() as Money) : null,
    expiryDate: tx.expiryDate ? tx.expiryDate.toISOString().slice(0, 10) : null,
    optionType: tx.optionType,
    lotSize: tx.lotSize,
    maturityDate: tx.maturityDate ? tx.maturityDate.toISOString().slice(0, 10) : null,
    interestRate: tx.interestRate ? tx.interestRate.toString() : null,
    interestFrequency: tx.interestFrequency,
    broker: tx.broker,
    orderNo: tx.orderNo,
    tradeNo: tx.tradeNo,
    narration: tx.narration,
    photos: (anyTx.photos ?? []).map((p: { id: string; fileName: string; mimeType: string; sizeBytes: number }) => ({
      id: p.id,
      fileName: p.fileName,
      mimeType: p.mimeType,
      sizeBytes: p.sizeBytes,
    })),
    currency: anyTx.currency ?? null,
    fxRateAtTrade: anyTx.fxRateAtTrade ? anyTx.fxRateAtTrade.toString() : null,
    inrEquivalent: anyTx.inrEquivalent ? anyTx.inrEquivalent.toString() : null,
    createdAt: tx.createdAt.toISOString(),
    updatedAt: tx.updatedAt.toISOString(),
  };
}
