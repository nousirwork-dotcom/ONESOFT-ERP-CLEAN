import { randomInt } from 'node:crypto';
import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { protectedProcedure, router } from '../trpc.js';
import { db } from '../db.js';
import { COUNTED, findCard, GIFT, loyaltySettings, loyaltySettingsSchema, pointsOf } from '../services/loyalty.js';
import { assertPostableAccounts } from '../services/financialPosting.js';
import { postAfterSave } from '../services/postingPipeline.js';
import { saveReceipt } from './vouchers.js';

const id = z.number().int().positive();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** Without letters and digits that look alike. */
const newCode = () => Array.from({ length: 12 }, () => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[randomInt(31)]).join('').replace(/(.{4})(?=.)/g, '$1-');

export const loyaltyRouter = router({
  settings: protectedProcedure.query(({ ctx }) => loyaltySettings(ctx.user.orgId)),

  saveSettings: protectedProcedure.input(loyaltySettingsSchema.extend({ cardAccountId: id.nullable() })).mutation(({ ctx, input }) => db.transaction(async (tx) => {
    const { orgId } = ctx.user;
    const { cardAccountId, ...settings } = input;
    const before = await loyaltySettings(orgId, tx);
    if (settings.cardsOn && !cardAccountId) throw new Error('حدد حساب كروت الهدايا الأول');
    if (cardAccountId) await assertPostableAccounts(tx, orgId, [cardAccountId]);
    if (before.cardAccountId && before.cardAccountId !== cardAccountId) {
      // The old account still owes what is on the cards.
      const { rows } = await tx.execute(sql`SELECT 1 FROM loyalty_moves WHERE org_id = ${orgId} AND card_id IS NOT NULL LIMIT 1`);
      if (rows.length) throw new Error('حساب الكروت عليه حركات، فلا يتغير');
    }
    await tx.execute(sql`
      INSERT INTO loyalty_settings (org_id, settings, card_account_id) VALUES (${orgId}, ${JSON.stringify(settings)}::jsonb, ${cardAccountId}::int)
      ON CONFLICT (org_id) DO UPDATE SET settings = EXCLUDED.settings, card_account_id = EXCLUDED.card_account_id`);
    const { rows: methods } = await tx.execute(sql`
      UPDATE payment_methods SET is_active = ${settings.cardsOn}, is_visible = ${settings.cardsOn}, account_id = ${cardAccountId}::int WHERE org_id = ${orgId} AND code = ${GIFT} RETURNING id`);
    if (!methods.length && settings.cardsOn) {
      await tx.execute(sql`
        INSERT INTO payment_methods (org_id, code, name_ar, name_en, icon, color, bg_color, account_id, is_built_in, sort_order)
        VALUES (${orgId}, ${GIFT}, 'كارت هدية / محفظة', 'Gift card / wallet', 'wallet', '#BE185D', '#FDF2F8', ${cardAccountId}::int, true, 8)`);
    }
    return { success: true };
  })),

  /** What a customer has to spend, for the invoice. */
  customer: protectedProcedure.input(z.object({ customerId: id })).query(async ({ ctx, input }) => {
    const { rows: [customer] } = await db.execute(sql`SELECT 1 FROM customers WHERE id = ${input.customerId} AND org_id = ${ctx.user.orgId}`);
    if (!customer) throw new Error('العميل غير موجود');
    const settings = await loyaltySettings(ctx.user.orgId);
    const { rows: [wallet] } = await db.execute(sql`SELECT code FROM loyalty_cards WHERE customer_id = ${input.customerId} AND kind = 'wallet' AND is_active`);
    return { pointsOn: settings.pointsOn, points: await pointsOf(db, input.customerId), pointValue: settings.pointValue, minPoints: settings.minPoints, wallet: (wallet?.code as string | undefined) ?? null };
  }),

  /** A card by its code, to pay with. */
  card: protectedProcedure.input(z.object({ code: z.string().trim().min(1).max(40) })).query(async ({ ctx, input }) => {
    const card = await findCard(db, ctx.user.orgId, input.code);
    if (!card?.isActive) return null;
    return { balance: card.balance, kind: card.kind, customerId: card.customerId, expired: !!card.expiresOn && card.expiresOn < new Date().toLocaleDateString('en-CA') };
  }),

  points: protectedProcedure.query(async ({ ctx }) => {
    const { rows } = await db.execute(sql`
      SELECT c.id, c.name, sum(m.amount)::float8 AS points, COALESCE(sum(m.amount) FILTER (WHERE m.amount > 0), 0)::float8 AS earned, to_char(max(m.created_at), 'YYYY-MM-DD') AS last
      FROM loyalty_moves m JOIN customers c ON c.id = m.customer_id WHERE m.org_id = ${ctx.user.orgId} GROUP BY c.id ORDER BY points DESC LIMIT 1000`);
    return rows as Array<{ id: number; name: string; points: number; earned: number; last: string }>;
  }),

  cards: protectedProcedure.query(async ({ ctx }) => {
    const { rows } = await db.execute(sql`
      SELECT c.id, c.kind, c.code, u.name AS customer, to_char(c.expires_on, 'YYYY-MM-DD') AS "expiresOn", c.is_active AS "isActive",
        COALESCE(sum(m.amount) FILTER (WHERE ${COUNTED}), 0)::float8 AS balance, COALESCE(sum(m.amount) FILTER (WHERE m.amount > 0), 0)::float8 AS charged
      FROM loyalty_cards c LEFT JOIN customers u ON u.id = c.customer_id LEFT JOIN loyalty_moves m ON m.card_id = c.id
      WHERE c.org_id = ${ctx.user.orgId} GROUP BY c.id, u.name ORDER BY c.id DESC LIMIT 1000`);
    return rows as Array<{ id: number; kind: 'gift' | 'wallet'; code: string; customer: string | null; expiresOn: string | null; isActive: boolean; balance: number; charged: number }>;
  }),

  moves: protectedProcedure.input(z.object({ customerId: id.optional(), cardId: id.optional() })).query(async ({ ctx, input }) => {
    const { rows } = await db.execute(sql`
      SELECT m.id, m.amount::float8 AS amount, m.reason, to_char(m.created_at, 'YYYY-MM-DD HH24:MI') AS at, u.name AS "user", NOT ${COUNTED} AS waiting
      FROM loyalty_moves m LEFT JOIN users u ON u.id = m.user_id
      WHERE m.org_id = ${ctx.user.orgId} AND (m.customer_id = ${input.customerId ?? 0} OR m.card_id = ${input.cardId ?? 0}) ORDER BY m.id DESC LIMIT 300`);
    return rows as Array<{ id: number; amount: number; reason: string; at: string; user: string | null; waiting: boolean }>;
  }),

  /** A correction by hand, with its reason. */
  adjustPoints: protectedProcedure.input(z.object({ customerId: id, amount: z.number().int().refine((value) => value !== 0, 'اكتب عدد النقاط'), reason: z.string().trim().min(1, 'اكتب السبب').max(200) }))
    .mutation(({ ctx, input }) => db.transaction(async (tx) => {
      const { rows } = await tx.execute(sql`SELECT id FROM customers WHERE id = ${input.customerId} AND org_id = ${ctx.user.orgId} FOR UPDATE`);
      if (!rows.length) throw new Error('العميل غير موجود');
      if (input.amount < 0 && await pointsOf(tx, input.customerId) + input.amount < 0) throw new Error('نقاط العميل أقل من كده');
      await tx.execute(sql`INSERT INTO loyalty_moves (org_id, customer_id, amount, reason, user_id) VALUES (${ctx.user.orgId}, ${input.customerId}, ${input.amount}, ${`تعديل: ${input.reason}`.slice(0, 200)}, ${ctx.user.id})`);
      return { success: true };
    })),

  /** A new card, or money on one there is: a receipt voucher, and the same amount on the card. */
  addCharge: protectedProcedure.input(z.object({
    cardId: id.optional(), kind: z.enum(['gift', 'wallet']).default('gift'), code: z.string().trim().max(40).optional(), customerId: id.nullable().optional(), expiresOn: day.nullable().optional(),
    amount: z.number().positive('اكتب المبلغ'), cashAccountId: id, journalId: id.optional(),
  })).mutation(async ({ ctx, input }) => {
    const { orgId } = ctx.user;
    const saved = await db.transaction(async (tx) => {
      const settings = await loyaltySettings(orgId, tx);
      if (!settings.cardsOn || !settings.cardAccountId) throw new Error('فعّل كروت الهدايا وحدد حسابها من الإعدادات الأول');
      let card: { id: number; code: string; customerId: number | null };
      if (input.cardId) {
        const { rows: [found] } = await tx.execute(sql`SELECT id, code, customer_id AS "customerId", is_active FROM loyalty_cards WHERE id = ${input.cardId} AND org_id = ${orgId} FOR UPDATE`);
        if (!found?.is_active) throw new Error('الكارت غير موجود أو موقوف');
        card = found as typeof card;
      } else {
        if (input.kind === 'wallet' && !input.customerId) throw new Error('اختر صاحب المحفظة');
        const code = input.code || newCode();
        const { rows: [same] } = await tx.execute(sql`
          SELECT upper(code) = upper(${code}) AS code FROM loyalty_cards WHERE org_id = ${orgId} AND (upper(code) = upper(${code}) OR (${input.kind === 'wallet'} AND kind = 'wallet' AND customer_id = ${input.customerId ?? null}::int)) LIMIT 1`);
        if (same) throw new Error(same.code ? 'كود الكارت مستخدم' : 'العميل له محفظة. اشحنها من القائمة');
        const { rows: [created] } = await tx.execute(sql`
          INSERT INTO loyalty_cards (org_id, kind, code, customer_id, expires_on) VALUES (${orgId}, ${input.kind}, ${code}, ${input.customerId ?? null}::int, ${input.expiresOn ?? null}::date) RETURNING id, code, customer_id AS "customerId"`);
        card = created as typeof card;
      }
      // Not named after the customer: the money is on the card, not off what they owe.
      const receipt = await saveReceipt(tx, ctx.user, {
        voucherDate: new Date(), amount: input.amount.toFixed(4), paymentMethod: 'cash', accountId: input.cashAccountId, contraAccountId: settings.cardAccountId, journalId: input.journalId,
        currency: await baseCode(orgId), receivedFrom: `كارت ${card.code}`, description: `شحن كارت ${card.code}`,
      });
      await tx.execute(sql`INSERT INTO loyalty_moves (org_id, card_id, amount, reason, receipt_id, user_id) VALUES (${orgId}, ${card.id}, ${input.amount.toFixed(4)}, ${`شحن بسند ${receipt.voucherNumber}`}, ${receipt.id}, ${ctx.user.id})`);
      return { code: card.code, receiptId: receipt.id, voucherNumber: receipt.voucherNumber };
    });
    return { ...saved, ...(await postAfterSave(ctx.user, 'receipt', saved.receiptId)) };
  }),

  setActive: protectedProcedure.input(z.object({ id, isActive: z.boolean() })).mutation(async ({ ctx, input }) => {
    await db.execute(sql`UPDATE loyalty_cards SET is_active = ${input.isActive} WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`);
    return { success: true };
  }),
});

async function baseCode(orgId: number): Promise<string | undefined> {
  const { rows: [row] } = await db.execute(sql`SELECT code FROM currencies WHERE org_id = ${orgId} AND is_base LIMIT 1`);
  return row?.code as string | undefined;
}
