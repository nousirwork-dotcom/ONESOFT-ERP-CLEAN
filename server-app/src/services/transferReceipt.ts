import { and, asc, eq, sql } from 'drizzle-orm';
import { db } from '../db.js';
import { pendingStockMovements, stockVoucherItems, stockVouchers, warehouses } from '../schema.js';
import { forbid, isAdmin, rightsOf, type PermissionUser, type Rights } from '../lib/permissions.js';
import { isHeld } from './approvals.js';
import { assertOpenDays, rowsOf } from './postingPipeline.js';
import { moveQuantity, removeStockVoucherEffects, STOCK_VOUCHER_SOURCE } from './stockVoucherPosting.js';
import type { DbClient } from './PostingEngine.js';

/**
 * Receiving a transfer by approval (0185). A transfer into a warehouse marked
 * «استلام التحويلات بموافقة» leaves the sending warehouse when saved and waits
 * «في الطريق»: it comes into the receiving warehouse only when one of that
 * warehouse's users, with the right, accepts it whole, and only then may it
 * post. Rejecting, with a reason, puts the quantity back in the sending
 * warehouse; the sender then edits the voucher (it waits again) or deletes it.
 */

type Voucher = typeof stockVouchers.$inferSelect;
type Person = PermissionUser & { name?: string | null };
export type ReceiptStatus = 'pending' | 'accepted' | 'rejected';

/** What a transfer saved into this warehouse starts as. */
export async function receiptStatusFor(tx: DbClient, orgId: number, type: string, toWarehouseId: number | null | undefined): Promise<ReceiptStatus | null> {
  if (type !== 'transfer' || !toWarehouseId) return null;
  const [row] = await tx.select({ receiveApproval: warehouses.receiveApproval }).from(warehouses)
    .where(and(eq(warehouses.id, toWarehouseId), eq(warehouses.orgId, orgId)));
  return row?.receiveApproval ? 'pending' : null;
}

/** Refused while the transfer has not been accepted. */
export async function assertReceived(client: DbClient, orgId: number, id: number) {
  const [row] = rowsOf(await client.execute(sql`SELECT receipt_status, receipt_reason FROM stock_vouchers WHERE id = ${id} AND org_id = ${orgId}`));
  if (row?.receipt_status === 'pending') throw new Error('سند التحويل في الطريق بانتظار موافقة المخزن المستلم، ويُرحَّل بعد قبوله');
  if (row?.receipt_status === 'rejected') throw new Error(`رفض المخزن المستلم سند التحويل: ${row.receipt_reason ?? ''}. عدّل السند واحفظه ليُرسَل مرة أخرى، أو احذفه`);
}

export async function awaitsReceipt(client: DbClient, orgId: number, id: number) {
  const [row] = rowsOf(await client.execute(sql`SELECT receipt_status FROM stock_vouchers WHERE id = ${id} AND org_id = ${orgId}`));
  return row?.receipt_status === 'pending' || row?.receipt_status === 'rejected';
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
  -- Until it posts, a transfer is worth what left the sending warehouse, at the cost it left at.
  CROSS JOIN LATERAL (SELECT s0.items, s0.quantity, CASE WHEN v.is_posted THEN s0.value ELSE COALESCE((SELECT -sum(m.quantity * m.unit_cost)::float8
    FROM pending_stock_movements m WHERE m.source_doc_type = 'stock_voucher' AND m.source_doc_id = v.id AND m.warehouse_id = v.warehouse_id), s0.value) END AS value) s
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
  // Not posted yet: each item at the cost it left the sending warehouse at.
  const left = row.isPosted ? new Map<number, number>() : new Map((await db.select().from(pendingStockMovements).where(and(
    eq(pendingStockMovements.orgId, user.orgId), eq(pendingStockMovements.sourceDocType, STOCK_VOUCHER_SOURCE), eq(pendingStockMovements.sourceDocId, id),
  ))).filter((move) => Number(move.quantity) < 0).map((move) => [move.productId, Number(move.unitCost ?? 0)]));
  return {
    ...row, mayDecide: deciding && !row.senderApproval,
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

/** The quantity that left the sending warehouse comes into the receiving one, at the cost it left at. */
export async function acceptTransfer(tx: DbClient, user: Person, id: number, seen: number[], note: string | null) {
  const voucher = await lockPending(tx, user, id, seen);
  const out = await tx.select().from(pendingStockMovements).where(and(
    eq(pendingStockMovements.orgId, voucher.orgId), eq(pendingStockMovements.sourceDocType, STOCK_VOUCHER_SOURCE),
    eq(pendingStockMovements.sourceDocId, voucher.id), eq(pendingStockMovements.status, 'unposted'),
  )).orderBy(asc(pendingStockMovements.productId), asc(pendingStockMovements.id));
  if (out.some((move) => move.warehouseId === voucher.toWarehouseId)) throw new Error('سند التحويل دخل المخزن المستلم بالفعل');
  for (const move of out) {
    const quantity = -Number(move.quantity);
    await moveQuantity(tx, voucher.orgId, move.productId, voucher.toWarehouseId!, quantity, Number(move.unitCost ?? 0));
    await tx.insert(pendingStockMovements).values({
      orgId: voucher.orgId, sourceDocType: STOCK_VOUCHER_SOURCE, sourceDocId: voucher.id, sourceDocNumber: voucher.voucherNumber,
      movementDate: voucher.voucherDate, productId: move.productId, warehouseId: voucher.toWarehouseId,
      quantity: quantity.toFixed(4), unitCost: move.unitCost, status: 'unposted',
    });
  }
  await tx.update(stockVouchers).set(decided(user, 'accepted', note)).where(eq(stockVouchers.id, voucher.id));
  return voucher;
}

/** The quantity goes back into the sending warehouse; the voucher stays, refused, for its sender to edit or delete. */
export async function rejectTransfer(tx: DbClient, user: Person, id: number, seen: number[], reason: string) {
  const voucher = await lockPending(tx, user, id, seen);
  await removeStockVoucherEffects(tx, voucher);
  await tx.update(stockVouchers).set(decided(user, 'rejected', reason)).where(eq(stockVouchers.id, voucher.id));
  return voucher;
}

/** For the badge: transfers waiting for this user. */
export async function waitingCount(user: PermissionUser) {
  return (await incomingTransfers(user, 'waiting')).filter((row) => row.mayDecide).length;
}
