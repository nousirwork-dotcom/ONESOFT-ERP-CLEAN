import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db.js';
import type { DbClient } from './PostingEngine.js';

/**
 * Loyalty points, gift cards and wallets. Points are earned on what a customer
 * pays before tax and taken back with a return; spent, they are a discount on
 * the invoice. Cards hold money: charging one is a receipt voucher against the
 * cards account, and paying with one is the payment method GIFT, which posts to
 * the same account. Balances are in the base currency.
 */

/** The payment method's code, also its key in an invoice's payment breakdown. */
export const GIFT = 'GIFT';

export const loyaltySettingsSchema = z.object({
  pointsOn: z.boolean().default(false),
  /** One point for each this much bought before tax. */
  amountPerPoint: z.number().positive('حدد كل كام ريال بنقطة').default(10),
  /** What a point is worth when spent. */
  pointValue: z.number().positive('حدد قيمة النقطة').default(0.1),
  minPoints: z.number().int().min(0).default(0),
  cardsOn: z.boolean().default(false),
});
export type LoyaltySettings = z.infer<typeof loyaltySettingsSchema> & { cardAccountId: number | null };

export async function loyaltySettings(orgId: number, tx: DbClient = db): Promise<LoyaltySettings> {
  const { rows: [row] } = await tx.execute(sql`SELECT settings, card_account_id FROM loyalty_settings WHERE org_id = ${orgId}`);
  return { ...loyaltySettingsSchema.parse(row?.settings ?? {}), cardAccountId: row?.card_account_id ? Number(row.card_account_id) : null };
}

/** A charge whose receipt waits for approval is not money yet. */
export const COUNTED = sql`(m.receipt_id IS NULL OR NOT onesoft_is_held('receipt', m.receipt_id))`;

export async function pointsOf(tx: DbClient, customerId: number, exceptInvoice?: number | null): Promise<number> {
  const { rows: [row] } = await tx.execute(sql`SELECT COALESCE(sum(amount), 0) AS points FROM loyalty_moves WHERE customer_id = ${customerId} AND invoice_id IS DISTINCT FROM ${exceptInvoice ?? 0}::int`);
  return Number(row.points);
}

export type Card = { id: number; kind: 'gift' | 'wallet'; code: string; customerId: number | null; isActive: boolean; expiresOn: string | null; balance: number };
export async function findCard(tx: DbClient, orgId: number, code: string, exceptInvoice?: number | null, lock = false): Promise<Card | undefined> {
  if (lock) await tx.execute(sql`SELECT id FROM loyalty_cards WHERE org_id = ${orgId} AND upper(code) = upper(${code.trim()}) FOR UPDATE`);
  const { rows: [row] } = await tx.execute(sql`
    SELECT c.id, c.kind, c.code, c.customer_id AS "customerId", c.is_active AS "isActive", to_char(c.expires_on, 'YYYY-MM-DD') AS "expiresOn",
      (SELECT COALESCE(sum(m.amount), 0) FROM loyalty_moves m WHERE m.card_id = c.id AND ${COUNTED} AND m.invoice_id IS DISTINCT FROM ${exceptInvoice ?? 0}::int)::float8 AS balance
    FROM loyalty_cards c WHERE c.org_id = ${orgId} AND upper(c.code) = upper(${code.trim()})`);
  return row as Card | undefined;
}

type Sale = { id: number; invoiceType: string; status: string | null; customerId: number | null; total: string | null; taxAmount: string | null; baseRate: string; invoiceNumber: string };

/**
 * Sets an invoice's loyalty moves, replacing what it had. `spent` is the money
 * the points took off, `gift` the card that paid and how much, both in the
 * invoice's currency. Left undefined, what the invoice spent before stays.
 */
