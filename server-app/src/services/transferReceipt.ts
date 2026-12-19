import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db.js';
import { lacksStock } from '../lib/stockGuard.js';
import { inventory, pendingStockMovements, stockVoucherItems, stockVouchers, warehouses } from '../schema.js';
import { forbid, isAdmin, rightsOf, type PermissionUser, type Rights } from '../lib/permissions.js';
import { dropApproval, isHeld } from './approvals.js';
import { assertOpenDays, rowsOf } from './postingPipeline.js';
import { removeStockVoucherEffects, saveStockVoucherEffects, STOCK_VOUCHER_SOURCE } from './stockVoucherPosting.js';
import type { DbClient } from './PostingEngine.js';

/**
 * Receiving a transfer by approval (0185). A transfer into a warehouse marked
 * «استلام التحويلات بموافقة» moves nothing when saved: the quantity stays in the
 * sending warehouse's balance, with nothing in between, until one of that
 * warehouse's users, with the right, accepts it whole: then it leaves the sending
 * warehouse and comes into the receiving one at once, and may post. Rejecting,
 * with a reason, moves nothing; the sender edits the voucher (it waits again) or deletes it.
 */

type Voucher = typeof stockVouchers.$inferSelect;
type Person = PermissionUser & { name?: string | null };
export type ReceiptStatus = 'pending' | 'accepted' | 'rejected' | 'cancelled';

/** What a transfer saved into this warehouse starts as. */
export async function receiptStatusFor(tx: DbClient, orgId: number, type: string, toWarehouseId: number | null | undefined): Promise<ReceiptStatus | null> {
  if (type !== 'transfer' || !toWarehouseId) return null;
  const [row] = await tx.select({ receiveApproval: warehouses.receiveApproval }).from(warehouses)
    .where(and(eq(warehouses.id, toWarehouseId), eq(warehouses.orgId, orgId)));
  return row?.receiveApproval ? 'pending' : null;
}

/**
 * A transfer waiting moves nothing, so saving it checks here that the sending
 * warehouse has its quantities now; accepting checks again, as it moves them.
 */
export async function assertCanSend(tx: DbClient, orgId: number, warehouseId: number, items: Array<{ productId: number | null; productName: string; quantity: string }>) {
  const totals = new Map<number, { name: string; quantity: number }>();
  for (const item of items) {
    if (!item.productId) continue;
    const total = totals.get(item.productId) ?? { name: item.productName, quantity: 0 };
    total.quantity += Number(item.quantity);
    totals.set(item.productId, total);
  }
  for (const [productId, total] of totals) {
    const [row] = rowsOf(await tx.execute(sql`SELECT COALESCE(sum(quantity), 0)::float8 AS q FROM inventory WHERE org_id = ${orgId} AND product_id = ${productId} AND warehouse_id = ${warehouseId}`));
    const next = Number(row?.q ?? 0) - total.quantity;
    if (await lacksStock(tx, warehouseId, productId, next, -total.quantity)) throw new Error(`الكمية المتاحة من الصنف "${total.name}" في المخزن المحوِّل أقل من المطلوب`);
  }
}

/** Refused while the transfer has not been accepted. */
export async function assertReceived(client: DbClient, orgId: number, id: number) {
  const [row] = rowsOf(await client.execute(sql`SELECT receipt_status, receipt_reason FROM stock_vouchers WHERE id = ${id} AND org_id = ${orgId}`));
  if (row?.receipt_status === 'pending') throw new Error('سند التحويل بانتظار موافقة المخزن المستلم، ويُرحَّل بعد قبوله');
  if (row?.receipt_status === 'cancelled') throw new Error('سند التحويل ملغى، فلا يُرحَّل');
  if (row?.receipt_status === 'rejected') throw new Error(`رفض المخزن المستلم سند التحويل: ${row.receipt_reason ?? ''}. عدّل السند واحفظه ليُرسَل مرة أخرى، أو احذفه`);
}

export async function awaitsReceipt(client: DbClient, orgId: number, id: number) {
  const [row] = rowsOf(await client.execute(sql`SELECT receipt_status FROM stock_vouchers WHERE id = ${id} AND org_id = ${orgId}`));
  return ['pending', 'rejected', 'cancelled'].includes(String(row?.receipt_status));
}

