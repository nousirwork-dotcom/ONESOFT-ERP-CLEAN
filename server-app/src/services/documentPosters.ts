import { randomUUID } from 'node:crypto';
import { eq, and, inArray, sql, isNull } from 'drizzle-orm';
import { db } from '../db.js';
import { enterPostingMode } from './postingMode.js';
import { ownAccountOf } from './ownAccounts.js';
import {
  applyReceiptsOnPost, reverseReceiptsOnUnpost, postedReceiptLine, averageCostForPosting,
  purchaseLineNetCost, purchaseStockDirection,
} from './costing.js';
import {
  salesInvoices, salesInvoiceItems, purchaseInvoices, purchaseInvoiceItems,
  journalEntries, documentJournals, documentRelations, unpostAudit,
  pendingAccountMovements, pendingStockMovements, stockVouchers, stockVoucherItems,
} from '../schema.js';
import {
  resolveDocTypeAccounts, resolveDocTypeAccountsByJournal, buildSalesPostingLines, buildPurchaseInvoiceLines,
  validateAccounts, insertJournalEntry, reserveDocumentNumber, getConfiguredAccountLinks,
  type DbClient, type PaymentTypesConfig,
} from './PostingEngine.js';
import {
  deleteSalesStockMovement, postSalesStockMovement, syncUnpostedSalesEffects, salesPendingSourceType,
} from './salesPostingEffects.js';
import { assertJournalAccess, assertSalesPermission, assertWarehouseAccess, type SalesUser } from '../lib/salesPermissions.js';

/**
 * What posting and unposting each document actually does: stock, cost and
 * journal entries, in one transaction. Nothing calls these directly except the
 * posting engine (postingPipeline.ts), which applies the rules and the checks
 * and writes the log.
 */

export type PostingUser = SalesUser & { name?: string | null };

export type PostingHooks = {
  /** Runs first inside the transaction; throwing refuses the operation. */
  check?: (tx: DbClient) => Promise<void>;
  /** Runs last inside the transaction, so the log commits with the posting. */
  done?: (tx: DbClient, entryNumber: string | null) => Promise<void>;
};

type IssuanceConfig = {
  journalEntryType?: string | null;
  journalBookId?: string | number | null;
  inventoryDocType?: string | null;
  inventoryDocBookId?: string | number | null;
};

function parseIssuanceConfig(value: unknown): Required<IssuanceConfig> {
  const config = (value && typeof value === 'object' ? value : {}) as IssuanceConfig;
  const journalBookId = Number(config.journalBookId);
  const inventoryDocBookId = Number(config.inventoryDocBookId);
  if (!config.journalEntryType || !Number.isInteger(journalBookId) ||
      !config.inventoryDocType || !Number.isInteger(inventoryDocBookId)) {
    throw new Error('لا يمكن الترحيل: خصائص السندات المصدرة غير مكتملة في دفتر فاتورة المشتريات');
  }
  if (!config.inventoryDocType.includes('receipt')) {
    throw new Error('لا يمكن ترحيل فاتورة مشتريات إلى نوع مستند مخزون غير توريد');
  }
  return {
    journalEntryType: config.journalEntryType,
    journalBookId,
    inventoryDocType: config.inventoryDocType,
    inventoryDocBookId,
  };
}

function parseSalesIssuanceConfig(value: unknown): Required<Pick<IssuanceConfig, 'journalEntryType' | 'journalBookId'>> {
  const config = (value && typeof value === 'object' ? value : {}) as IssuanceConfig;
  const journalBookId = Number(config.journalBookId);
  if (!config.journalEntryType || !Number.isInteger(journalBookId)) {
    throw new Error('لا يمكن الترحيل: دفتر فاتورة المبيعات لا يحدد دفتر قيد المبيعات في خصائص السندات المصدرة');
  }
  return {
    journalEntryType: config.journalEntryType,
    journalBookId,
  };
}

function isSalesReturnType(value: string | null | undefined): boolean {
  return value === 'return' || value === 'credit_note';
}

