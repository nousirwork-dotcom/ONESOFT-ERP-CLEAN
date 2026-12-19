import { z } from 'zod';
import { assertNoTemplates } from '../lib/variants.js';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import { stockVouchers, stockVoucherItems, products, documentJournals, warehouses } from '../schema.js';
import { TRPCError } from '@trpc/server';
import { eq, and, desc, sql, inArray, like } from 'drizzle-orm';
import { reserveDocumentNumber, type DbClient } from '../services/PostingEngine.js';
import { assertOpenDays, postAfterSave, postDocument, unpostDocument } from '../services/postingPipeline.js';
import { assertMayReplace, dropApproval, holdForApproval, withApproval } from '../services/approvals.js';
import { assertFiscalDay } from '../services/fiscalYears.js';
import { hidesCost, inBranches } from '../lib/permissions.js';
import { removeStockVoucherEffects, saveStockVoucherEffects } from '../services/stockVoucherPosting.js';
import { documentDelivery, saveVoucherFromDocument } from '../services/documentStock.js';
import { acceptTransfer, assertCanSend, cancelTransfer, incomingTransfers, receiptStatusFor, rejectTransfer, transferDetails, waitingCount } from '../services/transferReceipt.js';

import { categoryOf, systemBookIds } from '../../../client-app/src/shared/lib/bookCategories.js';

const voucherType = z.enum(['receipt', 'issue', 'transfer', 'revaluation']);

/**
 * The warehouse's books for manual vouchers of a type: «التصنيف», each posting to
 * its own accounts (a damaged goods issue to its own, say). Never one that invoices
 * issue their generated vouchers into: its accounts are set for them.
 */
async function manualVoucherBooks(client: DbClient, orgId: number, warehouseId: number | null, type: z.infer<typeof voucherType>) {
  const docTypes = type === 'transfer' ? ['stock_transfer'] : type === 'revaluation' ? ['inventory_revaluation'] : [`stock_${type}_items`, `stock_${type}`];
  const books = await client.query.documentJournals.findMany({
    where: and(eq(documentJournals.orgId, orgId), eq(documentJournals.isActive, true)),
    orderBy: (book, { asc }) => [asc(book.sortOrder), asc(book.code), asc(book.id)],
  });
  // Every stock book of the type, those invoices issue into too: a manual voucher may take any, by its category
  // (one an invoice issues into is named for that, «تكلفة المبيعات», until the user names it).
  const generated = systemBookIds(books);
  return books.filter((book) => (warehouseId === null || book.warehouseId === warehouseId) && docTypes.includes(book.docType))
    .map((book) => Object.assign(book, { linked: generated.has(book.id) }))
    // The ordinary books first: a voucher with no category chosen takes one of them, not one invoices issue into.
    .sort((x, y) => Number(x.linked) - Number(y.linked));
}
/** The one asked for, when it is one of them; else the first. */
async function manualVoucherBook(client: DbClient, orgId: number, warehouseId: number, type: z.infer<typeof voucherType>, journalId?: number | null) {
  const books = await manualVoucherBooks(client, orgId, warehouseId, type);
  if (journalId && !books.some((book) => book.id === journalId)) throw new TRPCError({ code: 'BAD_REQUEST', message: 'التصنيف المختار ليس من دفاتر سندات هذا المخزن' });
  // One invoices issue into is taken only when chosen; otherwise the first ordinary book, or none (the general numbering).
  return books.find((book) => book.id === journalId) ?? books.find((book) => !book.linked) ?? null;
}