/** The receiving warehouse's users with the right decide; never whoever sent it, unless an administrator. */
async function mayReceive(user: PermissionUser, voucher: Pick<Voucher, 'toWarehouseId' | 'userId'>, known?: Rights) {
  if (isAdmin(user)) return true;
  const rights = known ?? await rightsOf(user);
  return voucher.userId !== user.id && rights.actions.includes('approve_transfer')
    && (!rights.branches.length || (!!voucher.toWarehouseId && rights.branches.includes(voucher.toWarehouseId)));
}

async function refusal(user: PermissionUser, voucher: Voucher) {
  if (voucher.userId === user.id && !isAdmin(user)) return 'لا يمكنك الموافقة على سند تحويل أرسلته بنفسك';
  return 'ليس لديك صلاحية الموافقة على التحويلات الواردة إلى هذا المخزن';
}

type Incoming = {
  id: number; number: string; day: string; fromWarehouse: string | null; toWarehouse: string | null; toWarehouseId: number | null;
  fromBranch: string | null; toBranch: string | null; sender: string | null; userId: number | null; reason: string | null; notes: string | null;
  items: number; quantity: number; value: number; status: ReceiptStatus; decidedName: string | null; decidedAt: string | null;
  decidedBy: number | null; decisionReason: string | null; isPosted: boolean; senderApproval: boolean;
};

/** The transfers that receive by approval, with their warehouses, branches, sender and totals. */
const transfers = (orgId: number, where: ReturnType<typeof sql>, order: ReturnType<typeof sql>) => db.execute(sql`
  SELECT v.id, v.voucher_number AS number, to_char(v.voucher_date, 'YYYY-MM-DD') AS day, w.name AS "fromWarehouse", t.name AS "toWarehouse",
    v.to_warehouse_id AS "toWarehouseId", bw.name AS "fromBranch", bt.name AS "toBranch", COALESCE(NULLIF(u.name, ''), u.username) AS sender,
    v.user_id AS "userId", v.reason, v.notes, v.receipt_status AS status, v.receipt_decided_by AS "decidedBy", v.receipt_decided_name AS "decidedName",
    v.receipt_decided_at AS "decidedAt", v.receipt_reason AS "decisionReason", v.is_posted AS "isPosted",
    s.items, s.quantity, s.value,
    EXISTS (SELECT 1 FROM document_approvals a WHERE a.org_id = v.org_id AND a.doc_table = 'stock' AND a.document_id = v.id AND a.status <> 'approved'
      AND NOT EXISTS (SELECT 1 FROM document_approvals n WHERE n.doc_table = a.doc_table AND n.document_id = a.document_id AND n.id > a.id)) AS "senderApproval"
  FROM stock_vouchers v
  CROSS JOIN LATERAL (SELECT count(*)::int AS items, COALESCE(sum(i.quantity), 0)::float8 AS quantity, COALESCE(sum(i.total_cost), 0)::float8 AS value
    FROM stock_voucher_items i WHERE i.voucher_id = v.id) s0
  -- Until it posts, a transfer is worth its quantities at the sending warehouse's average cost.
  CROSS JOIN LATERAL (SELECT s0.items, s0.quantity, CASE WHEN v.is_posted THEN s0.value ELSE (SELECT COALESCE(sum(i.quantity * COALESCE(
    (SELECT c.avg_cost FROM inventory c WHERE c.org_id = v.org_id AND c.product_id = i.product_id AND c.warehouse_id = v.warehouse_id ORDER BY c.id LIMIT 1), 0)), 0)::float8
    FROM stock_voucher_items i WHERE i.voucher_id = v.id) END AS value) s
  LEFT JOIN warehouses w ON w.id = v.warehouse_id LEFT JOIN warehouses t ON t.id = v.to_warehouse_id
  LEFT JOIN branches bw ON bw.id = w.branch_id LEFT JOIN branches bt ON bt.id = t.branch_id
  LEFT JOIN users u ON u.id = v.user_id
  WHERE v.org_id = ${orgId} AND v.type = 'transfer' AND v.source_doc_id IS NULL AND v.receipt_status IS NOT NULL AND ${where}
  ORDER BY ${order} LIMIT 500
`).then((result) => rowsOf(result) as unknown as Incoming[]);

