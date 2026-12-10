import { z } from 'zod';
import { assertAssetsFree } from '../services/fixedAssets.js';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import { vouchers, receiptVouchers, paymentVouchers, documentJournals, customers, suppliers } from '../schema.js';
import { eq, and, desc, sql } from 'drizzle-orm';
import { reserveDocumentNumber, type DbClient } from '../services/PostingEngine.js';
import { assertOpenDays, postAfterSave, postDocument, unpostDocument } from '../services/postingPipeline.js';
import { assertMayReplace, dropApproval, holdForApproval, withApproval } from '../services/approvals.js';
import type { PermissionUser } from '../lib/permissions.js';
import { assertFiscalDay } from '../services/fiscalYears.js';
import {
  assertPostableAccounts, lockVoucher, nextSeriesNumber, removeLiveEffect, saveVoucherEffect, type VoucherSource,
} from '../services/financialPosting.js';
import { documentCurrency } from '../services/baseCurrency.js';

export const vouchersRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    return db.query.vouchers.findMany({
      where: eq(vouchers.orgId, ctx.user.orgId),
      orderBy: [desc(vouchers.createdAt)],
      limit: 100,
    });
  }),

  nextNumber: protectedProcedure
    .input(z.object({ type: z.enum(['receipt', 'payment']) }))
    .query(async ({ ctx, input }) => {
      const last = await db.query.vouchers.findFirst({
        where: and(eq(vouchers.orgId, ctx.user.orgId), eq(vouchers.voucherType, input.type)),
        orderBy: [desc(vouchers.id)],
      });
      const prefix = input.type === 'receipt' ? 'RV' : 'PV';
      const num    = last ? parseInt(last.voucherNumber.replace(/\D/g, '') || '0') + 1 : 1;
      return `${prefix}-${String(num).padStart(4, '0')}`;
    }),

  create: protectedProcedure
    .input(z.object({
      voucherNumber: z.string(),
      voucherType:   z.enum(['receipt', 'payment']),
      voucherDate:   z.string(),
      amount:        z.string(),
      paymentMethod: z.enum(['cash', 'bank', 'credit', 'check', 'other']).default('cash'),
      accountCode:   z.string().optional(),
      accountName:   z.string().optional(),
      partyType:     z.string().optional(),
      partyName:     z.string().optional(),
      description:   z.string().optional(),
      reference:     z.string().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const [v] = await db.insert(vouchers).values({
        ...input,
        orgId:       ctx.user.orgId,
        userId:      ctx.user.id,
        voucherDate: new Date(input.voucherDate),
        status:      'posted',
      }).returning();
      return v;
    }),
});

const voucherFields = {
  voucherDate:     z.date(),
  amount:          z.string().refine((value) => Number(value) > 0, 'المبلغ يجب أن يكون أكبر من صفر'),
  currency:        z.string().optional(), // the book's currency when left out
  exchangeRate:    z.string().optional(),
  paymentMethod:   z.enum(['cash', 'bank', 'credit', 'check', 'other']).default('cash'),
  bankAccount:     z.string().optional(),
  checkNumber:     z.string().optional(),
  description:     z.string().optional(),
  accountId:       z.number({ message: 'اختر الحساب المدين والحساب الدائن' }),
  contraAccountId: z.number({ message: 'اختر الحساب المدين والحساب الدائن' }),
  notes:           z.string().optional(),
  customerId:      z.number().optional(), // whose statement it goes to; not both
  supplierId:      z.number().optional(),
  journalId:       z.number().optional(), // the voucher's book; numbers come from it
  replacedId:      z.number().optional(), // saves over an unposted voucher, which keeps its book and number
};

async function voucherNumber(tx: DbClient, orgId: number, source: VoucherSource, journalId?: number) {
  if (!journalId) {
    return source === 'receipt_voucher'
      ? nextSeriesNumber(tx, orgId, 'receipt_vouchers', 'RV')
      : nextSeriesNumber(tx, orgId, 'payment_vouchers', 'PV');
  }
  const book = await tx.query.documentJournals.findFirst({
    where: and(eq(documentJournals.id, journalId), eq(documentJournals.orgId, orgId)),
  });
  if (book?.docType !== source) throw new Error('دفتر السند غير صحيح');
  return (await reserveDocumentNumber(journalId, orgId, tx)).number;
}

async function checkAccounts(tx: DbClient, orgId: number, input: { accountId: number; contraAccountId: number }) {
  if (input.accountId === input.contraAccountId) throw new Error('الحساب المدين والحساب الدائن لازم يكونوا مختلفين');
  await assertPostableAccounts(tx, orgId, [input.accountId, input.contraAccountId]);
}