export async function postSalesDocument(user: PostingUser, input: { invoiceId: number; reason?: string }, hooks: PostingHooks = {}) {
  const orgId = user.orgId;
  await assertSalesPermission(user, 'post');
  const invoice = await db.query.salesInvoices.findFirst({
    where: and(eq(salesInvoices.id, input.invoiceId), eq(salesInvoices.orgId, orgId)),
  });
  if (!invoice) throw new Error('الفاتورة غير موجودة');
  if (invoice.isPosted) throw new Error('الفاتورة مرحَّلة مسبقاً');
  if (invoice.status === 'draft') throw new Error('لا يمكن ترحيل مسودة قبل اعتمادها');

  const journal = invoice.journalId
    ? await db.query.documentJournals.findFirst({
        where: and(eq(documentJournals.id, invoice.journalId), eq(documentJournals.orgId, orgId)),
      })
    : null;

  await assertJournalAccess(user, invoice.journalId);
  await assertWarehouseAccess(user, invoice.warehouseId);
  // A till's return may be saved before its sale is posted, but goes back at the sale's cost, so it is posted after it.
  if (invoice.invoiceType === 'return' && invoice.sourceDocumentId) {
    const original = await db.query.salesInvoices.findFirst({ where: and(eq(salesInvoices.id, invoice.sourceDocumentId), eq(salesInvoices.orgId, orgId)), columns: { invoiceNumber: true, invoiceType: true, isPosted: true } });
    if (original?.invoiceType === 'sale' && !original.isPosted) throw new Error(`رحّل الفاتورة الأصلية ${original.invoiceNumber} قبل ترحيل مردودها`);
  }

  const salesIssuance = parseSalesIssuanceConfig(journal?.issuanceConfig);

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

  const ptCfg = journal?.paymentTypesConfig as PaymentTypesConfig | null | undefined;
  const hasFieldLinks = getConfiguredAccountLinks(ptCfg, invoice.paymentMethod)
    .some(l => l.accountId && l.postingName && l.postingSide);

  if (!hasFieldLinks) {
    const isCredit = invoice.paymentMethod === 'credit';
    const missingAccounts: string[] = [];
    if (!effectiveJournal.salesAccountId) missingAccounts.push('حساب المبيعات/الإيرادات');
    if (isCredit  && !effectiveJournal.creditAccountId && !(await ownAccountOf(db as never, orgId, 'customer', invoice.customerId))) missingAccounts.push('حساب ذمم العملاء (آجل)');
    if (!isCredit && !effectiveJournal.cashAccountId)   missingAccounts.push('حساب الصندوق/النقد');
    if (missingAccounts.length > 0)
      throw new Error(
        `لا يمكن ترحيل المستند لعدم اكتمال الروابط المحاسبية\nالحسابات الناقصة: ${missingAccounts.join('، ')}`
      );
  }

  const { lines, isBalanced } = await buildSalesPostingLines(invoice, effectiveJournal, orgId);
  if (!isBalanced) throw new Error('لا يمكن ترحيل المستند: المدين لا يساوي الدائن في القيد المحاسبي');

  await validateAccounts(lines.map(l => l.accountId));

  return db.transaction(async (tx) => {
    await enterPostingMode(tx);
    await hooks.check?.(tx);
    const locked = await tx.execute(sql`
      SELECT id, is_posted AS "isPosted", status
      FROM sales_invoices
      WHERE id = ${input.invoiceId} AND org_id = ${orgId}
      FOR UPDATE
    `);
    const lockedRow = locked.rows[0] as { id: number; isPosted: boolean; status: string } | undefined;
    if (!lockedRow) throw new Error('الفاتورة غير موجودة');
    if (lockedRow.isPosted) throw new Error('الفاتورة مرحَّلة مسبقاً');
    if (lockedRow.status === 'draft') throw new Error('لا يمكن ترحيل مسودة قبل اعتمادها');

    const txInvoice = await tx.query.salesInvoices.findFirst({
      where: and(eq(salesInvoices.id, input.invoiceId), eq(salesInvoices.orgId, orgId)),
    });
    if (!txInvoice) throw new Error('الفاتورة غير موجودة');
    const txItems = await tx.query.salesInvoiceItems.findMany({
      where: eq(salesInvoiceItems.invoiceId, txInvoice.id),
    });
    const salesTargetJournal = await tx.query.documentJournals.findFirst({
      where: and(
        eq(documentJournals.id, Number(salesIssuance.journalBookId)),
        eq(documentJournals.orgId, orgId),
        eq(documentJournals.isActive, true),
      ),
    });
    if (!salesTargetJournal || salesTargetJournal.docType !== salesIssuance.journalEntryType) {
      throw new Error('دفتر قيد المبيعات غير صالح أو لا يطابق نوع القيد المحدد');
    }

    // يدعم السجلات القديمة التي لم تُنشئ آثاراً معلّقة، ويعيد بناء
    // الآثار بأمان داخل نفس قفل الترحيل دون تكرار تغيير المخزون.
    await syncUnpostedSalesEffects(tx, txInvoice, txItems, orgId);

    const sourceDocType = txInvoice.invoiceType === 'credit_note'
      ? 'credit_note'
      : txInvoice.invoiceType === 'debit_note'
        ? 'debit_note'
        : txInvoice.invoiceType === 'return'
          ? 'sales_return'
          : 'sales_invoice';
    const entry = await insertJournalEntry({
      orgId,
      userId:          user.id,
      date:            txInvoice.invoiceDate,
      description:     `ترحيل ${txInvoice.invoiceType === 'debit_note' ? 'إشعار مدين' : 'مستند مبيعات'} ${txInvoice.invoiceNumber}`,
      reference:       txInvoice.invoiceNumber,
      sourceDocType:   invoice.invoiceType === 'debit_note'
        ? 'debit_note'
        : invoice.invoiceType === 'credit_note'
          ? 'credit_note'
          : invoice.invoiceType === 'return'
            ? 'sales_return'
            : 'sales_invoice',
      sourceDocId:     txInvoice.id,
      sourceDocNumber: txInvoice.invoiceNumber,
       journalId:       salesTargetJournal.id,
       generatedDocType: salesTargetJournal.docType,
      lines,
      tx,
    });

    const stock = await postSalesStockMovement(tx, txInvoice, orgId, user);
     const postingBatchId = randomUUID();
     const sourceDocumentType = sourceDocType;
     const relations = [
       {
         orgId,
         sourceDocumentType,
         sourceDocumentId: txInvoice.id,
         generatedDocumentType: 'journal_entry',
         generatedDocumentId: entry.id,
         relationType: 'sales_journal',
         postingBatchId,
       },
       ...(stock ? [{
         orgId,
         sourceDocumentType,
         sourceDocumentId: txInvoice.id,
         generatedDocumentType: 'stock_voucher',
         generatedDocumentId: stock.id,
         relationType: isSalesReturnType(txInvoice.invoiceType) ? 'stock_receipt' : 'stock_issue',
         postingBatchId,
       }, {
         orgId,
         sourceDocumentType: 'stock_voucher',
         sourceDocumentId: stock.id,
         generatedDocumentType: 'journal_entry',
         generatedDocumentId: stock.generatedJournalEntryId,
         relationType: 'cogs_journal',
         postingBatchId,
       }] : []),
     ];
     await tx.insert(documentRelations).values(relations);

    await tx.update(salesInvoices)
      .set({
        isPosted: true,
        postedAt: new Date(),
        postedJournalEntryId: entry.id,
        generatedStockVoucherId: stock?.id ?? null,
        generatedStockJournalEntryId: stock?.generatedJournalEntryId ?? null,
        updatedAt: new Date(),
      })
      .where(and(
        eq(salesInvoices.id, input.invoiceId),
        eq(salesInvoices.orgId, orgId),
        eq(salesInvoices.isPosted, false),
      ));

    await tx.update(pendingAccountMovements)
      .set({ status: 'linked', linkedJournalEntryId: entry.id, updatedAt: new Date() })
      .where(and(
        eq(pendingAccountMovements.orgId, orgId),
        // Only this sales document's rows, not a purchase sharing the id.
        eq(pendingAccountMovements.sourceDocType, salesPendingSourceType(txInvoice.invoiceType)),
        eq(pendingAccountMovements.sourceDocId, txInvoice.id),
        eq(pendingAccountMovements.status, 'unposted'),
      ));

    await hooks.done?.(tx, entry.entryNumber);
    return {
      success: true,
      journalEntryId: entry.id,
      entryNumber: entry.entryNumber,
      stockVoucherId: stock?.id ?? null,
      stockVoucherNumber: stock?.voucherNumber ?? null,
      stockJournalEntryId: stock?.generatedJournalEntryId ?? null,
       postingBatchId,
    };
  });
}

