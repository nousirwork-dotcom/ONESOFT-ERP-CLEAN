import { z } from 'zod';
import { eq, sql } from 'drizzle-orm';
import { protectedProcedure, router } from '../trpc.js';
import { db } from '../db.js';
import { inventoryCounts, purchaseInvoiceItems, purchaseInvoices, stockVoucherItems, stockVouchers } from '../schema.js';
import { can, canUseBook, forbid, hidesCost, isAdmin, rightsOf, SCREENS, type PermissionUser, type ScreenKey } from '../lib/permissions.js';
import { assertOpenDays, postAfterSave, postDocument, rowsOf, type PostingTable } from '../services/postingPipeline.js';
import { lockManualEntry, lockVoucher, saveEntryEffect, saveVoucherEffect } from '../services/financialPosting.js';
import { saveStockVoucherEffects } from '../services/stockVoucherPosting.js';
import { saveCountEffects } from '../services/countPosting.js';
import type { DbClient } from '../services/PostingEngine.js';
import { syncUnpostedPurchaseEffects } from './purchases.js';

type Approval = {
  id: number; table: PostingTable; documentId: number; screen: ScreenKey; number: string; day: string; amount: string | null;
  warehouseId: number | null; journalId: number | null; status: 'pending' | 'approved' | 'rejected'; revision: number;
  requestedBy: number | null; requestedName: string; requestedAt: string; decidedBy: number | null; decidedName: string | null; decidedAt: string | null; reason: string | null;
};
const FIELDS = sql`a.id, a.doc_table AS "table", a.document_id AS "documentId", a.screen, a.document_number AS number, to_char(a.document_date, 'YYYY-MM-DD') AS day, a.amount,
  a.warehouse_id AS "warehouseId", a.journal_id AS "journalId", a.status, a.revision, a.requested_by AS "requestedBy", a.requested_name AS "requestedName",
  a.requested_at AS "requestedAt", a.decided_by AS "decidedBy", a.decided_name AS "decidedName", a.decided_at AS "decidedAt", a.reason`;
/** The document's last round, not one it has since been sent again from. */
const CURRENT = sql`NOT EXISTS (SELECT 1 FROM document_approvals n WHERE n.doc_table = a.doc_table AND n.document_id = a.document_id AND n.id > a.id)`;

/** Whoever may post the document, in its branch and book, approves it; never whoever sent it. */
async function mayDecide(user: PermissionUser, approval: Approval): Promise<boolean> {
  if (isAdmin(user)) return true;
  const rights = await rightsOf(user);
  return approval.requestedBy !== user.id && can(rights, approval.screen, 'post')
    && (!approval.warehouseId || !rights.branches.length || rights.branches.includes(approval.warehouseId))
    && canUseBook(user, approval.journalId);
}

async function waitingFor(user: PermissionUser): Promise<Approval[]> {
  const rows = rowsOf(await db.execute(sql`
    SELECT ${FIELDS} FROM document_approvals a WHERE a.org_id = ${user.orgId} AND a.status = 'pending' ORDER BY a.requested_at LIMIT 500
  `)) as unknown as Approval[];
  const mine: Approval[] = [];
  for (const row of rows) if (await mayDecide(user, row)) mine.push(row);
  return mine;
}

/** Locked, still waiting, and unchanged since it was read. */
async function lockPending(tx: DbClient, user: PermissionUser, input: { id: number; revision: number }) {
  const [approval] = rowsOf(await tx.execute(sql`SELECT ${FIELDS} FROM document_approvals a WHERE a.id = ${input.id} AND a.org_id = ${user.orgId} FOR UPDATE`)) as unknown as Approval[];
  if (!approval) throw new Error('المستند اتحذف أو اترجع للتعديل');
  if (approval.status !== 'pending') throw new Error(`المستند ${approval.status === 'approved' ? 'اتعمد' : 'اترفض'} بالفعل من ${approval.decidedName ?? 'مستخدم تاني'}`);
  if (approval.revision !== input.revision) throw new Error('المستند اتعدّل بعد ما فتحته. راجعه تاني قبل القرار');
  if (!await mayDecide(user, approval)) throw forbid(approval.requestedBy === user.id ? 'لا يمكنك اعتماد مستند أنشأته بنفسك' : 'ليس لديك صلاحية اعتماد هذا المستند');
  return approval;
}