/** A voucher is in its branch's currency, which its book carries. */
async function voucherCurrency(tx: DbClient, orgId: number, input: { currency?: string; exchangeRate?: string; journalId?: number }) {
  const book = input.currency || !input.journalId ? null : await tx.query.documentJournals.findFirst({
    where: and(eq(documentJournals.id, input.journalId), eq(documentJournals.orgId, orgId)), columns: { defaultCurrency: true },
  });
  const { currency, baseRate } = await documentCurrency(tx, orgId, { currency: input.currency ?? book?.defaultCurrency ?? undefined, exchangeRate: input.exchangeRate });
  return { currency, baseRate };
}

/** The chosen customer's or supplier's name, checked to be this organization's. */
async function partyName(tx: DbClient, orgId: number, input: { customerId?: number; supplierId?: number }) {
  if (input.customerId && input.supplierId) throw new Error('اختر عميلًا أو موردًا، وليس الاثنين');
  if (!input.customerId && !input.supplierId) return null;
  const found = input.customerId
    ? await tx.query.customers.findFirst({ where: and(eq(customers.id, input.customerId), eq(customers.orgId, orgId)), columns: { name: true } })
    : await tx.query.suppliers.findFirst({ where: and(eq(suppliers.id, input.supplierId!), eq(suppliers.orgId, orgId)), columns: { name: true } });
  if (!found) throw new Error('العميل أو المورد غير موجود');
  return found.name;
}

/** The gift card charge a receipt stands for, and what is on the card. */
const cardCharge = async (tx: DbClient, receiptId: number) => (await tx.execute(sql`
  SELECT m.amount, (SELECT sum(x.amount) FROM loyalty_moves x WHERE x.card_id = c.id) AS balance
  FROM loyalty_moves m JOIN loyalty_cards c ON c.id = m.card_id WHERE m.receipt_id = ${receiptId} FOR UPDATE OF c`)).rows;

/** The unposted voucher being saved over, or null for a new one. */
async function replacedVoucher(tx: DbClient, user: PermissionUser, source: VoucherSource, id: number | undefined) {
  if (!id) return null;
  const voucher = await lockVoucher(tx, source, user.orgId, id);
  if (voucher.isPosted) throw new Error('لا يمكن تعديل سند مرحَّل — يجب فك الترحيل أولاً');
  await assertAssetsFree(tx, user.orgId, { table: source === 'receipt_voucher' ? 'receipt' : 'payment', id: voucher.id });
  await assertOpenDays(tx, user.orgId, voucher.voucherDate);
  await assertMayReplace(user, source, voucher.userId);
  if (source === 'receipt_voucher' && (await cardCharge(tx, id)).length) throw new Error('السند شحن كارت هدية، فلا يتعدل. احذفه واشحن من جديد');
  return voucher;
}

/** The voucher's effect on the accounts, unless it waits for approval. */
async function voucherEffect(tx: DbClient, user: PermissionUser & { name?: string | null }, source: VoucherSource, voucher: Awaited<ReturnType<typeof lockVoucher>>) {
  const held = await holdForApproval(tx, user, {
    table: source === 'receipt_voucher' ? 'receipt' : 'payment', id: voucher.id, screen: source, number: voucher.voucherNumber, date: voucher.voucherDate,
    amount: Number(voucher.amount) * Number(voucher.baseRate), journalId: voucher.journalId,
  });
  if (held) await removeLiveEffect(tx, user.orgId, source, voucher.id);
  else await saveVoucherEffect(tx, source, voucher);
}

/** Posting, unposting and deleting are the same for both kinds of voucher. */
const voucherActions = (source: VoucherSource, engineTable: 'receipt' | 'payment') => ({
  post: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(({ ctx, input }) => postDocument(ctx.user, engineTable, input.id)),

  unpost: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(({ ctx, input }) => unpostDocument(ctx.user, engineTable, input.id)),

  delete: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(({ ctx, input }) => db.transaction(async (tx) => {
      const voucher = await lockVoucher(tx, source, ctx.user.orgId, input.id);
      if (voucher.isPosted) throw new Error('لا يمكن حذف سند مرحَّل — يجب فك الترحيل أولاً');
      await assertAssetsFree(tx, ctx.user.orgId, { table: engineTable, id: voucher.id });
      await assertOpenDays(tx, ctx.user.orgId, voucher.voucherDate);
      if (source === 'receipt_voucher') {
        // Deleting takes the charge off the card, which must still have it.
        const [charge] = await cardCharge(tx, voucher.id);
        if (charge && Number(charge.balance) < Number(charge.amount) - 0.005) throw new Error('الكارت اتصرف منه بعد الشحن، فلا يتحذف سند الشحن');
      }
      await removeLiveEffect(tx, ctx.user.orgId, source, voucher.id);
      await dropApproval(tx, ctx.user.orgId, engineTable, voucher.id);
      const table = source === 'receipt_voucher' ? receiptVouchers : paymentVouchers;
      await tx.delete(table).where(eq(table.id, voucher.id));
      return { success: true };
    })),
});