export async function unpostSalesDocument(user: PostingUser, input: { invoiceId: number; reason?: string }, hooks: PostingHooks = {}) {
  const orgId = user.orgId;
  await assertSalesPermission(user, 'unpost');
  const invoice = await db.query.salesInvoices.findFirst({
    where: and(eq(salesInvoices.id, input.invoiceId), eq(salesInvoices.orgId, orgId)),
  });
  if (!invoice) throw new Error('الفاتورة غير موجودة');
  if (!invoice.isPosted) throw new Error('الفاتورة ليست مرحَّلة');
  await assertJournalAccess(user, invoice.journalId);
  await assertWarehouseAccess(user, invoice.warehouseId);

  return db.transaction(async (tx) => {
    await enterPostingMode(tx);
    await hooks.check?.(tx);
    const locked = await tx.execute(sql`
      SELECT id, invoice_number AS "invoiceNumber", invoice_type AS "invoiceType",
             is_posted AS "isPosted", posted_journal_entry_id AS "postedJournalEntryId",
             generated_stock_voucher_id AS "generatedStockVoucherId",
             generated_stock_journal_entry_id AS "generatedStockJournalEntryId"
      FROM sales_invoices
      WHERE id = ${input.invoiceId} AND org_id = ${orgId}
      FOR UPDATE
    `);
    const row = locked.rows[0] as {
      id: number; invoiceNumber: string; invoiceType: string; isPosted: boolean;
      postedJournalEntryId: number | null; generatedStockVoucherId: number | null;
      generatedStockJournalEntryId: number | null;
    } | undefined;
    if (!row?.isPosted) throw new Error('الفاتورة ليست مرحَّلة');

    // Only this invoice's own relations: a stock voucher (or any other
    // document) with the same numeric id must not be picked up, or its
    // entries would be unposted with this invoice / trip the sequence guard.
    const invoiceRelationType = row.invoiceType === 'credit_note'
      ? 'credit_note'
      : row.invoiceType === 'debit_note'
        ? 'debit_note'
        : row.invoiceType === 'return'
          ? 'sales_return'
          : 'sales_invoice';
    const relations = await tx.query.documentRelations.findMany({
      where: and(
        eq(documentRelations.orgId, orgId),
        eq(documentRelations.sourceDocumentType, invoiceRelationType),
        eq(documentRelations.sourceDocumentId, row.id),
      ),
    });
    const entryIds = Array.from(new Set([
      row.postedJournalEntryId,
      row.generatedStockJournalEntryId,
      ...relations
        .filter(relation => relation.generatedDocumentType === 'journal_entry')
        .map(relation => relation.generatedDocumentId),
    ].filter((value): value is number => Number.isInteger(value))));
    const stockVoucherIds = Array.from(new Set([
      row.generatedStockVoucherId,
      ...relations
        .filter(relation => relation.generatedDocumentType === 'stock_voucher')
        .map(relation => relation.generatedDocumentId),
    ].filter((value): value is number => Number.isInteger(value))));
    const stockRelations = stockVoucherIds.length > 0
      ? await tx.query.documentRelations.findMany({
          where: and(
            eq(documentRelations.orgId, orgId),
            eq(documentRelations.sourceDocumentType, 'stock_voucher'),
            inArray(documentRelations.sourceDocumentId, stockVoucherIds),
          ),
        })
      : [];
    const allRelations = [...relations, ...stockRelations];
    const allEntryIds = Array.from(new Set([
      ...entryIds,
      ...allRelations
        .filter(relation => relation.generatedDocumentType === 'journal_entry')
        .map(relation => relation.generatedDocumentId),
    ].filter((value): value is number => Number.isInteger(value))));

    const deletedDocuments: Array<Record<string, unknown>> = [];
    for (const entryId of allEntryIds) {
      const entry = await tx.query.journalEntries.findFirst({
        where: and(eq(journalEntries.id, entryId), eq(journalEntries.orgId, orgId)),
      });
      if (!entry) continue;
      deletedDocuments.push({
        documentType: 'journal_entry',
        documentId: entry.id,
        documentNumber: entry.entryNumber,
        journalId: entry.journalId,
        generatedDocumentType: entry.generatedDocType,
      });
      if (!entry.journalId) continue;
      const newer = await tx.execute(sql`
        SELECT id
        FROM journal_entries
        WHERE org_id = ${orgId}
          AND journal_id = ${entry.journalId}
          AND status = 'posted'
          AND id > ${entry.id}
          -- This invoice's own entries (sales and cost) may share one book.
          AND id NOT IN (${sql.join(allEntryIds.map((ownId) => sql`${ownId}`), sql`, `)})
        LIMIT 1
      `);
      if (newer.rows.length > 0) {
        throw new Error('لا يمكن فك الترحيل: توجد قيود لاحقة في نفس دفتر الترحيل');
      }
    }

    for (const voucherId of stockVoucherIds) {
      const voucher = await tx.query.stockVouchers.findFirst({
        where: and(eq(stockVouchers.id, voucherId), eq(stockVouchers.orgId, orgId)),
      });
      if (voucher) {
        deletedDocuments.push({
          documentType: 'stock_voucher',
          documentId: voucher.id,
          documentNumber: voucher.voucherNumber,
          journalId: voucher.sourceJournalId,
          generatedDocumentType: voucher.type,
        });
      }
    }

    const deletedStock = await deleteSalesStockMovement(tx, invoice, orgId);
    for (const deleted of deletedStock?.deletedDocuments ?? []) {
      deletedDocuments.push(deleted as Record<string, unknown>);
    }
    const costEntryId = deletedStock?.costEntry?.id;
    const entryIdsToDelete = allEntryIds.filter(entryId => entryId !== costEntryId);
    if (entryIdsToDelete.length > 0) {
      await tx.delete(journalEntries)
        .where(and(
          eq(journalEntries.orgId, orgId),
          inArray(journalEntries.id, entryIdsToDelete),
        ));
    }
    const relationIds = allRelations.map(relation => relation.id);
    if (relationIds.length > 0) {
      await tx.delete(documentRelations)
        .where(and(
          eq(documentRelations.orgId, orgId),
          inArray(documentRelations.id, relationIds),
        ));
    }
    await tx.update(pendingAccountMovements)
      .set({ status: 'unposted', linkedJournalEntryId: null, linkedStockVoucherId: null, updatedAt: new Date() })
      .where(and(
        eq(pendingAccountMovements.orgId, orgId),
        // Only this sales document's rows, not a purchase sharing the id.
        eq(pendingAccountMovements.sourceDocType, salesPendingSourceType(invoice.invoiceType)),
        eq(pendingAccountMovements.sourceDocId, invoice.id),
        eq(pendingAccountMovements.status, 'linked'),
      ));
    await tx.update(pendingStockMovements)
      .set({ status: 'unposted', linkedJournalEntryId: null, linkedStockVoucherId: null, updatedAt: new Date() })
      .where(and(
        eq(pendingStockMovements.orgId, orgId),
        eq(pendingStockMovements.sourceDocType, salesPendingSourceType(invoice.invoiceType)),
        eq(pendingStockMovements.sourceDocId, invoice.id),
        eq(pendingStockMovements.status, 'linked'),
      ));

    const postingBatchId = allRelations[0]?.postingBatchId ?? randomUUID();
    const auditSnapshot = Array.from(new Map(
      deletedDocuments.map((document) => [
        `${document.documentType}:${document.documentId}`,
        document,
      ]),
    ).values());
    await tx.insert(unpostAudit).values({
      orgId,
      postingBatchId,
      sourceDocumentType: allRelations[0]?.sourceDocumentType ?? row.invoiceType,
      sourceDocumentId: row.id,
      sourceDocumentNumber: row.invoiceNumber,
      userId: user.id,
      reason: input.reason ?? null,
      deletedDocuments: auditSnapshot,
    });

    await tx.update(salesInvoices)
      .set({
        isPosted: false,
        postedAt: null,
        postedJournalEntryId: null,
        generatedStockVoucherId: null,
        generatedStockJournalEntryId: null,
        updatedAt: new Date(),
      })
      .where(and(eq(salesInvoices.id, input.invoiceId), eq(salesInvoices.orgId, orgId)));

    await hooks.done?.(tx, null);
    return { success: true, postingBatchId, deletedDocuments: auditSnapshot };
  });
}

