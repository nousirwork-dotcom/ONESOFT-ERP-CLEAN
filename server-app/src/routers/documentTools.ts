import { z } from 'zod';
import { and, eq, or } from 'drizzle-orm';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import {
  documentRelations,
  journalEntries,
  salesInvoices,
  purchaseInvoices,
  stockVouchers,
  users,
} from '../schema.js';

const salesInvoiceInput = z.object({ documentId: z.number().int().positive() });
const purchaseInvoiceInput = z.object({ documentId: z.number().int().positive() });

async function getSalesInvoice(documentId: number, orgId: number) {
  return db.query.salesInvoices.findFirst({
    where: and(
      eq(salesInvoices.id, documentId),
      eq(salesInvoices.orgId, orgId),
    ),
  });
}

async function getPurchaseInvoice(documentId: number, orgId: number) {
  return db.query.purchaseInvoices.findFirst({
    where: and(eq(purchaseInvoices.id, documentId), eq(purchaseInvoices.orgId, orgId)),
  });
}

async function purchaseRelations(documentId: number, orgId: number) {
  const invoice = await getPurchaseInvoice(documentId, orgId);
  if (!invoice) return { documentExists: false, rows: [] };
  const entries = await db.query.journalEntries.findMany({
    where: and(
      eq(journalEntries.orgId, orgId),
      or(
        and(eq(journalEntries.sourceDocType, 'purchase_invoice'), eq(journalEntries.sourceDocId, invoice.id)),
        and(eq(journalEntries.sourceDocType, 'stock_receipt'), eq(journalEntries.sourceDocId, invoice.generatedStockVoucherId ?? -1)),
      ),
    ),
    orderBy: (entry, { asc }) => [asc(entry.entryDate), asc(entry.id)],
  });
  const voucher = invoice.generatedStockVoucherId
    ? await db.query.stockVouchers.findFirst({
        where: and(eq(stockVouchers.id, invoice.generatedStockVoucherId), eq(stockVouchers.orgId, orgId)),
      })
    : null;
  const actorIds = [...entries.map((entry) => entry.userId), voucher?.userId]
    .filter((id): id is number => id !== null && id !== undefined);
  const actors = actorIds.length
    ? await db.query.users.findMany({
        where: and(eq(users.orgId, orgId), or(...actorIds.map((id) => eq(users.id, id)))),
      })
    : [];
  const actorNames = new Map(actors.map((actor) => [actor.id, actor.name]));
  return {
    documentExists: true,
    rows: [
      ...entries.map((entry) => ({
        documentType: entry.sourceDocType ?? 'journal_entry',
        documentId: entry.id,
        documentNumber: entry.entryNumber,
        date: entry.entryDate,
        relationType: entry.sourceDocType === 'stock_receipt' ? 'generated_stock_journal' : 'generated_by',
        status: entry.status,
        debit: entry.totalDebit,
        credit: entry.totalCredit,
        user: entry.userId ? actorNames.get(entry.userId) ?? null : null,
      })),
      ...(voucher ? [{
        documentType: 'stock_receipt',
        documentId: voucher.id,
        documentNumber: voucher.voucherNumber,
        date: voucher.voucherDate,
        relationType: 'generated_by',
        status: voucher.status,
        debit: null,
        credit: null,
        user: voucher.userId ? actorNames.get(voucher.userId) ?? null : null,
      }] : []),
    ],
  };
}

/** A journal entry: this company's, or nothing. */
async function getEntry(id: number, orgId: number) {
  return db.query.journalEntries.findFirst({ where: and(eq(journalEntries.id, id), eq(journalEntries.orgId, orgId)) });
}

