import { and, eq } from 'drizzle-orm';
import { TRPCError } from '@trpc/server';
import { currencies, warehouses } from '../schema.js';
import type { DbClient } from './PostingEngine.js';

/**
 * Documents are stored in their own currency; accounts, stock cost and party
 * balances are in the base currency. A document's `baseRate` joins the two.
 */

const refuse = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message });

export async function baseCurrencyCode(client: DbClient, orgId: number): Promise<string> {
  const base = await client.query.currencies.findFirst({
    where: and(eq(currencies.orgId, orgId), eq(currencies.isBase, true)),
    columns: { code: true },
  });
  return base?.code ?? 'SAR';
}

/** The currency a branch works in. */
export async function branchCurrency(client: DbClient, orgId: number, warehouseId: number | null | undefined): Promise<string> {
  const branch = warehouseId ? await client.query.warehouses.findFirst({
    where: and(eq(warehouses.id, warehouseId), eq(warehouses.orgId, orgId)), columns: { currency: true },
  }) : null;
  return branch?.currency ?? baseCurrencyCode(client, orgId);
}

type Stored = { currency: string | null; exchangeRate: string | null; baseRate: string } | null | undefined;

/**
 * The currency and rate to store on a document being saved. A document that
 * returns or corrects another one uses that one's rate, so they cancel out.
 */
export async function documentCurrency(
  client: DbClient,
  orgId: number,
  input: { currency?: string; exchangeRate?: string },
  stored?: Stored,
  source?: Stored,
) {
  if (source) {
    return { currency: source.currency ?? 'SAR', exchangeRate: source.exchangeRate ?? '1', baseRate: source.baseRate };
  }
  const base = await baseCurrencyCode(client, orgId);
  const currency = (input.currency || stored?.currency || base).toUpperCase();
  if (currency === base) return { currency, exchangeRate: '1', baseRate: '1' };
  const row = await client.query.currencies.findFirst({
    where: and(eq(currencies.orgId, orgId), eq(currencies.code, currency)),
  });
  if (!row) throw refuse(`العملة ${currency} غير موجودة في شاشة العملات`);
  if (!row.isActive && stored?.currency !== currency) throw refuse(`العملة ${row.nameAr} موقوفة`);
  const typed = input.exchangeRate ?? (stored?.currency === currency ? stored.exchangeRate : null) ?? row.exchangeRate;
  const rate = Number(typed);
  if (!Number.isFinite(rate) || rate <= 0) throw refuse('سعر الصرف يجب أن يكون أكبر من صفر');
  return { currency, exchangeRate: String(typed), baseRate: rate.toFixed(6) };
}

type Amounts = {
  baseRate: string;
  subtotal: string | null; discountAmount: string | null; taxAmount: string | null;
  total: string | null; paidAmount: string | null; remainingAmount: string | null;
};

/** The same invoice with its header amounts in the base currency, for its entry. */
export function inBaseCurrency<T extends Amounts>(invoice: T): T {
  const rate = Number(invoice.baseRate ?? 1);
  if (rate === 1) return invoice;
  const convert = (value: unknown) => (Number(value ?? 0) * rate).toFixed(4);
  const breakdown = (invoice as { paymentBreakdown?: unknown }).paymentBreakdown;
  return {
    ...invoice,
    baseRate: '1',
    subtotal: convert(invoice.subtotal), discountAmount: convert(invoice.discountAmount),
    taxAmount: convert(invoice.taxAmount), total: convert(invoice.total),
    paidAmount: convert(invoice.paidAmount), remainingAmount: convert(invoice.remainingAmount),
    ...(breakdown && typeof breakdown === 'object'
      ? { paymentBreakdown: Object.fromEntries(Object.entries(breakdown).map(([k, v]) => [k, Number(convert(v))])) }
      : {}),
  };
}