/** Waiting for this user; or decided (by them, or by anyone for an administrator); or sent by them. */
export async function incomingTransfers(user: PermissionUser, view: 'waiting' | 'decided' | 'sent') {
  const filter = view === 'waiting' ? sql`v.receipt_status = 'pending'`
    : view === 'sent' ? sql`v.user_id = ${user.id}`
      : isAdmin(user) ? sql`v.receipt_status <> 'pending'` : sql`v.receipt_status <> 'pending' AND v.receipt_decided_by = ${user.id}`;
  const rows = await transfers(user.orgId, filter, view === 'waiting' ? sql`v.voucher_date, v.id` : sql`COALESCE(v.receipt_decided_at, v.created_at) DESC, v.id DESC`);
  const rights = isAdmin(user) ? undefined : await rightsOf(user);
  const result = [];
  for (const row of rows) {
    const deciding = row.status === 'pending' && await mayReceive(user, row, rights);
    if (view === 'waiting' && !deciding) continue;
    result.push({ ...row, mayDecide: deciding && !row.senderApproval });
  }
  return result;
}

/** The voucher and its lines, for whoever may decide it, sent it or decided it. */
export async function transferDetails(user: PermissionUser, id: number) {
  const [row] = await transfers(user.orgId, sql`v.id = ${id}`, sql`v.id`);
  if (!row) throw new Error('سند التحويل غير موجود');
  const deciding = row.status === 'pending' && await mayReceive(user, row);
  if (!deciding && row.userId !== user.id && row.decidedBy !== user.id && !isAdmin(user)) throw forbid('ليس لديك صلاحية عرض هذا السند');
  const items = await db.select().from(stockVoucherItems).where(eq(stockVoucherItems.voucherId, id))
    .orderBy(asc(stockVoucherItems.sortOrder), asc(stockVoucherItems.id));
  // Not posted yet: each item at the sending warehouse's average cost.
  const [source] = row.isPosted ? [] : await db.select({ id: stockVouchers.warehouseId }).from(stockVouchers).where(eq(stockVouchers.id, id));
  const left = !source?.id ? new Map<number, number>() : new Map((await db.select().from(inventory).where(and(
    eq(inventory.orgId, user.orgId), eq(inventory.warehouseId, source.id),
    inArray(inventory.productId, items.map((item) => item.productId).filter((productId): productId is number => productId !== null).concat(0)),
  ))).map((stock) => [stock.productId, Number(stock.avgCost ?? 0)]));
  return {
    ...row, mayDecide: deciding && !row.senderApproval,
    mayCancel: (row.status === 'pending' || row.status === 'rejected') && (row.userId === user.id || isAdmin(user)),
    items: items.map((item) => {
      const cost = (item.productId !== null && left.get(item.productId)) || Number(item.unitCost ?? 0);
      return { id: item.id, code: item.productCode, name: item.productName, unit: item.unit, quantity: Number(item.quantity), unitCost: cost, totalCost: Number(item.quantity) * cost };
    }),
  };
}

/**
 * Locked, still waiting, unchanged since it was read (the same lines: saving
 * over a voucher gives it new ones), and the user's to decide.
 */
async function lockPending(tx: DbClient, user: PermissionUser, id: number, seen: number[]) {
  const [voucher] = await tx.select().from(stockVouchers)
    .where(and(eq(stockVouchers.id, id), eq(stockVouchers.orgId, user.orgId), eq(stockVouchers.type, 'transfer'))).for('update');
  if (!voucher || voucher.sourceDocId !== null || !voucher.receiptStatus) throw new Error('سند التحويل غير موجود أو حُذف');
  if (voucher.receiptStatus !== 'pending') {
    throw new Error(`سند التحويل ${voucher.receiptStatus === 'accepted' ? 'قُبل' : 'رُفض'} بالفعل من ${voucher.receiptDecidedName || 'مستخدم آخر'}`);
  }
  const lines = await tx.select({ id: stockVoucherItems.id }).from(stockVoucherItems).where(eq(stockVoucherItems.voucherId, id));
  const now = lines.map((line) => line.id).sort((a, b) => a - b).join(',');
  if (now !== [...seen].sort((a, b) => a - b).join(',')) throw new Error('عدّل المرسِل سند التحويل بعد فتحه. راجعه مرة أخرى قبل القرار');
  if (!await mayReceive(user, voucher)) throw forbid(await refusal(user, voucher));
  if (await isHeld(tx, user.orgId, 'stock', id)) throw new Error('سند التحويل بانتظار اعتماد جهة الإرسال أولًا');
  await assertOpenDays(tx, user.orgId, voucher.voucherDate);
  return voucher;
}