export const documentToolsRouter = router({
  /**
   * «مستندات مرتبطة» of a journal entry: the document it came from, and the documents linked to it
   * either way (generated from it, or it generated from them).
   */
  journalEntryRelations: protectedProcedure
    .input(z.object({ documentId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const orgId = ctx.user.orgId;
      const entry = await getEntry(input.documentId, orgId);
      if (!entry) return { documentExists: false, rows: [] };
      const links = await db.select().from(documentRelations).where(and(eq(documentRelations.orgId, orgId), or(
        and(eq(documentRelations.sourceDocumentType, 'journal_entry'), eq(documentRelations.sourceDocumentId, entry.id)),
        and(eq(documentRelations.generatedDocumentType, 'journal_entry'), eq(documentRelations.generatedDocumentId, entry.id)),
      )));
      const rows: Array<{ documentType: string; documentId: number | null; documentNumber: string | null; relationType: string; date: Date | null }> = [];
      if (entry.sourceDocType) rows.push({ documentType: entry.sourceDocType, documentId: entry.sourceDocId ?? null, documentNumber: entry.sourceDocNumber ?? null, relationType: 'source', date: entry.entryDate });
      for (const l of links) {
        const mine = l.sourceDocumentType === 'journal_entry' && l.sourceDocumentId === entry.id;
        const otherType = mine ? l.generatedDocumentType : l.sourceDocumentType;
        const otherId = mine ? l.generatedDocumentId : l.sourceDocumentId;
        if (rows.some(r => r.documentType === otherType && r.documentId === otherId)) continue;
        const other = otherType === 'journal_entry' ? await getEntry(otherId, orgId) : null;
        rows.push({ documentType: otherType, documentId: otherId, documentNumber: other?.entryNumber ?? null, relationType: mine ? 'generated' : l.relationType, date: other?.entryDate ?? l.createdAt });
      }
      return { documentExists: true, rows };
    }),

  /** «نشاط المستخدمين» of a journal entry: what the entry itself records (who made it, when, where it stands). */
  journalEntryActivity: protectedProcedure
    .input(z.object({ documentId: z.number().int().positive() }))
    .query(async ({ ctx, input }) => {
      const entry = await getEntry(input.documentId, ctx.user.orgId);
      if (!entry) return { documentExists: false, rows: [] };
      const user = entry.userId ? await db.query.users.findFirst({ where: and(eq(users.id, entry.userId), eq(users.orgId, ctx.user.orgId)) }) : null;
      return { documentExists: true, rows: [{ user: user?.name ?? null, operation: 'created', at: entry.createdAt, status: entry.status }] };
    }),

  purchaseInvoiceRelations: protectedProcedure
    .input(purchaseInvoiceInput)
    .query(async ({ ctx, input }) => purchaseRelations(input.documentId, ctx.user.orgId)),
  /**
   * Read-only contract for the Related Documents window.
   * Only returns journal entries that actually point at this invoice.
   */
  salesInvoiceRelations: protectedProcedure
    .input(salesInvoiceInput)
    .query(async ({ ctx, input }) => {
      const invoice = await getSalesInvoice(input.documentId, ctx.user.orgId);
      if (!invoice) return { documentExists: false, rows: [] };

      const entries = await db.query.journalEntries.findMany({
        where: and(
          eq(journalEntries.orgId, ctx.user.orgId),
          or(
            and(
              eq(journalEntries.sourceDocType, 'sales_invoice'),
              eq(journalEntries.sourceDocId, invoice.id),
            ),
            and(
              eq(journalEntries.sourceDocType, 'sales_return'),
              eq(journalEntries.sourceDocId, invoice.id),
            ),
          ),
        ),
        orderBy: (entry, { asc }) => [asc(entry.entryDate), asc(entry.id)],
      });

      const actorIds = entries
        .map((entry) => entry.userId)
        .filter((id): id is number => id !== null);
      const actors = actorIds.length
        ? await db.query.users.findMany({
            where: and(
              eq(users.orgId, ctx.user.orgId),
              // Avoid importing inArray for the empty-array case above.
              or(...actorIds.map((id) => eq(users.id, id))),
            ),
          })
        : [];
      const actorNames = new Map(actors.map((actor) => [actor.id, actor.name]));

      return {
        documentExists: true,
        rows: entries.map((entry) => ({
          documentType: entry.sourceDocType ?? 'journal_entry',
          documentId: entry.id,
          documentNumber: entry.entryNumber,
          date: entry.entryDate,
          relationType: entry.entryType === 'auto' ? 'generated_by' : 'related',
          status: entry.status,
          debit: entry.totalDebit,
          credit: entry.totalCredit,
          user: entry.userId ? actorNames.get(entry.userId) ?? null : null,
        })),
      };
    }),

  /**
   * Contract reserved for document activity. The current schema has no
   * document-level activity table, so this deliberately returns no invented rows.
   */
  salesInvoiceActivity: protectedProcedure
    .input(salesInvoiceInput)
    .query(async ({ ctx, input }) => ({
      documentExists: Boolean(await getSalesInvoice(input.documentId, ctx.user.orgId)),
      rows: [],
      available: false,
    })),

  /**
   * Contract reserved for document attachments. Attachments are not yet
   * modeled for sales invoices, therefore no synthetic records are returned.
   */
  salesInvoiceAttachments: protectedProcedure
    .input(salesInvoiceInput)
    .query(async ({ ctx, input }) => ({
      documentExists: Boolean(await getSalesInvoice(input.documentId, ctx.user.orgId)),
      rows: [],
      available: false,
    })),
});