const receiptInput = z.object({ ...voucherFields, receivedFrom: z.string().optional(), costCenterId: z.number().optional() });

export async function saveReceipt(tx: DbClient, user: PermissionUser & { name?: string | null }, input: z.infer<typeof receiptInput>) {
  const { id: userId, orgId } = user;
  await assertOpenDays(tx, orgId, input.voucherDate);
  await assertFiscalDay(tx, orgId, input.voucherDate);
  await checkAccounts(tx, orgId, input);
  const { replacedId, ...fields } = input;
  const replaced = await replacedVoucher(tx, user, 'receipt_voucher', replacedId);
  const journalId = replaced ? replaced.journalId : input.journalId;
  const values = {
    ...fields, journalId, ...(await voucherCurrency(tx, orgId, { ...input, journalId: journalId ?? undefined })), isPosted: false, status: 'unposted',
    customerId: input.customerId ?? null, supplierId: input.supplierId ?? null,
    bankAccount: input.bankAccount ?? null, checkNumber: input.checkNumber ?? null,
    receivedFrom: await partyName(tx, orgId, input) ?? input.receivedFrom,
  };
  const [voucher] = replaced
    ? await tx.update(receiptVouchers).set(values).where(eq(receiptVouchers.id, replaced.id)).returning()
    : await tx.insert(receiptVouchers).values({ ...values, orgId, userId, voucherNumber: await voucherNumber(tx, orgId, 'receipt_voucher', input.journalId) }).returning();
  await voucherEffect(tx, user, 'receipt_voucher', voucher);
  return voucher;
}

export const receiptVouchersRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    return withApproval(ctx.user.orgId, 'receipt', await db.select().from(receiptVouchers)
      .where(eq(receiptVouchers.orgId, ctx.user.orgId))
      .orderBy(desc(receiptVouchers.createdAt))
      .limit(200));
  }),

  create: protectedProcedure
    .input(receiptInput)
    .mutation(async ({ ctx, input }) => {
      const saved = await db.transaction((tx) => saveReceipt(tx, ctx.user, input));
      return { ...saved, ...(await postAfterSave(ctx.user, 'receipt', saved.id)) };
    }),

  ...voucherActions('receipt_voucher', 'receipt'),
});

export const paymentVouchersRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    return withApproval(ctx.user.orgId, 'payment', await db.select().from(paymentVouchers)
      .where(eq(paymentVouchers.orgId, ctx.user.orgId))
      .orderBy(desc(paymentVouchers.createdAt))
      .limit(200));
  }),

  create: protectedProcedure
    .input(z.object({ ...voucherFields, paidTo: z.string().optional() }))
    .mutation(async ({ ctx, input }) => {
      const { id: userId, orgId } = ctx.user;
      const saved = await db.transaction(async (tx) => {
        await assertOpenDays(tx, orgId, input.voucherDate);
        await assertFiscalDay(tx, orgId, input.voucherDate);
        await checkAccounts(tx, orgId, input);
        const { replacedId, ...fields } = input;
        const replaced = await replacedVoucher(tx, ctx.user, 'payment_voucher', replacedId);
        const journalId = replaced ? replaced.journalId : input.journalId;
        const values = {
          ...fields, journalId, ...(await voucherCurrency(tx, orgId, { ...input, journalId: journalId ?? undefined })), isPosted: false, status: 'unposted',
          customerId: input.customerId ?? null, supplierId: input.supplierId ?? null,
          bankAccount: input.bankAccount ?? null, checkNumber: input.checkNumber ?? null,
          paidTo: await partyName(tx, orgId, input) ?? input.paidTo,
        };
        const [voucher] = replaced
          ? await tx.update(paymentVouchers).set(values).where(eq(paymentVouchers.id, replaced.id)).returning()
          : await tx.insert(paymentVouchers).values({ ...values, orgId, userId, voucherNumber: await voucherNumber(tx, orgId, 'payment_voucher', input.journalId) }).returning();
        await voucherEffect(tx, ctx.user, 'payment_voucher', voucher);
        return voucher;
      });
      return { ...saved, ...(await postAfterSave(ctx.user, 'payment', saved.id)) };
    }),

  ...voucherActions('payment_voucher', 'payment'),
});