/** What saving left out while the document waited. A sale took effect when it was saved. */
async function applyEffect(tx: DbClient, orgId: number, { table, documentId: id }: Approval) {
  if (table === 'entry') await saveEntryEffect(tx, await lockManualEntry(tx, orgId, id));
  if (table === 'receipt' || table === 'payment') {
    const source = `${table}_voucher` as const;
    await saveVoucherEffect(tx, source, await lockVoucher(tx, source, orgId, id));
  }
  if (table === 'stock') {
    const [voucher] = await tx.select().from(stockVouchers).where(eq(stockVouchers.id, id)).for('update');
    await saveStockVoucherEffects(tx, voucher, await tx.select().from(stockVoucherItems).where(eq(stockVoucherItems.voucherId, id)));
  }
  if (table === 'count') {
    const [count] = await tx.select().from(inventoryCounts).where(eq(inventoryCounts.id, id)).for('update');
    await saveCountEffects(tx, count);
  }
  if (table === 'purchase') {
    const [invoice] = await tx.select().from(purchaseInvoices).where(eq(purchaseInvoices.id, id)).for('update');
    await syncUnpostedPurchaseEffects(tx as Parameters<typeof syncUnpostedPurchaseEffects>[0], invoice, await tx.select().from(purchaseInvoiceItems).where(eq(purchaseInvoiceItems.invoiceId, id)), orgId);
  }
}

const decide = (tx: DbClient, user: { id: number; name?: string | null }, id: number, status: 'approved' | 'rejected', reason: string | null) => tx.execute(sql`
  UPDATE document_approvals SET status = ${status}, decided_by = ${user.id}, decided_name = ${user.name ?? ''}, decided_at = now(), reason = ${reason} WHERE id = ${id}`);

type DiscountRequest = {
  id: number; customer: string | null; linePct: number; docPct: number; amount: number; reason: string; requestedBy: number; requestedName: string; requestedAt: string;
  decidedName: string | null; note: string | null; invoice: string | null; state: 'pending' | 'approved' | 'rejected' | 'used' | 'expired';
};
/** Those the user may decide, and their own; administrators see them all. */
async function discountRequests(user: PermissionUser) {
  const approver = isAdmin(user) || (await rightsOf(user)).actions.includes('approve_discount');
  const rows = rowsOf(await db.execute(sql`
    SELECT r.id, c.name AS customer, r.line_pct::float8 AS "linePct", r.doc_pct::float8 AS "docPct", r.amount::float8 AS amount, r.reason, r.requested_by AS "requestedBy", r.requested_name AS "requestedName",
      r.requested_at AS "requestedAt", r.decided_name AS "decidedName", r.note, s.invoice_number AS invoice,
      CASE WHEN r.status <> 'approved' THEN r.status WHEN r.used_invoice_id IS NOT NULL THEN 'used' WHEN r.valid_until < now() THEN 'expired' ELSE 'approved' END AS state
    FROM discount_requests r LEFT JOIN customers c ON c.id = r.customer_id LEFT JOIN sales_invoices s ON s.id = r.used_invoice_id
    WHERE r.org_id = ${user.orgId} AND (${approver} OR r.requested_by = ${user.id}) ORDER BY (r.status = 'pending') DESC, r.id DESC LIMIT 200`)) as unknown as DiscountRequest[];
  return rows.map((row) => ({ ...row, mayDecide: row.state === 'pending' && approver && (isAdmin(user) || row.requestedBy !== user.id) }));
}

const named = (rows: Approval[]) => rows.map((row) => ({ ...row, label: SCREENS[row.screen]?.[1] ?? row.screen }));
const decision = z.object({ id: z.number().int().positive(), revision: z.number().int() });

