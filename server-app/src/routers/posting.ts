import { z } from 'zod';
import { eq, and, inArray, gte, lte, isNull } from 'drizzle-orm';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import { enterPostingMode } from '../services/postingMode.js';
import { salesInvoices, purchaseInvoices, documentJournals, chartOfAccounts } from '../schema.js';
import {
  resolveDocTypeAccounts,
  resolveDocTypeAccountsByJournal,
  buildSalesPostingLines,
  buildPurchaseInvoiceLines,
  validateAccounts,
  insertJournalEntry,
} from '../services/PostingEngine.js';
import { postDocument, unpostDocument } from '../services/postingPipeline.js';

// ════════════════════════════════════════════════════════════════════════════
// Router
// ════════════════════════════════════════════════════════════════════════════
export const postingRouter = router({

  // ══════════════════════════════════════════════════════════════════════════
  // فاتورة المبيعات — معاينة + ترحيل + فك الترحيل
  // ══════════════════════════════════════════════════════════════════════════
  previewSalesInvoice: protectedProcedure
    .input(z.object({ invoiceId: z.number() }))
    .query(async ({ ctx, input }) => {
      const orgId = ctx.user.orgId;
      const invoice = await db.query.salesInvoices.findFirst({
        where: and(eq(salesInvoices.id, input.invoiceId), eq(salesInvoices.orgId, orgId)),
      });
      if (!invoice) throw new Error('الفاتورة غير موجودة');

      const journal = invoice.journalId
        ? await db.query.documentJournals.findFirst({
            where: and(eq(documentJournals.id, invoice.journalId), eq(documentJournals.orgId, orgId)),
          })
        : null;

      const docTypeAccs = invoice.docTypeId
        ? await resolveDocTypeAccounts(invoice.docTypeId, orgId)
        : invoice.journalId
          ? await resolveDocTypeAccountsByJournal(invoice.journalId, orgId)
          : null;

      const effectiveJournal = {
        ...(journal ?? {}),
        cashAccountId:     docTypeAccs?.cashAccountId     ?? journal?.cashAccountId     ?? null,
        salesAccountId:    docTypeAccs?.salesAccountId    ?? journal?.salesAccountId    ?? null,
        creditAccountId:   docTypeAccs?.creditAccountId   ?? journal?.creditAccountId   ?? null,
        taxAccountId:      docTypeAccs?.taxAccountId      ?? journal?.taxAccountId      ?? null,
        discountAccountId: docTypeAccs?.discountAccountId ?? journal?.discountAccountId ?? null,
        postingMode:       journal?.postingMode ?? 'manual',
      } as typeof documentJournals.$inferSelect;

      const { lines, warnings, totalDebit, totalCredit, isBalanced } =
        await buildSalesPostingLines(invoice, effectiveJournal, orgId);

      return {
        invoiceNumber: invoice.invoiceNumber,
        invoiceDate:   invoice.invoiceDate,
        customerName:  invoice.customerName,
        total:         invoice.total,
        paymentMethod: invoice.paymentMethod,
         journalName:   journal?.name ?? null,
        lines, warnings, totalDebit, totalCredit, isBalanced,
        canPost:  !invoice.isPosted,
        isPosted:  invoice.isPosted,
      };
    }),

  postSalesInvoice: protectedProcedure
    .input(z.object({ invoiceId: z.number() }))
    .mutation(({ ctx, input }) => postDocument(ctx.user, 'sales', input.invoiceId)),

  unpostSalesInvoice: protectedProcedure
    .input(z.object({ invoiceId: z.number(), reason: z.string().trim().max(500).optional() }))
    .mutation(({ ctx, input }) => unpostDocument(ctx.user, 'sales', input.invoiceId, input.reason)),

  // ══════════════════════════════════════════════════════════════════════════
  // فاتورة المشتريات — معاينة + ترحيل + فك الترحيل
  // ══════════════════════════════════════════════════════════════════════════
  previewPurchaseInvoice: protectedProcedure
    .input(z.object({ invoiceId: z.number() }))
    .query(async ({ ctx, input }) => {
      const orgId = ctx.user.orgId;
      const invoice = await db.query.purchaseInvoices.findFirst({
        where: and(eq(purchaseInvoices.id, input.invoiceId), eq(purchaseInvoices.orgId, orgId)),
      });
      if (!invoice) throw new Error('الفاتورة غير موجودة');

      const journal = invoice.journalId
        ? await db.query.documentJournals.findFirst({
            where: and(eq(documentJournals.id, invoice.journalId), eq(documentJournals.orgId, orgId)),
          })
        : null;

      const effectiveJournal = {
        purchaseAccountId: journal?.purchaseAccountId ?? null,
        supplierAccountId: journal?.supplierAccountId ?? null,
        cashAccountId:     journal?.cashAccountId     ?? null,
        taxAccountId:      journal?.taxAccountId      ?? null,
        discountAccountId: journal?.discountAccountId ?? null,
      };

      const { lines, warnings, totalDebit, totalCredit, isBalanced } =
        await buildPurchaseInvoiceLines(invoice, effectiveJournal, orgId);

      return {
        invoiceNumber: invoice.invoiceNumber,
        invoiceDate:   invoice.invoiceDate,
        supplierName:  invoice.supplierName,
        total:         invoice.total,
        paymentMethod: invoice.paymentMethod,
        journalName:   journal?.name ?? null,
        lines, warnings, totalDebit, totalCredit, isBalanced,
        canPost:  !invoice.isPosted,
        isPosted:  invoice.isPosted,
      };
    }),

  postPurchaseInvoice: protectedProcedure
    .input(z.object({ invoiceId: z.number() }))
    .mutation(({ ctx, input }) => postDocument(ctx.user, 'purchase', input.invoiceId)),

  unpostPurchaseInvoice: protectedProcedure
    .input(z.object({ invoiceId: z.number(), reason: z.string().trim().max(500).optional() }))
    .mutation(({ ctx, input }) => unpostDocument(ctx.user, 'purchase', input.invoiceId, input.reason)),

  // ══════════════════════════════════════════════════════════════════════════
  // المرحلة الثانية: ترحيل المشتريات للمخزون
  // القيد: مدين المخزون / دائن حساب المشتريات
  // ══════════════════════════════════════════════════════════════════════════
  previewPostPurchasesToInventory: protectedProcedure
    .input(z.object({
      fromDate:    z.string().optional(),
      toDate:      z.string().optional(),
      warehouseId: z.number().optional(),
      journalId:   z.number().optional(),
    }))
    .query(async ({ ctx, input }) => {
      const orgId = ctx.user.orgId;
      const conds = [
        eq(purchaseInvoices.orgId, orgId),
        eq(purchaseInvoices.isPosted, true),
        eq(purchaseInvoices.inventoryPosted, false),
        // Posting already made this invoice's stock entry; never enter it twice.
        isNull(purchaseInvoices.generatedStockJournalEntryId),
      ];
      if (input.fromDate)    conds.push(gte(purchaseInvoices.invoiceDate, new Date(input.fromDate)));
      if (input.toDate)      conds.push(lte(purchaseInvoices.invoiceDate, new Date(input.toDate)));
      if (input.warehouseId) conds.push(eq(purchaseInvoices.warehouseId, input.warehouseId));
      if (input.journalId)   conds.push(eq(purchaseInvoices.journalId,   input.journalId));

      const invoices = await db.query.purchaseInvoices.findMany({ where: and(...conds) });
      const totalAmount = invoices.reduce((s, inv) => s + Number(inv.subtotal ?? 0), 0);
      return {
        count: invoices.length,
        totalAmount: totalAmount.toFixed(4),
        invoices: invoices.map(inv => ({
          id:            inv.id,
          invoiceNumber: inv.invoiceNumber,
          supplierName:  inv.supplierName,
          invoiceDate:   inv.invoiceDate,
          subtotal:      inv.subtotal,
        })),
      };
    }),

  postPurchasesToInventory: protectedProcedure
    .input(z.object({
      fromDate:           z.string().optional(),
      toDate:             z.string().optional(),
      warehouseId:        z.number().optional(),
      journalId:          z.number().optional(),
      inventoryAccountId: z.number(),
      purchasesAccountId: z.number(),
    }))
    .mutation(async ({ ctx, input }) => {
      const orgId = ctx.user.orgId;
      const conds = [
        eq(purchaseInvoices.orgId, orgId),
        eq(purchaseInvoices.isPosted, true),
        eq(purchaseInvoices.inventoryPosted, false),
        // Posting already made this invoice's stock entry; never enter it twice.
        isNull(purchaseInvoices.generatedStockJournalEntryId),
      ];
      if (input.fromDate)    conds.push(gte(purchaseInvoices.invoiceDate, new Date(input.fromDate)));
      if (input.toDate)      conds.push(lte(purchaseInvoices.invoiceDate, new Date(input.toDate)));
      if (input.warehouseId) conds.push(eq(purchaseInvoices.warehouseId, input.warehouseId));
      if (input.journalId)   conds.push(eq(purchaseInvoices.journalId,   input.journalId));

      const invoices = await db.query.purchaseInvoices.findMany({ where: and(...conds) });
      if (!invoices.length) throw new Error('لا توجد فواتير مشتريات مرحَّلة وغير محوَّلة للمخزون في النطاق المحدد');

      await validateAccounts([input.inventoryAccountId, input.purchasesAccountId]);

      const [invAcc, purAcc] = await Promise.all([
        db.query.chartOfAccounts.findFirst({ where: eq(chartOfAccounts.id, input.inventoryAccountId) }),
        db.query.chartOfAccounts.findFirst({ where: eq(chartOfAccounts.id, input.purchasesAccountId) }),
      ]);

      const totalAmount = invoices.reduce((s, inv) => s + Number(inv.subtotal ?? 0), 0);

      const lines = [
        {
          accountId:   input.inventoryAccountId,
          accountCode: invAcc?.code ?? '---',
          accountName: invAcc?.name ?? 'المخزون',
          debit:       totalAmount.toFixed(4),
          credit:      '0.0000',
          description: `ترحيل المشتريات للمخزون — ${invoices.length} فاتورة`,
        },
        {
          accountId:   input.purchasesAccountId,
          accountCode: purAcc?.code ?? '---',
          accountName: purAcc?.name ?? 'المشتريات',
          debit:       '0.0000',
          credit:      totalAmount.toFixed(4),
          description: `تصفير حساب المشتريات — ${invoices.length} فاتورة`,
        },
      ];

      // One posting transaction: the entry and the invoice flags land together,
      // and the journal ownership guard sees this as posting.
      const entry = await db.transaction(async (tx) => {
        await enterPostingMode(tx);
        const created = await insertJournalEntry({
          orgId,
          userId:          ctx.user.id,
          date:            new Date(),
          description:     `ترحيل المشتريات للمخزون — ${invoices.length} فاتورة — إجمالي ${totalAmount.toFixed(2)}`,
          reference:       `INV-XFER-${Date.now()}`,
          sourceDocType:   'purchase_to_inventory',
          sourceDocId:     0,
          sourceDocNumber: `PURCH-INV-${new Date().toISOString().slice(0, 10)}`,
          lines,
          tx,
        });

        const invoiceIds = invoices.map(inv => inv.id);
        await tx.update(purchaseInvoices)
          .set({ inventoryPosted: true, costPostedJournalEntryId: created.id, updatedAt: new Date() })
          .where(and(eq(purchaseInvoices.orgId, orgId), inArray(purchaseInvoices.id, invoiceIds)));
        return created;
      });

      return { success: true, count: invoices.length, totalAmount: totalAmount.toFixed(4), entryNumber: entry.entryNumber };
    }),

  // ══════════════════════════════════════════════════════════════════════════
  // المرحلة الثانية: ترحيل تكلفة المبيعات (COGS)
  // القيد: مدين تكلفة المبيعات / دائن المخزون
  // ══════════════════════════════════════════════════════════════════════════
  previewPostSalesCOGS: protectedProcedure
    .input(z.object({
      fromDate:    z.string().optional(),
      toDate:      z.string().optional(),
      warehouseId: z.number().optional(),
      journalId:   z.number().optional(),
    }))
    .query(async ({ ctx, input }) => {
      const orgId = ctx.user.orgId;
      const conds = [
        eq(salesInvoices.orgId, orgId),
        eq(salesInvoices.isPosted, true),
        eq(salesInvoices.costPosted, false),
        // Posting already made this invoice's cost entry; never enter it twice.
        isNull(salesInvoices.generatedStockJournalEntryId),
      ];
      if (input.fromDate)  conds.push(gte(salesInvoices.invoiceDate, new Date(input.fromDate)));
      if (input.toDate)    conds.push(lte(salesInvoices.invoiceDate, new Date(input.toDate)));
      if (input.journalId) conds.push(eq(salesInvoices.journalId, input.journalId));

      const invoices = await db.query.salesInvoices.findMany({ where: and(...conds) });
      const totalCost = invoices.reduce((s, inv) => s + Number(inv.subtotal ?? 0), 0);
      return {
        count: invoices.length,
        totalCost: totalCost.toFixed(4),
        invoices: invoices.map(inv => ({
          id:            inv.id,
          invoiceNumber: inv.invoiceNumber,
          customerName:  inv.customerName,
          invoiceDate:   inv.invoiceDate,
          subtotal:      inv.subtotal,
        })),
      };
    }),

  postSalesCOGS: protectedProcedure
    .input(z.object({
      fromDate:           z.string().optional(),
      toDate:             z.string().optional(),
      warehouseId:        z.number().optional(),
      journalId:          z.number().optional(),
      cogsAccountId:      z.number(),
      inventoryAccountId: z.number(),
    }))
    .mutation(async ({ ctx, input }) => {
      const orgId = ctx.user.orgId;
      const conds = [
        eq(salesInvoices.orgId, orgId),
        eq(salesInvoices.isPosted, true),
        eq(salesInvoices.costPosted, false),
        // Posting already made this invoice's cost entry; never enter it twice.
        isNull(salesInvoices.generatedStockJournalEntryId),
      ];
      if (input.fromDate)  conds.push(gte(salesInvoices.invoiceDate, new Date(input.fromDate)));
      if (input.toDate)    conds.push(lte(salesInvoices.invoiceDate, new Date(input.toDate)));
      if (input.journalId) conds.push(eq(salesInvoices.journalId, input.journalId));

      const invoices = await db.query.salesInvoices.findMany({ where: and(...conds) });
      if (!invoices.length) throw new Error('لا توجد فواتير مبيعات مرحَّلة وغير محوَّل تكلفتها في النطاق المحدد');

      await validateAccounts([input.cogsAccountId, input.inventoryAccountId]);

      const [cogsAcc, invAcc] = await Promise.all([
        db.query.chartOfAccounts.findFirst({ where: eq(chartOfAccounts.id, input.cogsAccountId) }),
        db.query.chartOfAccounts.findFirst({ where: eq(chartOfAccounts.id, input.inventoryAccountId) }),
      ]);

      const totalCost = invoices.reduce((s, inv) => s + Number(inv.subtotal ?? 0), 0);

      const lines = [
        {
          accountId:   input.cogsAccountId,
          accountCode: cogsAcc?.code ?? '---',
          accountName: cogsAcc?.name ?? 'تكلفة المبيعات',
          debit:       totalCost.toFixed(4),
          credit:      '0.0000',
          description: `تكلفة المبيعات — ${invoices.length} فاتورة`,
        },
        {
          accountId:   input.inventoryAccountId,
          accountCode: invAcc?.code ?? '---',
          accountName: invAcc?.name ?? 'المخزون',
          debit:       '0.0000',
          credit:      totalCost.toFixed(4),
          description: `تخفيض المخزون — بتكلفة المبيعات — ${invoices.length} فاتورة`,
        },
      ];

      // One posting transaction: the entry and the invoice flags land together,
      // and the journal ownership guard sees this as posting.
      const entry = await db.transaction(async (tx) => {
        await enterPostingMode(tx);
        const created = await insertJournalEntry({
          orgId,
          userId:          ctx.user.id,
          date:            new Date(),
          description:     `ترحيل تكلفة المبيعات — ${invoices.length} فاتورة — إجمالي ${totalCost.toFixed(2)}`,
          reference:       `COGS-${Date.now()}`,
          sourceDocType:   'sales_cogs',
          sourceDocId:     0,
          sourceDocNumber: `COGS-${new Date().toISOString().slice(0, 10)}`,
          lines,
          tx,
        });

        const invoiceIds = invoices.map(inv => inv.id);
        await tx.update(salesInvoices)
          .set({ costPosted: true, costPostedJournalEntryId: created.id, updatedAt: new Date() })
          .where(and(eq(salesInvoices.orgId, orgId), inArray(salesInvoices.id, invoiceIds)));
        return created;
      });

      return { success: true, count: invoices.length, totalCost: totalCost.toFixed(4), entryNumber: entry.entryNumber };
    }),

  getSalesInvoice: protectedProcedure
    .input(z.object({ invoiceId: z.number() }))
    .query(async ({ ctx, input }) => {
      return db.query.salesInvoices.findFirst({
        where: and(eq(salesInvoices.id, input.invoiceId), eq(salesInvoices.orgId, ctx.user.orgId)),
      });
    }),
});