const decided = (user: Person, status: ReceiptStatus, reason: string | null) => ({
  receiptStatus: status, receiptDecidedBy: user.id, receiptDecidedName: user.name ?? '', receiptDecidedAt: new Date(), receiptReason: reason,
});

/**
 * The whole transfer, now: out of the sending warehouse (refused if it no longer
 * has the quantity, unless it may go below zero) and into the receiving one.
 */
export async function acceptTransfer(tx: DbClient, user: Person, id: number, seen: number[], note: string | null) {
  const voucher = await lockPending(tx, user, id, seen);
  const [moved] = await tx.select({ id: pendingStockMovements.id }).from(pendingStockMovements).where(and(
    eq(pendingStockMovements.orgId, voucher.orgId), eq(pendingStockMovements.sourceDocType, STOCK_VOUCHER_SOURCE), eq(pendingStockMovements.sourceDocId, voucher.id),
  )).limit(1);
  if (moved) throw new Error('سند التحويل حرّك المخزون بالفعل');
  const [accepted] = await tx.update(stockVouchers).set(decided(user, 'accepted', note)).where(eq(stockVouchers.id, voucher.id)).returning();
  await saveStockVoucherEffects(tx, accepted, await tx.select().from(stockVoucherItems).where(eq(stockVoucherItems.voucherId, voucher.id)));
  return accepted;
}

/** Nothing moved while it waited, so nothing moves back; the voucher stays, refused, for its sender to edit or delete. */
export async function rejectTransfer(tx: DbClient, user: Person, id: number, seen: number[], reason: string) {
  const voucher = await lockPending(tx, user, id, seen);
  // Saved before receiving left everything in the sending warehouse: such a voucher's movements go.
  await removeStockVoucherEffects(tx, voucher);
  await tx.update(stockVouchers).set(decided(user, 'rejected', reason)).where(eq(stockVouchers.id, voucher.id));
  return voucher;
}

/**
 * Its sender (or an administrator) withdraws a transfer still waiting, or one the
 * receiving warehouse rejected. Nothing moved, so nothing moves back; it stays on
 * record as cancelled and is neither edited nor posted.
 */
export async function cancelTransfer(tx: DbClient, user: Person, id: number, reason: string | null) {
  const [voucher] = await tx.select().from(stockVouchers)
    .where(and(eq(stockVouchers.id, id), eq(stockVouchers.orgId, user.orgId), eq(stockVouchers.type, 'transfer'))).for('update');
  if (!voucher || voucher.sourceDocId !== null || !voucher.receiptStatus) throw new Error('سند التحويل غير موجود أو حُذف');
  if (voucher.receiptStatus === 'accepted') throw new Error(`قبل المخزن المستلم سند التحويل بالفعل (${voucher.receiptDecidedName || 'مستخدم آخر'})، فلا يُلغى`);
  if (voucher.receiptStatus === 'cancelled') throw new Error('سند التحويل ملغى بالفعل');
  if (voucher.userId !== user.id && !isAdmin(user)) throw forbid('يلغي سند التحويل مُرسِله فقط');
  await assertOpenDays(tx, user.orgId, voucher.voucherDate);
  await removeStockVoucherEffects(tx, voucher);
  await dropApproval(tx, user.orgId, 'stock', voucher.id);
  await tx.update(stockVouchers).set(decided(user, 'cancelled', reason)).where(eq(stockVouchers.id, voucher.id));
  return voucher;
}

/** For the badge: transfers waiting for this user. */
export async function waitingCount(user: PermissionUser) {
  return (await incomingTransfers(user, 'waiting')).filter((row) => row.mayDecide).length;
}