export const approvalsRouter = router({
  /** For the badge: what waits for this user, and what came back to them. */
  count: protectedProcedure.query(async ({ ctx }) => {
    const { rows: [row] } = await db.execute(sql`
      SELECT count(*)::int AS returned FROM document_approvals a WHERE a.org_id = ${ctx.user.orgId} AND a.status = 'rejected' AND a.requested_by = ${ctx.user.id} AND ${CURRENT}`);
    const requests = await discountRequests(ctx.user);
    return {
      waiting: (await waitingFor(ctx.user)).length, returned: Number(row.returned),
      discounts: requests.filter((request) => request.mayDecide).length,
      /** Approved and not used yet. */
      ready: requests.filter((request) => request.requestedBy === ctx.user.id && request.state === 'approved').length,
    };
  }),

  list: protectedProcedure.input(z.object({ view: z.enum(['waiting', 'mine', 'decided']) })).query(async ({ ctx, input }) => {
    if (input.view === 'waiting') return named(await waitingFor(ctx.user));
    const filter = input.view === 'mine' ? sql`a.requested_by = ${ctx.user.id} AND ${CURRENT}`
      : isAdmin(ctx.user) ? sql`a.status <> 'pending'` : sql`a.status <> 'pending' AND a.decided_by = ${ctx.user.id}`;
    return named(rowsOf(await db.execute(sql`
      SELECT ${FIELDS} FROM document_approvals a WHERE a.org_id = ${ctx.user.orgId} AND ${filter}
      ORDER BY (a.status = 'rejected' AND ${input.view === 'mine'}) DESC, COALESCE(a.decided_at, a.requested_at) DESC LIMIT 200
    `)) as unknown as Approval[]);
  }),

  /** The document as it is now, to decide on. */
  details: protectedProcedure.input(z.object({ id: z.number().int().positive() })).query(async ({ ctx, input }) => {
    const { orgId } = ctx.user;
    const [approval] = rowsOf(await db.execute(sql`SELECT ${FIELDS} FROM document_approvals a WHERE a.id = ${input.id} AND a.org_id = ${orgId}`)) as unknown as Approval[];
    if (!approval) throw new Error('المستند اتحذف أو اترجع للتعديل');
    const deciding = await mayDecide(ctx.user, approval);
    if (!deciding && approval.requestedBy !== ctx.user.id && approval.decidedBy !== ctx.user.id) throw forbid('ليس لديك صلاحية عرض هذا المستند');
    const id = approval.documentId;
    const voucher = (name: string, party: string, debit: string, credit: string) => ({
      head: sql`SELECT concat_ws(' - ', NULLIF(${sql.identifier(party)}, ''), NULLIF(description, '')) AS note FROM ${sql.identifier(name)} WHERE id = ${id} AND org_id = ${orgId}`,
      lines: sql`SELECT concat(c.code, ' - ', c.name) AS name, x.debit AS a, x.credit AS b FROM ${sql.identifier(name)} d
        CROSS JOIN LATERAL (VALUES (1, d.${sql.identifier(debit)}, d.amount * d.base_rate, 0::numeric), (2, d.${sql.identifier(credit)}, 0, d.amount * d.base_rate)) x(n, account_id, debit, credit)
        JOIN chart_of_accounts c ON c.id = x.account_id WHERE d.id = ${id} AND d.org_id = ${orgId} ORDER BY x.n`,
    });
    const invoice = (name: string, party: string) => ({
      head: sql`SELECT concat_ws(' - ', NULLIF(${sql.identifier(party)}, ''), NULLIF(notes, '')) AS note FROM ${sql.identifier(`${name}_invoices`)} WHERE id = ${id} AND org_id = ${orgId}`,
      lines: sql`SELECT product_name AS name, quantity AS a, total AS b FROM ${sql.identifier(`${name}_invoice_items`)} WHERE invoice_id = ${id} AND org_id = ${orgId} ORDER BY sort_order, id`,
    });
    const source = {
      receipt: () => voucher('receipt_vouchers', 'received_from', 'account_id', 'contra_account_id'),
      payment: () => voucher('payment_vouchers', 'paid_to', 'contra_account_id', 'account_id'),
      sales: () => invoice('sales', 'customer_name'),
      purchase: () => invoice('purchase', 'supplier_name'),
      entry: () => ({
        head: sql`SELECT description AS note FROM journal_entries WHERE id = ${id} AND org_id = ${orgId}`,
        lines: sql`SELECT concat_ws(' - ', account_code, account_name, NULLIF(description, '')) AS name, debit AS a, credit AS b FROM journal_entry_lines WHERE entry_id = ${id} AND org_id = ${orgId} ORDER BY sort_order, id`,
      }),
      stock: () => ({
        head: sql`SELECT concat_ws(' - ', w.name || COALESCE(' ← ' || t.name, ''), NULLIF(d.reason, ''), NULLIF(d.notes, '')) AS note FROM stock_vouchers d
          LEFT JOIN warehouses w ON w.id = d.warehouse_id LEFT JOIN warehouses t ON t.id = d.to_warehouse_id WHERE d.id = ${id} AND d.org_id = ${orgId}`,
        lines: sql`SELECT concat_ws(' - ', product_code, product_name) AS name, quantity AS a, total_cost AS b FROM stock_voucher_items WHERE voucher_id = ${id} AND org_id = ${orgId} ORDER BY sort_order, id`,
      }),
      count: () => ({
        head: sql`SELECT concat_ws(' - ', w.name, NULLIF(d.notes, '')) AS note FROM inventory_counts d LEFT JOIN warehouses w ON w.id = d.warehouse_id WHERE d.id = ${id} AND d.org_id = ${orgId}`,
        lines: sql`SELECT product_name AS name, system_quantity AS a, actual_quantity AS b FROM inventory_count_items WHERE count_id = ${id} AND org_id = ${orgId} AND difference <> 0 ORDER BY sort_order, id`,
      }),
    }[approval.table]();
    const [[head], lines] = [rowsOf(await db.execute(source.head)), rowsOf(await db.execute(source.lines))];
    const hideCost = ['stock', 'purchase'].includes(approval.table) && await hidesCost(ctx.user);
    const columns = approval.table === 'count' ? ['رصيد النظام', 'الفعلي'] : ['sales', 'purchase', 'stock'].includes(approval.table) ? ['الكمية', hideCost ? '' : 'القيمة'] : ['مدين', 'دائن'];
    return {
      ...named([approval])[0], mayDecide: deciding && approval.status === 'pending', note: String(head?.note ?? ''), columns,
      lines: lines.map((line) => ({ name: String(line.name ?? ''), a: Number(line.a ?? 0), b: hideCost ? null : Number(line.b ?? 0) })),
    };
  }),

  discountRequests: protectedProcedure.query(({ ctx }) => discountRequests(ctx.user)),

  /** An approval holds for one sale to that customer, within a day. Nobody approves more than they may give. */
  decideDiscount: protectedProcedure.input(z.object({ id: z.number().int().positive(), approve: z.boolean(), note: z.string().trim().max(500).default('') })).mutation(async ({ ctx, input }) => {
    const request = (await discountRequests(ctx.user)).find((row) => row.id === input.id);
    if (!request) throw new Error('الطلب غير موجود');
    if (!request.mayDecide) throw forbid(request.state !== 'pending' ? 'الطلب عليه قرار بالفعل' : request.requestedBy === ctx.user.id ? 'لا يمكنك اعتماد طلبك بنفسك' : 'ليس لديك صلاحية اعتماد الخصومات');
    if (!input.approve && !input.note) throw new Error('اكتب سبب الرفض');
    if (input.approve && !isAdmin(ctx.user)) {
      const rights = await rightsOf(ctx.user);
      if (request.linePct > rights.maxLineDiscount + 0.01 || request.docPct > rights.maxDocDiscount + 0.01) throw forbid(`الخصم أعلى من حدك (${rights.maxLineDiscount}% للصنف، ${rights.maxDocDiscount}% للفاتورة)`);
    }
    const { rows } = await db.execute(sql`
      UPDATE discount_requests SET status = ${input.approve ? 'approved' : 'rejected'}, note = ${input.note || null}, decided_by = ${ctx.user.id}, decided_name = ${ctx.user.name ?? ''}, decided_at = now(),
        valid_until = ${input.approve ? sql`now() + interval '24 hours'` : sql`NULL`} WHERE id = ${input.id} AND org_id = ${ctx.user.orgId} AND status = 'pending' RETURNING id`);
    if (!rows.length) throw new Error('الطلب عليه قرار بالفعل');
    return { success: true };
  }),

  /** Gives the document its effect, then posts it unless its type posts only from the posting center. */
  approve: protectedProcedure.input(decision).mutation(async ({ ctx, input }) => {
    const approval = await db.transaction(async (tx) => {
      const found = await lockPending(tx, ctx.user, input);
      await assertOpenDays(tx, ctx.user.orgId, found.day);
      await applyEffect(tx, ctx.user.orgId, found);
      await decide(tx, ctx.user, found.id, 'approved', null);
      return found;
    });
    const posting = await postAfterSave(ctx.user, approval.table, approval.documentId);
    if (posting.isPosted || posting.postingError) return { isPosted: posting.isPosted, note: posting.postingError ?? null };
    try {
      await postDocument(ctx.user, approval.table, approval.documentId);
      return { isPosted: true, note: null };
    } catch (error) {
      return { isPosted: false, note: error instanceof Error ? error.message : String(error) };
    }
  }),

  reject: protectedProcedure.input(decision.extend({ reason: z.string().trim().min(1, 'اكتب سبب الرفض').max(500) })).mutation(({ ctx, input }) => db.transaction(async (tx) => {
    const approval = await lockPending(tx, ctx.user, input);
    await decide(tx, ctx.user, approval.id, 'rejected', input.reason);
    return { success: true };
  })),
});
