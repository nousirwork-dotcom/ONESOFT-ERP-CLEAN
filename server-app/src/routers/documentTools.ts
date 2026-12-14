import { z } from 'zod';
import { and, eq, or } from 'drizzle-orm';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import {
  documentRelations,
  journalEntries,
  salesInvoices,
  users,
} from '../schema.js';
import { relatedDocuments, viewDocument } from '../services/relatedDocuments.js';

const salesInvoiceInput = z.object({ documentId: z.number().int().positive() });
const documentInput = z.object({ kind: z.enum(['sales', 'purchase', 'entry', 'stock']), id: z.number().int().positive() });

async function getSalesInvoice(documentId: number, orgId: number) {
  return db.query.salesInvoices.findFirst({
    where: and(
      eq(salesInvoices.id, documentId),
      eq(salesInvoices.orgId, orgId),
    ),
  });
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

  /** «مستندات مرتبطة» of an invoice, an entry or a stock voucher: the whole chain, from any of them. */
  related: protectedProcedure.input(documentInput).query(({ ctx, input }) => relatedDocuments(input.kind, input.id, ctx.user.orgId)),

  /** One document of the chain, to read in place. */
  view: protectedProcedure.input(documentInput).query(({ ctx, input }) => viewDocument(input.kind, input.id, ctx.user.orgId)),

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