export const stockVouchersRouter = router({
  /** «التصنيف»: the manual books of a type of voucher, every warehouse's, with their categories. */
  books: protectedProcedure
    .input(z.object({ type: voucherType }))
    .query(async ({ ctx, input }) => (await manualVoucherBooks(db, ctx.user.orgId, null, input.type))
      .map((book) => ({ id: book.id, name: book.name, prefix: book.numberPrefix ?? '', warehouseId: book.warehouseId, category: categoryOf(book, book.linked) }))),

  /** The number a new voucher of this warehouse's book would get: shown, not taken (saving takes it). */
  previewNumber: protectedProcedure
    .input(z.object({ warehouseId: z.number(), type: voucherType.default('receipt'), journalId: z.number().int().optional() }))
    .query(async ({ ctx, input }) => {
      const journal = await manualVoucherBook(db, ctx.user.orgId, input.warehouseId, input.type, input.journalId);
      if (!journal) return null;
      const seq = journal.currentSeq === 0 ? journal.firstNumber : Math.max(journal.currentSeq + journal.increment, journal.firstNumber);
      return { journalId: journal.id, voucherNumber: `${journal.numberPrefix ?? ''}${journal.includeYear ? new Date().getFullYear() + '-' : ''}${String(seq).padStart(journal.numDigits ?? 6, '0')}` };
    }),

  reserveNumber: protectedProcedure
    .input(z.object({ warehouseId: z.number(), type: voucherType.default('receipt'), journalId: z.number().int().optional() }))
    .mutation(async ({ ctx, input }) => {
      const journal = await manualVoucherBook(db, ctx.user.orgId, input.warehouseId, input.type, input.journalId);
      if (!journal) throw new Error('لا يوجد دفتر سندات يدوي مرتبط بالمخزن المحدد. أضفه من الإعدادات ← دفاتر المستندات');
      const [updated] = await db.update(documentJournals).set({
        // Past the book's last number nothing is given.
        currentSeq: sql`CASE WHEN ${documentJournals.currentSeq} = 0
            THEN ${documentJournals.firstNumber}
            ELSE GREATEST(${documentJournals.currentSeq} + ${documentJournals.increment}, ${documentJournals.firstNumber})
          END`,
        updatedAt: new Date(),
      }).where(and(
        eq(documentJournals.id, journal.id),
        eq(documentJournals.orgId, ctx.user.orgId),
        eq(documentJournals.isActive, true),
      )).returning();
      if (!updated) throw new Error('تعذر حجز رقم السند');
      if ((updated.currentSeq ?? 0) > (updated.lastNumber ?? Number.MAX_SAFE_INTEGER)) throw new Error(`انتهى تسلسل دفتر المستند: ${updated.name}`);
      const seq = updated.currentSeq ?? updated.firstNumber ?? 1;
      const number = `${updated.numberPrefix ?? 'SV-IN'}${updated.includeYear ? new Date().getFullYear() + '-' : ''}${String(seq).padStart(updated.numDigits ?? 6, '0')}`;
      return { journalId: updated.id, warehouseId: updated.warehouseId, voucherNumber: number };
    }),
  list: protectedProcedure
    .input(z.object({ type: voucherType.optional() }).optional())
    .query(async ({ ctx, input }) => {
      const conds = [eq(stockVouchers.orgId, ctx.user.orgId)];
      if (input?.type) conds.push(eq(stockVouchers.type, input.type));
      return withApproval(ctx.user.orgId, 'stock', await inBranches(ctx.user, await db.query.stockVouchers.findMany({
        where: and(...conds),
        orderBy: [desc(stockVouchers.createdAt)],
        limit: 200,
      }), (row) => row.warehouseId));
    }),

  get: protectedProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ ctx, input }) => {
      const v = await db.query.stockVouchers.findFirst({
        where: and(eq(stockVouchers.id, input.id), eq(stockVouchers.orgId, ctx.user.orgId)),
      });
      if (!v) throw new Error('السند غير موجود');
      const items = await db.query.stockVoucherItems.findMany({ where: eq(stockVoucherItems.voucherId, input.id) });
      return { ...v, items };
    }),

  create: protectedProcedure
    .input(z.object({
      type:        voucherType,
      replacedId:  z.number().optional(), // saves over an unposted voucher, which keeps its type, book and number
      warehouseId: z.number(),
      toWarehouseId: z.number().optional(), // transfers: the receiving warehouse
      branchId:    z.number().optional(),
      supplierId:  z.number().optional(),
      reason:      z.string().optional(),
      notes:       z.string().optional(),
       voucherDate: z.string().optional(),
       sourceDocType: z.string().optional(),
       sourceDocNumber: z.string().optional(),
       voucherNumber: z.string().optional(),
       sourceJournalId: z.number().optional(),
       receiverUserId: z.number().optional(),
      items: z.array(z.object({
        productId:   z.number(),
        productName: z.string().optional(),
        quantity:    z.string(),
        unitCost:    z.string(),
        totalCost:   z.string(),
         productCode: z.string().optional(),
         unit: z.string().optional(),
         batchNumber: z.string().optional(),
         expiryDate: z.string().optional(),
      })),
    }))
    .mutation(async ({ ctx, input }) => {
      const { items, replacedId, ...rest } = input;
      if (!items.length) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'أضف صنفًا واحدًا على الأقل' });
      }

      // A revaluation sets each item's cost once; its quantity is what is posted when it posts.
      const revaluing = rest.type === 'revaluation';
      if (revaluing && new Set(items.map((item) => item.productId)).size !== items.length) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'الصنف مكرر في سند التقييم' });
      }
      if (rest.type === 'transfer' && (!rest.toWarehouseId || rest.toWarehouseId === rest.warehouseId)) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'اختر مخزنًا مستلمًا مختلفًا عن المخزن المحوِّل' });
      }

      const saved = await db.transaction(async (tx) => {
        await assertOpenDays(tx, ctx.user.orgId, rest.voucherDate ?? new Date());
        await assertFiscalDay(tx, ctx.user.orgId, rest.voucherDate);
        const warehouseIds = [rest.warehouseId, ...(rest.type === 'transfer' ? [rest.toWarehouseId!] : [])];
        const warehouseRows = await tx.query.warehouses.findMany({
          where: and(eq(warehouses.orgId, ctx.user.orgId), inArray(warehouses.id, warehouseIds)),
        });
        if (warehouseRows.length !== warehouseIds.length) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'المخزن غير موجود' });
        }
        const productIds = [...new Set(items.map(item => item.productId))];
        const productRows = await tx.query.products.findMany({
          where: and(
            eq(products.orgId, ctx.user.orgId),
            eq(products.isActive, true),
            inArray(products.id, productIds),
          ),
        });
        const productMap = new Map(productRows.map(product => [product.id, product]));
        // Whoever is not shown costs records the product's own.
        const ownCost = await hidesCost(ctx.user);
        if (revaluing && ownCost) throw new TRPCError({ code: 'FORBIDDEN', message: 'تقييم المخزون يحتاج صلاحية رؤية التكلفة' });
        const validatedItems = items.map((item, index) => {
          const product = productMap.get(item.productId);
          const quantity = revaluing ? 0 : Number(item.quantity);
          const unitCost = ownCost ? Number(product?.purchasePrice ?? 0) : Number(item.unitCost);
          if (!product) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: `الصنف في السطر ${index + 1} غير موجود` });
          }
          if (!revaluing && (!Number.isFinite(quantity) || quantity <= 0)) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: `الكمية يجب أن تكون أكبر من صفر في السطر ${index + 1}` });
          }
          if (!Number.isFinite(unitCost) || unitCost < 0) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: `${revaluing ? 'التكلفة الجديدة' : 'سعر الوحدة'} غير صحيح في السطر ${index + 1}` });
          }
          const submittedCode = item.productCode?.trim();
          const acceptedCodes = [product.code, product.barcode].filter(Boolean).map(String);
          if (submittedCode && !acceptedCodes.includes(submittedCode)) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: `كود الصنف لا يطابق الصنف في السطر ${index + 1}` });
          }
          if (!(item.unit?.trim() || product.unit?.trim())) {
            throw new TRPCError({ code: 'BAD_REQUEST', message: `الوحدة مفقودة في السطر ${index + 1}` });
          }
          return {
            ...item,
            productName: product.name,
            productCode: product.code ?? product.barcode ?? submittedCode ?? undefined,
            unit: item.unit?.trim() || product.unit || undefined,
            quantity: quantity.toFixed(4),
            unitCost: unitCost.toFixed(4),
            totalCost: (quantity * unitCost).toFixed(4),
          };
        });
        const totalCost = validatedItems.reduce((sum, item) => sum + Number(item.totalCost), 0).toFixed(4);

        // The receipt screen has already reserved its number; the others get
        // theirs here, from the warehouse's book when it has one.
        const [replaced] = replacedId ? await tx.select().from(stockVouchers)
          .where(and(eq(stockVouchers.id, replacedId), eq(stockVouchers.orgId, ctx.user.orgId), eq(stockVouchers.type, rest.type))).for('update') : [];
        if (replacedId) {
          if (!replaced || replaced.sourceDocId !== null) throw new Error('السند غير موجود');
          if (replaced.basedOnId) throw new Error('هذا السند صادر من مستند؛ احذفه وأصدره من جديد من المستند');
          if (replaced.isPosted) throw new Error('لا يمكن تعديل سند مرحَّل — يجب فك الترحيل أولاً');
          if (replaced.receiptStatus === 'cancelled') throw new Error('سند التحويل ملغى، فلا يُعدَّل. اعمل سندًا جديدًا');
          await assertOpenDays(tx, ctx.user.orgId, replaced.voucherDate);
          await assertMayReplace(ctx.user, `stock_${rest.type}`, replaced.userId);
          // Its number comes from its warehouse's book.
          if (replaced.warehouseId !== rest.warehouseId) throw new Error('مخزن السند لا يتغير. احذف السند واعمل واحد جديد من المخزن التاني');
          await removeStockVoucherEffects(tx, replaced);
          await tx.delete(stockVoucherItems).where(eq(stockVoucherItems.voucherId, replaced.id));
        }
        // A new voucher with its book takes the book's number here, so one not saved, or refused, uses none.
        let voucherNumber = replaced?.voucherNumber ?? (rest.sourceJournalId ? undefined : rest.voucherNumber);
        let sourceJournalId = replaced ? replaced.sourceJournalId : rest.sourceJournalId ?? null;
        // A book sent with a new voucher is one of the warehouse's manual books of its type.
        if (!replaced && sourceJournalId) await manualVoucherBook(tx, ctx.user.orgId, rest.warehouseId, rest.type, sourceJournalId);
        if (!voucherNumber && sourceJournalId) {
          voucherNumber = (await reserveDocumentNumber(sourceJournalId, ctx.user.orgId, tx)).number;
        }
        if (!voucherNumber) {
          const book = await manualVoucherBook(tx, ctx.user.orgId, rest.warehouseId, rest.type);
          if (book) {
            voucherNumber = (await reserveDocumentNumber(book.id, ctx.user.orgId, tx)).number;
            sourceJournalId = book.id;
          } else {
            // No book: the type's own sequence, read under a lock so two vouchers saved together do not take one number,
            // and from the last voucher of this type alone (another type's number is not this one's).
            const prefix = ({ receipt: 'SV-IN', issue: 'SV-OUT', transfer: 'SV-TR', revaluation: 'SV-EV' } as const)[rest.type];
            await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`stock-voucher-number:${ctx.user.orgId}:${prefix}`}))`);
            const last = await tx.query.stockVouchers.findFirst({
              where: and(eq(stockVouchers.orgId, ctx.user.orgId), eq(stockVouchers.type, rest.type), like(stockVouchers.voucherNumber, `${prefix}-%`)),
              orderBy: [desc(stockVouchers.id)],
            });
            const num = last ? parseInt(last.voucherNumber.slice(prefix.length + 1).replace(/\D/g, '') || '0') + 1 : 1;
            voucherNumber = `${prefix}-${String(num).padStart(4, '0')}`;
          }
        }

        const values = {
          ...rest,
          sourceJournalId,
          toWarehouseId: rest.type === 'transfer' ? rest.toWarehouseId : null,
          branchId: rest.branchId ?? warehouseRows.find((row) => row.id === rest.warehouseId)?.branchId ?? null,
          isPosted: false,
          voucherDate: rest.voucherDate ? new Date(rest.voucherDate) : undefined,
          voucherNumber,
          totalCost,
          status: 'confirmed',
          // Into a warehouse that receives by approval, every save (an edit too) waits for it again.
          receiptStatus: await receiptStatusFor(tx, ctx.user.orgId, rest.type, rest.toWarehouseId),
          receiptDecidedBy: null, receiptDecidedName: null, receiptDecidedAt: null, receiptReason: null,
        };
        const [v] = replaced
          ? await tx.update(stockVouchers).set(values).where(eq(stockVouchers.id, replaced.id)).returning()
          : await tx.insert(stockVouchers).values({ ...values, orgId: ctx.user.orgId, userId: ctx.user.id }).returning();

        await assertNoTemplates(tx, ctx.user.orgId, validatedItems.map((item: { productId?: number | null }) => item.productId));
        const savedItems = await tx.insert(stockVoucherItems).values(
          validatedItems.map((item, i) => ({ ...item, voucherId: v.id, orgId: ctx.user.orgId, sortOrder: i })),
        ).returning();
        // An issue or transfer gets its cost when posted; until then it is worth its purchase prices.
        const worth = Number(totalCost) || validatedItems.reduce((sum, item) => sum + Number(item.quantity) * Number(productMap.get(item.productId)?.purchasePrice ?? 0), 0);
        const held = await holdForApproval(tx, ctx.user, {
          table: 'stock', id: v.id, screen: `stock_${v.type}`, number: v.voucherNumber, date: v.voucherDate, amount: worth, warehouseId: v.warehouseId, journalId: v.sourceJournalId,
        });
        if (v.receiptStatus === 'pending') await assertCanSend(tx, ctx.user.orgId, v.warehouseId!, savedItems);
        // A revaluation moves no quantity: it changes the cost when it posts.
        if (!held && !revaluing) await saveStockVoucherEffects(tx, v, savedItems);
        return v;
      });
      return { ...saved, ...(await postAfterSave(ctx.user, 'stock', saved.id)) };
    }),

  /** «خصم المخزون عند السند المخزني» (0184): a document's stock lines, what went (or came) and what is left. */
  documentStock: protectedProcedure
    .input(z.object({ table: z.enum(['sales', 'purchase']), id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      try { return await documentDelivery(db, ctx.user.orgId, input.table, input.id); }
      catch (error) { throw new TRPCError({ code: 'BAD_REQUEST', message: (error as Error).message }); }
    }),

  /** «سند صرف/توريد مخزني» from a document, for the quantities that went (or came); it posts as stock vouchers do. */
  createFromDocument: protectedProcedure
    .input(z.object({
      table: z.enum(['sales', 'purchase']), id: z.number().int().positive(),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(), notes: z.string().max(1000).nullish(),
      lines: z.array(z.object({ productId: z.number().int().positive(), quantity: z.number().min(0).max(1e9) })).min(1).max(1000),
    }))
    .mutation(async ({ ctx, input }) => {
      let saved;
      try { saved = await db.transaction((tx) => saveVoucherFromDocument(tx, ctx.user, input)); }
      catch (error) { throw new TRPCError({ code: 'BAD_REQUEST', message: (error as Error).message }); }
      return { id: saved.id, voucherNumber: saved.voucherNumber, ...(await postAfterSave(ctx.user, 'stock', saved.id)) };
    }),

  /** «الموافقة على سندات التحويل» (0185): transfers into warehouses that receive by approval. */
  incoming: protectedProcedure
    .input(z.object({ view: z.enum(['waiting', 'decided', 'sent']) }))
    .query(async ({ ctx, input }) => {
      const rows = await incomingTransfers(ctx.user, input.view);
      const hide = await hidesCost(ctx.user);
      return rows.map((row) => ({ ...row, value: hide ? null : row.value }));
    }),

  incomingCount: protectedProcedure.query(async ({ ctx }) => ({ waiting: await waitingCount(ctx.user) })),

  incomingDetails: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const found = await transferDetails(ctx.user, input.id);
      if (!await hidesCost(ctx.user)) return found;
      return { ...found, value: null, items: found.items.map((item) => ({ ...item, unitCost: null, totalCost: null })) };
    }),

  /** Accepted whole: the quantity comes into the receiving warehouse, then the voucher posts by its rules. */
  acceptIncoming: protectedProcedure
    .input(z.object({ id: z.number().int().positive(), seen: z.array(z.number().int()).min(1), note: z.string().trim().max(500).default('') }))
    .mutation(async ({ ctx, input }) => {
      await db.transaction((tx) => acceptTransfer(tx, ctx.user, input.id, input.seen, input.note || null));
      const posting = await postAfterSave(ctx.user, 'stock', input.id);
      return { isPosted: posting.isPosted, note: posting.postingError ?? null };
    }),

  rejectIncoming: protectedProcedure
    .input(z.object({ id: z.number().int().positive(), seen: z.array(z.number().int()).min(1), reason: z.string().trim().min(1, 'اكتب سبب الرفض').max(500) }))
    .mutation(async ({ ctx, input }) => {
      await db.transaction((tx) => rejectTransfer(tx, ctx.user, input.id, input.seen, input.reason));
      return { success: true };
    }),

  /** Its sender withdraws a transfer still waiting, or rejected: kept on record as cancelled. */
  cancelIncoming: protectedProcedure
    .input(z.object({ id: z.number().int().positive(), reason: z.string().trim().max(500).default('') }))
    .mutation(async ({ ctx, input }) => {
      await db.transaction((tx) => cancelTransfer(tx, ctx.user, input.id, input.reason || null));
      return { success: true };
    }),

  post: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(({ ctx, input }) => postDocument(ctx.user, 'stock', input.id)),

  unpost: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(({ ctx, input }) => unpostDocument(ctx.user, 'stock', input.id)),

  /** Deletes a manual voucher that is not posted, and takes back its live quantity. */
  delete: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(({ ctx, input }) => db.transaction(async (tx) => {
      const [voucher] = await tx.select().from(stockVouchers)
        .where(and(eq(stockVouchers.id, input.id), eq(stockVouchers.orgId, ctx.user.orgId))).for('update');
      if (!voucher || voucher.sourceDocId !== null) throw new Error('السند غير موجود');
      if (voucher.isPosted) throw new Error('لا يمكن حذف سند مرحَّل — يجب فك الترحيل أولاً');
      await assertOpenDays(tx, ctx.user.orgId, voucher.voucherDate);
      await removeStockVoucherEffects(tx, voucher);
      await dropApproval(tx, ctx.user.orgId, 'stock', voucher.id);
      await tx.delete(stockVouchers).where(eq(stockVouchers.id, voucher.id));
      return { success: true };
    })),
});