export async function applyLoyalty(tx: DbClient, user: { id: number; orgId: number }, sale: Sale, use: { spent?: number; gift?: { code: string; amount: number } | null } = {}) {
  const { orgId } = user;
  const settings = await loyaltySettings(orgId, tx);
  const add = (target: { customerId?: number; cardId?: number }, amount: number, reason: string) => tx.execute(sql`
    INSERT INTO loyalty_moves (org_id, customer_id, card_id, amount, reason, invoice_id, user_id)
    VALUES (${orgId}, ${target.customerId ?? null}::int, ${target.cardId ?? null}::int, ${amount.toFixed(4)}, ${reason}, ${sale.id}, ${user.id})`);
  const live = sale.status !== 'draft' && sale.status !== 'cancelled';
  const rate = Number(sale.baseRate) || 1;

  if (!live || use.gift !== undefined) {
    await tx.execute(sql`DELETE FROM loyalty_moves WHERE invoice_id = ${sale.id} AND card_id IS NOT NULL`);
    if (live && use.gift && use.gift.amount > 0) {
      const amount = use.gift.amount * rate;
      const card = await findCard(tx, orgId, use.gift.code, null, true);
      if (!settings.cardsOn || !settings.cardAccountId) throw new Error('كروت الهدايا مش متفعّلة');
      if (!card || !card.isActive) throw new Error('الكارت غير موجود أو موقوف');
      if (card.expiresOn && card.expiresOn < new Date().toLocaleDateString('en-CA')) throw new Error(`الكارت انتهى في ${card.expiresOn}`);
      if (card.kind === 'wallet' && card.customerId !== sale.customerId) throw new Error('المحفظة دي لعميل تاني');
      if (card.balance < amount - 0.005) throw new Error(`رصيد الكارت ${card.balance.toFixed(2)} أقل من المطلوب ${amount.toFixed(2)}`);
      await add({ cardId: card.id }, -amount, `دفع ${sale.invoiceNumber}`);
    }
  }

  const { customerId } = sale;
  // Points follow the customer, so two sales of the same one wait for each other.
  if (customerId) await tx.execute(sql`SELECT id FROM customers WHERE id = ${customerId} FOR UPDATE`);
  const spentBefore = use.spent === undefined
    ? -Number((await tx.execute(sql`SELECT COALESCE(sum(amount), 0) AS n FROM loyalty_moves WHERE invoice_id = ${sale.id} AND customer_id = ${customerId ?? 0} AND reason LIKE 'استبدال%'`)).rows[0].n) : 0;
  await tx.execute(sql`DELETE FROM loyalty_moves WHERE invoice_id = ${sale.id} AND customer_id IS NOT NULL`);
  if (!live || !customerId || !settings.pointsOn) return;
  const spent = use.spent === undefined ? spentBefore : Math.ceil(((use.spent * rate) / settings.pointValue) - 1e-6);
  if (spent > 0) {
    if (await pointsOf(tx, customerId) < spent) throw new Error('نقاط العميل أقل من المطلوب استبداله');
    await add({ customerId }, -spent, `استبدال في ${sale.invoiceNumber}`);
  }
  const sign = sale.invoiceType === 'sale' ? 1 : ['return', 'credit_note'].includes(sale.invoiceType) ? -1 : 0;
  const earned = sign * Math.floor((((Number(sale.total) - Number(sale.taxAmount ?? 0)) * rate) / settings.amountPerPoint) + 1e-6);
  if (earned) await add({ customerId }, earned, `${sign > 0 ? 'مشتريات' : 'مرتجع'} ${sale.invoiceNumber}`);
}

/** The money asked points take off, or why they cannot. */
export async function pointsToSpend(orgId: number, customerId: number | null | undefined, points: number, exceptInvoice?: number | null): Promise<{ value: number; error: string | null }> {
  if (!points) return { value: 0, error: null };
  const no = (error: string) => ({ value: 0, error });
  const settings = await loyaltySettings(orgId);
  if (!settings.pointsOn) return no('نقاط الولاء مش متفعّلة');
  const { rows: [customer] } = await db.execute(sql`SELECT id FROM customers WHERE id = ${customerId ?? 0} AND org_id = ${orgId}`);
  if (!customer) return no('اختر العميل عشان تستبدل نقاطه');
  const balance = await pointsOf(db, Number(customer.id), exceptInvoice);
  if (points > balance) return no(`نقاط العميل ${balance} بس`);
  if (points < settings.minPoints) return no(`أقل استبدال ${settings.minPoints} نقطة`);
  return { value: points * settings.pointValue, error: null };
}