export async function postPurchaseDocument(user: PostingUser, input: { invoiceId: number; reason?: string }, hooks: PostingHooks = {}) {
  const orgId = user.orgId;
  const invoice = await db.query.purchaseInvoices.findFirst({
    where: and(eq(purchaseInvoices.id, input.invoiceId), eq(purchaseInvoices.orgId, orgId)),
  });
  if (!invoice) throw new Error('الفاتورة غير موجودة');
  if (invoice.isPosted) throw new Error('الفاتورة مرحَّلة مسبقاً');

  const journal = invoice.journalId
    ? await db.query.documentJournals.findFirst({
        where: and(eq(documentJournals.id, invoice.journalId), eq(documentJournals.orgId, orgId)),
      })
    : null;


  // Only purchase invoices (stock in) and purchase returns (stock out) post.
  const stockDirection = purchaseStockDirection(invoice.invoiceType);
  if (stockDirection === 0 && invoice.invoiceType !== 'debit_note')
    throw new Error('لا يُرحَّل من المشتريات إلا فاتورة المشتريات ومردود المشتريات');
  const isPurchaseReturn = stockDirection < 0;

  const effectiveJournal = {
    purchaseAccountId: journal?.purchaseAccountId ?? null,
    supplierAccountId: journal?.supplierAccountId ?? null,
    cashAccountId:     journal?.cashAccountId     ?? null,
    taxAccountId:      journal?.taxAccountId      ?? null,
    discountAccountId: journal?.discountAccountId ?? null,
  };

  const isCredit = invoice.paymentMethod === 'credit';
  const missingAccounts: string[] = [];
  if (!effectiveJournal.purchaseAccountId) missingAccounts.push('حساب المشتريات');
  if (isCredit  && !effectiveJournal.supplierAccountId && !(await ownAccountOf(db as never, orgId, 'supplier', invoice.supplierId))) missingAccounts.push('حساب ذمم الموردين (آجل)');
  if (!isCredit && !effectiveJournal.cashAccountId)     missingAccounts.push('حساب الصندوق/النقد');
  if (missingAccounts.length > 0)
    throw new Error(
      `لا يمكن ترحيل المستند لعدم اكتمال الروابط المحاسبية\nالحسابات الناقصة: ${missingAccounts.join('، ')}`
    );

  const { lines, isBalanced } = await buildPurchaseInvoiceLines(invoice, effectiveJournal, orgId);
  if (!isBalanced) throw new Error('لا يمكن ترحيل المستند: المدين لا يساوي الدائن في القيد المحاسبي');

  await validateAccounts(lines.map(l => l.accountId));

  return db.transaction(async (tx) => {
    await enterPostingMode(tx);
    await hooks.check?.(tx);
    const locked = await tx.execute(sql`
      SELECT id, is_posted AS "isPosted"
      FROM purchase_invoices
      WHERE id = ${input.invoiceId} AND org_id = ${orgId}
      FOR UPDATE
    `);
    const lockedRow = locked.rows[0] as { id: number; isPosted: boolean } | undefined;
    if (!lockedRow) throw new Error('الفاتورة غير موجودة');
    if (lockedRow.isPosted) throw new Error('الفاتورة مرحَّلة مسبقاً');

    if (invoice.invoiceType === 'debit_note') {
      throw new Error('إشعار المدين مستند مبيعات صادر ولا يجوز ترحيله من مسار المشتريات');
    }

    const issuance = parseIssuanceConfig(journal?.issuanceConfig);
    const outputJournal = await tx.query.documentJournals.findFirst({
      where: and(
        eq(documentJournals.id, Number(issuance.journalBookId)),
        eq(documentJournals.orgId, orgId),
        eq(documentJournals.isActive, true),
      ),
    });
    const stockBook = await tx.query.documentJournals.findFirst({
      where: and(
        eq(documentJournals.id, Number(issuance.inventoryDocBookId)),
        eq(documentJournals.orgId, orgId),
        eq(documentJournals.isActive, true),
      ),
    });
    if (!outputJournal || outputJournal.docType !== issuance.journalEntryType) {
      throw new Error('دفتر القيد الناتج لا يطابق نوع القيد المحدد في خصائص السندات المصدرة');
    }
    if (!stockBook || stockBook.docType !== issuance.inventoryDocType) {
      throw new Error('دفتر مستند المخزون الناتج لا يطابق نوع المستند المحدد في خصائص السندات المصدرة');
    }
    if (!stockBook.warehouseId || stockBook.warehouseId !== invoice.warehouseId) {
      throw new Error('دفتر سند التوريد يجب أن يكون مرتبطًا بنفس مخزن فاتورة المشتريات');
    }
    const stockDocTypeAccs = await resolveDocTypeAccountsByJournal(stockBook.id, orgId);
    const stockAccounts = {
      inventoryAccountId: stockDocTypeAccs?.inventoryAccountId ?? stockBook.inventoryAccountId ?? null,
      purchaseAccountId: stockDocTypeAccs?.purchaseAccountId ?? stockBook.purchaseAccountId ?? null,
    };
    if (!stockAccounts.inventoryAccountId || !stockAccounts.purchaseAccountId) {
      throw new Error('دفتر/تعريف ترحيل سند التوريد يجب أن يحدد حساب المخزون وحساب المشتريات');
    }
    await validateAccounts([stockAccounts.inventoryAccountId, stockAccounts.purchaseAccountId]);

    const entry = await insertJournalEntry({
      orgId,
      userId:          user.id,
      date:            invoice.invoiceDate,
      description:     `ترحيل ${isPurchaseReturn ? 'مردود مشتريات' : 'فاتورة مشتريات'} ${invoice.invoiceNumber}`,
      reference:       invoice.invoiceNumber,
      sourceDocType:   'purchase_invoice',
      sourceDocId:     invoice.id,
      sourceDocNumber: invoice.invoiceNumber,
      lines,
      journalId: outputJournal.id,
      generatedDocType: issuance.journalEntryType,
      tx,
    });

    const { number: stockNumber } = await reserveDocumentNumber(stockBook.id, orgId, tx);
    const invoiceItems = await tx.query.purchaseInvoiceItems.findMany({
      where: eq(purchaseInvoiceItems.invoiceId, invoice.id),
    });
    const stockItems = invoiceItems.filter((item) => item.productId && Number(item.quantity) !== 0);
    if (!stockItems.length) throw new Error('لا يمكن إنشاء سند توريد: الفاتورة لا تحتوي أصنافًا مخزنية');
    const [stockVoucher] = await tx.insert(stockVouchers).values({
      orgId,
      voucherNumber: stockNumber,
      type: isPurchaseReturn ? 'issue' : 'receipt',
      voucherDate: invoice.invoiceDate,
      warehouseId: invoice.warehouseId,
      branchId: null,
      supplierId: invoice.supplierId,
      reason: isPurchaseReturn
        ? `صرف أصناف مردود مشتريات ${invoice.invoiceNumber}`
        : `توريد أصناف من فاتورة مشتريات ${invoice.invoiceNumber}`,
      notes: invoice.notes,
      totalCost: '0',
      status: 'confirmed',
      userId: user.id,
      sourceDocType: 'purchase_invoice',
      sourceDocId: invoice.id,
      sourceDocNumber: invoice.invoiceNumber,
      sourceJournalId: stockBook.id,
    }).returning();
    // Posting is where the warehouse average moves (0102, services/costing.ts).
    // A purchase line enters at its net cost (after discount, before VAT),
    // under a row lock, and its effect is recorded so an unpost can restore
    // the previous average exactly. A purchase return goes out at the
    // average and does not change it.
    const costBase = { orgId, warehouseId: invoice.warehouseId ?? null };
    const costLines = [];
    for (const item of stockItems) {
      const quantity = Math.abs(Number(item.quantity));
      const unitCost = isPurchaseReturn
        ? await averageCostForPosting(tx, { ...costBase, productId: item.productId! })
        : purchaseLineNetCost(item).unitCost * Number(invoice.baseRate);
      costLines.push({ productId: item.productId!, quantity, unitCost });
    }
    const effects = isPurchaseReturn
      ? costLines.map(() => null)
      : await applyReceiptsOnPost(tx, costBase, costLines);
    let stockTotalValue = 0;
    const voucherItemRows = stockItems.map((item, index) => {
      const { quantity, unitCost } = costLines[index];
      const effect = effects[index];
      stockTotalValue += quantity * unitCost;
      return {
        voucherId: stockVoucher.id,
        orgId,
        productId: item.productId,
        productName: item.productName,
        quantity: quantity.toFixed(4),
        unitCost: unitCost.toFixed(4),
        totalCost: (quantity * unitCost).toFixed(4),
        sortOrder: index,
        avgCostBefore: effect ? effect.avgCostBefore.toFixed(4) : null,
        avgCostAfter: effect ? effect.avgCostAfter.toFixed(4) : null,
        postedQtyBefore: effect ? effect.postedQtyBefore.toFixed(4) : null,
      };
    });
    await tx.insert(stockVoucherItems).values(voucherItemRows);
    const stockTotal = stockTotalValue.toFixed(4);
    await tx.update(stockVouchers).set({ totalCost: stockTotal }).where(eq(stockVouchers.id, stockVoucher.id));

    const inventoryLine = {
      accountId: stockAccounts.inventoryAccountId,
      accountCode: '',
      accountName: 'المخزون',
      debit: isPurchaseReturn ? '0.0000' : stockTotal,
      credit: isPurchaseReturn ? stockTotal : '0.0000',
      description: isPurchaseReturn ? `صرف مخزون مردود مشتريات ${stockNumber}` : `مخزون سند التوريد ${stockNumber}`,
    };
    const purchasesLine = {
      accountId: stockAccounts.purchaseAccountId,
      accountCode: '',
      accountName: 'إجمالي المشتريات',
      debit: isPurchaseReturn ? stockTotal : '0.0000',
      credit: isPurchaseReturn ? '0.0000' : stockTotal,
      description: `تسوية مشتريات سند ${stockNumber}`,
    };
    const stockLines = isPurchaseReturn ? [purchasesLine, inventoryLine] : [inventoryLine, purchasesLine];
    const stockEntry = await insertJournalEntry({
      orgId,
      userId: user.id,
      date: invoice.invoiceDate,
      description: `قيد سند ${isPurchaseReturn ? 'صرف' : 'توريد'} ${stockNumber} من ${isPurchaseReturn ? 'مردود' : 'فاتورة'} ${invoice.invoiceNumber}`,
      reference: stockNumber,
      sourceDocType: isPurchaseReturn ? 'stock_issue' : 'stock_receipt',
      sourceDocId: stockVoucher.id,
      sourceDocNumber: stockNumber,
      lines: stockLines,
      journalId: stockBook.id,
      generatedDocType: issuance.inventoryDocType,
      tx,
    });
    await tx.update(stockVouchers).set({ generatedJournalEntryId: stockEntry.id }).where(eq(stockVouchers.id, stockVoucher.id));

    const [updatedInvoice] = await tx.update(purchaseInvoices)
      .set({
        isPosted: true,
        postedAt: new Date(),
        postedJournalEntryId: entry.id,
        generatedStockVoucherId: stockVoucher.id,
        generatedStockJournalEntryId: stockEntry.id,
        updatedAt: new Date(),
      })
      .where(and(eq(purchaseInvoices.id, invoice.id), eq(purchaseInvoices.orgId, orgId), eq(purchaseInvoices.isPosted, false)))
      .returning({ id: purchaseInvoices.id });
    if (!updatedInvoice) throw new Error('الفاتورة تغيرت حالتها أثناء الترحيل');

    await tx.update(pendingAccountMovements)
      .set({ status: 'linked', linkedJournalEntryId: entry.id, linkedStockVoucherId: stockVoucher.id, updatedAt: new Date() })
      .where(and(
        eq(pendingAccountMovements.orgId, orgId),
        eq(pendingAccountMovements.sourceDocType, 'purchase_invoice'),
        eq(pendingAccountMovements.sourceDocId, invoice.id),
        eq(pendingAccountMovements.status, 'unposted'),
      ));
    await tx.update(pendingStockMovements)
      .set({ status: 'linked', linkedJournalEntryId: stockEntry.id, linkedStockVoucherId: stockVoucher.id, updatedAt: new Date() })
      .where(and(
        eq(pendingStockMovements.orgId, orgId),
        eq(pendingStockMovements.sourceDocType, 'purchase_invoice'),
        eq(pendingStockMovements.sourceDocId, invoice.id),
        eq(pendingStockMovements.status, 'unposted'),
      ));

    await hooks.done?.(tx, entry.entryNumber);
    return {
      success: true,
      journalEntryId: entry.id,
      entryNumber: entry.entryNumber,
      stockVoucherId: stockVoucher.id,
      stockVoucherNumber: stockNumber,
      stockJournalEntryId: stockEntry.id,
      stockEntryNumber: stockEntry.entryNumber,
    };
  });
}

export async function unpostPurchaseDocument(user: PostingUser, input: { invoiceId: number; reason?: string }, hooks: PostingHooks = {}) {
  const orgId = user.orgId;
  const invoice = await db.query.purchaseInvoices.findFirst({
    where: and(eq(purchaseInvoices.id, input.invoiceId), eq(purchaseInvoices.orgId, orgId)),
  });
  if (!invoice) throw new Error('الفاتورة غير موجودة');
  if (!invoice.isPosted) throw new Error('الفاتورة ليست مرحَّلة');

  return db.transaction(async (tx) => {
    await enterPostingMode(tx);
    await hooks.check?.(tx);
    // Restore the warehouse average this posting produced, first, so a
    // later posting on the same product blocks the unpost before anything changes.
    if (invoice.generatedStockVoucherId) {
      const postedLines = await tx.query.stockVoucherItems.findMany({
        where: eq(stockVoucherItems.voucherId, invoice.generatedStockVoucherId),
      });
      // A purchase return recorded no effect (it went out at the average).
      await reverseReceiptsOnUnpost(tx, { orgId, warehouseId: invoice.warehouseId ?? null }, postedLines.map(postedReceiptLine));
    }
    await tx.update(purchaseInvoices)
      .set({
        isPosted: false,
        postedAt: null,
        postedJournalEntryId: null,
        generatedStockVoucherId: null,
        generatedStockJournalEntryId: null,
        updatedAt: new Date(),
      })
      .where(and(eq(purchaseInvoices.id, input.invoiceId), eq(purchaseInvoices.orgId, orgId)));

    const accountLinkCondition = invoice.postedJournalEntryId != null
      ? eq(pendingAccountMovements.linkedJournalEntryId, invoice.postedJournalEntryId)
      : isNull(pendingAccountMovements.linkedJournalEntryId);
    await tx.update(pendingAccountMovements)
      .set({ status: 'unposted', linkedJournalEntryId: null, linkedStockVoucherId: null, updatedAt: new Date() })
      .where(and(
        eq(pendingAccountMovements.orgId, orgId),
        eq(pendingAccountMovements.sourceDocType, 'purchase_invoice'),
        eq(pendingAccountMovements.sourceDocId, invoice.id),
        accountLinkCondition,
      ));
    const stockLinkCondition = invoice.generatedStockJournalEntryId != null
      ? eq(pendingStockMovements.linkedJournalEntryId, invoice.generatedStockJournalEntryId)
      : isNull(pendingStockMovements.linkedJournalEntryId);
    await tx.update(pendingStockMovements)
      .set({ status: 'unposted', linkedJournalEntryId: null, linkedStockVoucherId: null, updatedAt: new Date() })
      .where(and(
        eq(pendingStockMovements.orgId, orgId),
        eq(pendingStockMovements.sourceDocType, 'purchase_invoice'),
        eq(pendingStockMovements.sourceDocId, invoice.id),
        stockLinkCondition,
      ));

    // The generated entries and stock voucher go away, as with sales; their
    // numbers stay in the unpost audit.
    const entryIds = [invoice.postedJournalEntryId, invoice.generatedStockJournalEntryId]
      .filter((id): id is number => Number.isInteger(id));
    const deletedEntries = entryIds.length
      ? await tx.delete(journalEntries)
          .where(and(eq(journalEntries.orgId, orgId), inArray(journalEntries.id, entryIds)))
          .returning({ id: journalEntries.id, number: journalEntries.entryNumber, journalId: journalEntries.journalId, type: journalEntries.generatedDocType })
      : [];
    const deletedVouchers = invoice.generatedStockVoucherId
      ? await tx.delete(stockVouchers)
          .where(and(eq(stockVouchers.orgId, orgId), eq(stockVouchers.id, invoice.generatedStockVoucherId)))
          .returning({ id: stockVouchers.id, number: stockVouchers.voucherNumber, journalId: stockVouchers.sourceJournalId, type: stockVouchers.type })
      : [];
    const audited = (documentType: string) => (row: { id: number; number: string; journalId: number | null; type: string | null }) => ({
      documentType, documentId: row.id, documentNumber: row.number, journalId: row.journalId, generatedDocumentType: row.type,
    });
    await tx.insert(unpostAudit).values({
      orgId,
      postingBatchId: randomUUID(),
      sourceDocumentType: invoice.invoiceType === 'return' ? 'purchase_return' : 'purchase_invoice',
      sourceDocumentId: invoice.id,
      sourceDocumentNumber: invoice.invoiceNumber,
      userId: user.id,
      reason: input.reason ?? null,
      deletedDocuments: [...deletedEntries.map(audited('journal_entry')), ...deletedVouchers.map(audited('stock_voucher'))],
    });

    await hooks.done?.(tx, null);
    return { success: true };
  });
}
