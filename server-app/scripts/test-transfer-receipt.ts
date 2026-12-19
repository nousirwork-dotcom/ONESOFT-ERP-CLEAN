/**
 * Receiving transfers by approval (migration 0185_transfer_receipt_approval).
 *
 * Real saves, decisions and postings through the tRPC caller, on a fresh database:
 *   1. into a warehouse without «استلام التحويلات بموافقة» a transfer moves at once, as before,
 *   2. into one with it, saving only takes the quantity out of the sending warehouse; posting is refused,
 *   3. only a user of the receiving warehouse with the right decides — not another warehouse's, not one
 *      without the right, not the sender; a voucher changed since it was opened is refused,
 *   4. accepting brings the whole quantity in once (again, or twice at the same moment, moves nothing more), then it posts,
 *   5. rejecting needs a reason, puts the quantity back, and refuses posting and a later accept;
 *      the sender's edit sends it again,
 *   6. deleting a waiting transfer puts the quantity back,
 *   7. a transfer also held for the sender's own approval cannot be received before that approval.
 *
 * Usage: DATABASE_URL=<admin url> pnpm test:transfer-receipt
 */
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { fileURLToPath } from 'node:url';

const { Client } = pg;
const root = path.dirname(fileURLToPath(import.meta.url)).replace(`${path.sep}scripts`, '');
const drizzleDir = path.join(root, 'drizzle');
const baseSchema = fs.readFileSync(path.join(drizzleDir, 'base_schema.sql'), 'utf8');
const journal = JSON.parse(fs.readFileSync(path.join(drizzleDir, 'meta/_journal.json'), 'utf8')) as { entries: Array<{ tag: string }> };
const migrations = journal.entries.map(({ tag }) => fs.readFileSync(path.join(drizzleDir, `${tag}.sql`), 'utf8'));
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl) throw new Error('DATABASE_URL is required');
const testDb = `onesoft_transfer_receipt_${process.pid}`;
const testUrl = new URL(adminUrl);
testUrl.pathname = `/${testDb}`;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`TRANSFER RECEIPT FAIL: ${message}`);
}
const pass = (message: string) => console.log(`[transfer-receipt] ${message}: PASS`);
const refusal = async (run: () => Promise<unknown>) => {
  try { await run(); } catch (error) { return String((error as Error)?.message ?? error); }
  return '';
};

async function main() {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDb}"`);
  await admin.query(`CREATE DATABASE "${testDb}"`);
  await admin.end();

  const client = new Client({ connectionString: testUrl.toString() });
  let activePool: { end: () => Promise<void> } | null = null;
  await client.connect();
  const q = (text: string, values: unknown[] = []) => client.query(text, values);
  try {
    await q(baseSchema);
    for (const migration of migrations) await q(migration);

    const orgId = Number((await q(`INSERT INTO organizations (code, name, status) VALUES ('TR-TEST', 'Transfer Test', 'trial') RETURNING id`)).rows[0].id);
    const warehouse = async (code: string, name: string, receiveApproval: boolean) =>
      Number((await q(`INSERT INTO warehouses (org_id, code, name, receive_approval) VALUES ($1, $2, $3, $4) RETURNING id`, [orgId, code, name, receiveApproval])).rows[0].id);
    const [A, B, C] = [await warehouse('001', 'فرع أ', false), await warehouse('002', 'فرع ب', true), await warehouse('003', 'فرع ج', false)];
    const productId = Number((await q(`INSERT INTO products (org_id, code, name, unit, item_type, sale_price, purchase_price) VALUES ($1, 'SKU-TR', 'Transfer Item', 'pcs', 'stock', '20', '10') RETURNING id`, [orgId])).rows[0].id);

    const all = ['view', 'add', 'edit', 'delete', 'print', 'post', 'unpost'];
    const user = async (username: string, rights: Record<string, unknown> | null) => {
      const id = Number((await q(`INSERT INTO users (org_id, username, password_hash, name, role) VALUES ($1, $2, 'test', $2, $3) RETURNING id`,
        [orgId, username, rights ? 'viewer' : 'admin'])).rows[0].id);
      if (rights) {
        // A group of their own, so the role's rights do not mix in.
        const group = Number((await q(`INSERT INTO user_groups (org_id, code, name) VALUES ($1, $2, $2) RETURNING id`, [orgId, `G-${username}`])).rows[0].id);
        await q(`INSERT INTO user_group_members (group_id, org_id, member_type, member_user_id) VALUES ($1, $2, 'user', $3)`, [group, orgId, id]);
        await q(`INSERT INTO permission_sets (org_id, group_id, rights) VALUES ($1, $2, $3)`, [orgId, group, JSON.stringify(rights)]);
      }
      return { id, orgId, role: rights ? 'viewer' : 'admin', username, name: username, extraPermissions: null };
    };
    const stock = { stock_transfer: all, stock_receipt: all, stock_issue: all };
    const manager = await user('manager', null);
    const sender = await user('sender', { screens: stock, actions: [], branches: [A] });
    const receiver = await user('receiver', { screens: { stock_transfer: ['view'] }, actions: ['approve_transfer'], branches: [B] });
    const outsider = await user('outsider', { screens: { stock_transfer: ['view'] }, actions: ['approve_transfer'], branches: [C] });
    const noRight = await user('no_right', { screens: { stock_transfer: all }, actions: [], branches: [B] });
    const held = await user('held_sender', { screens: stock, actions: [], branches: [A], approval: ['stock_transfer'], approvalFrom: 0 });

    process.env.DATABASE_URL = testUrl.toString();
    const [{ appRouter }, { createCallerFactory }, dbModule] = await Promise.all([
      import('../src/routers/index.js'), import('../src/trpc.js'), import('../src/db.js'),
    ]);
    activePool = dbModule.pool;
    const callerOf = (person: typeof manager) => createCallerFactory(appRouter)({ req: {} as any, res: {} as any, user: person as any });
    const [asManager, asSender, asReceiver, asOutsider, asNoRight, asHeld] = [manager, sender, receiver, outsider, noRight, held].map(callerOf);

    const quantity = async (warehouseId: number) =>
      Number((await q(`SELECT COALESCE(sum(quantity), 0) AS q FROM inventory WHERE org_id = $1 AND product_id = $2 AND warehouse_id = $3`, [orgId, productId, warehouseId])).rows[0].q);
    const moves = async (voucherId: number) => (await q(`SELECT warehouse_id, quantity::float8 AS quantity FROM pending_stock_movements
      WHERE source_doc_type = 'stock_voucher' AND source_doc_id = $1 ORDER BY id`, [voucherId])).rows as Array<{ warehouse_id: number; quantity: number }>;
    const voucher = async (id: number) => (await q(`SELECT receipt_status, receipt_reason, receipt_decided_name, is_posted FROM stock_vouchers WHERE id = $1`, [id])).rows[0];
    const lineIds = async (id: number) => (await q(`SELECT id FROM stock_voucher_items WHERE voucher_id = $1`, [id])).rows.map((row) => Number(row.id));
    const transfer = async (caller: typeof asSender, to: number, count: number, replacedId?: number) => Number((await caller.stockVouchers.create({
      type: 'transfer', warehouseId: A, toWarehouseId: to, replacedId,
      items: [{ productId, quantity: String(count), unitCost: '0', totalCost: '0', unit: 'pcs' }],
    } as any)).id);
    const post = async (id: number) => { if (!(await voucher(id)).is_posted) await asManager.stockVouchers.post({ id }); };

    // Opening stock: 100 in A, posted.
    const opening = Number((await asManager.stockVouchers.create({
      type: 'receipt', warehouseId: A, items: [{ productId, quantity: '100', unitCost: '10', totalCost: '1000', unit: 'pcs' }],
    } as any)).id);
    await post(opening);
    assert(await quantity(A) === 100, 'opening stock should be 100');

    // 1. no receiving approval: moves at once.
    const toC = await transfer(asSender, C, 10);
    assert((await voucher(toC)).receipt_status === null, 'a transfer into C needs no receiving approval');
    assert(await quantity(A) === 90 && await quantity(C) === 10, 'a transfer into C moves at once');
    await post(toC);
    pass('into a warehouse without receiving approval the transfer moves at once and posts');

    // 2. waiting: out of A only; posting refused.
    const t1 = await transfer(asSender, B, 20);
    assert((await voucher(t1)).receipt_status === 'pending', 'a transfer into B waits');
    assert(await quantity(A) === 70 && await quantity(B) === 0, `waiting: A 70, B 0; got A ${await quantity(A)}, B ${await quantity(B)}`);
    assert((await moves(t1)).length === 1 && (await moves(t1))[0].warehouse_id === A, 'waiting: only the movement out of A');
    let refused = await refusal(() => asManager.stockVouchers.post({ id: t1 }));
    assert(refused.includes('في الطريق'), `posting a waiting transfer should be refused, got: ${refused || 'posted'}`);
    pass('into B the transfer leaves A only, waits «في الطريق», and cannot post');

    // 3. who decides.
    const waitingIds = async (caller: typeof asSender) => (await caller.stockVouchers.incoming({ view: 'waiting' })).map((row) => row.id);
    assert((await waitingIds(asReceiver)).includes(t1), 'the receiver sees it waiting');
    assert(!(await waitingIds(asOutsider)).includes(t1), "another warehouse's approver does not see it");
    assert(!(await waitingIds(asNoRight)).includes(t1), 'a user of B without the right does not see it');
    assert(!(await waitingIds(asSender)).includes(t1), 'the sender does not see it waiting for them');
    assert((await asSender.stockVouchers.incoming({ view: 'sent' })).some((row) => row.id === t1 && row.status === 'pending'), 'the sender sees it among what they sent');
    const seen = await lineIds(t1);
    for (const [who, caller] of [['outsider', asOutsider], ['no right', asNoRight], ['sender', asSender]] as const) {
      refused = await refusal(() => caller.stockVouchers.acceptIncoming({ id: t1, seen }));
      assert(refused.includes('صلاحية') || refused.includes('بنفسك'), `${who} accepting should be refused, got: ${refused || 'accepted'}`);
      refused = await refusal(() => caller.stockVouchers.rejectIncoming({ id: t1, seen, reason: 'x' }));
      assert(refused.includes('صلاحية') || refused.includes('بنفسك'), `${who} rejecting should be refused, got: ${refused || 'rejected'}`);
    }
    refused = await refusal(() => asReceiver.stockVouchers.incomingDetails({ id: toC }));
    assert(refused, 'a transfer that needs no receiving is not shown on the screen');
    refused = await refusal(() => asReceiver.stockVouchers.acceptIncoming({ id: t1, seen: [seen[0] + 999] }));
    assert(refused.includes('عدّل المرسِل'), `a voucher changed since it was opened should be refused, got: ${refused || 'accepted'}`);
    assert((await voucher(t1)).receipt_status === 'pending' && await quantity(B) === 0, 'refused decisions change nothing');
    pass('only the receiving warehouse\'s user with the right decides; a changed voucher is refused');

    // 4. accept: in once, then posts.
    const details = await asReceiver.stockVouchers.incomingDetails({ id: t1 });
    assert(details.mayDecide && details.items.length === 1 && details.items[0].quantity === 20, 'the receiver sees the lines and may decide');
    await asReceiver.stockVouchers.acceptIncoming({ id: t1, seen: details.items.map((item) => item.id) });
    assert((await voucher(t1)).receipt_status === 'accepted' && (await voucher(t1)).receipt_decided_name === 'receiver', 'accepted, by the receiver');
    assert(await quantity(A) === 70 && await quantity(B) === 20, `accepted: A 70, B 20; got A ${await quantity(A)}, B ${await quantity(B)}`);
    refused = await refusal(() => asReceiver.stockVouchers.acceptIncoming({ id: t1, seen }));
    assert(refused.includes('بالفعل'), `accepting again should be refused, got: ${refused || 'accepted'}`);
    refused = await refusal(() => asReceiver.stockVouchers.rejectIncoming({ id: t1, seen, reason: 'late' }));
    assert(refused.includes('بالفعل'), `rejecting an accepted one should be refused, got: ${refused || 'rejected'}`);
    assert(await quantity(B) === 20 && (await moves(t1)).length === 2, 'nothing moves twice');
    await post(t1);
    assert((await voucher(t1)).is_posted, 'the accepted transfer posts');
    const posted = Number((await q(`SELECT (quantity - unposted_quantity) AS p FROM inventory WHERE org_id = $1 AND product_id = $2 AND warehouse_id = $3`, [orgId, productId, B])).rows[0].p);
    assert(posted === 20, `B's posted quantity should be 20, got ${posted}`);
    pass('accepting brings 20 into B once, a second decision is refused, and it posts');

    // Two accepts at the same moment: one wins, the quantity comes in once.
    const t3 = await transfer(asSender, B, 5);
    const seen3 = await lineIds(t3);
    const results = await Promise.allSettled([
      asReceiver.stockVouchers.acceptIncoming({ id: t3, seen: seen3 }), asManager.stockVouchers.acceptIncoming({ id: t3, seen: seen3 }),
    ]);
    assert(results.filter((result) => result.status === 'fulfilled').length === 1, `exactly one of two concurrent accepts should win, got ${results.map((r) => r.status)}`);
    assert(await quantity(B) === 25 && await quantity(A) === 65, `concurrent accepts: A 65, B 25; got A ${await quantity(A)}, B ${await quantity(B)}`);
    pass('two accepts at the same moment bring the quantity in once');

    // 5. reject: reason, back to A, no posting, the sender's edit sends it again.
    const t2 = await transfer(asSender, B, 15);
    const seen2 = await lineIds(t2);
    assert(await quantity(A) === 50, 'waiting t2 took 15 out of A');
    refused = await refusal(() => asReceiver.stockVouchers.rejectIncoming({ id: t2, seen: seen2, reason: '   ' }));
    assert(refused.includes('سبب'), `rejecting without a reason should be refused, got: ${refused || 'rejected'}`);
    await asReceiver.stockVouchers.rejectIncoming({ id: t2, seen: seen2, reason: 'الكمية غير مطابقة' });
    const rejected = await voucher(t2);
    assert(rejected.receipt_status === 'rejected' && rejected.receipt_reason === 'الكمية غير مطابقة', 'rejected, with its reason');
    assert(await quantity(A) === 65 && await quantity(B) === 25 && (await moves(t2)).length === 0, 'rejected: the 15 are back in A, nothing in B');
    refused = await refusal(() => asManager.stockVouchers.post({ id: t2 }));
    assert(refused.includes('رفض'), `posting a rejected transfer should be refused, got: ${refused || 'posted'}`);
    refused = await refusal(() => asReceiver.stockVouchers.acceptIncoming({ id: t2, seen: seen2 }));
    assert(refused.includes('بالفعل'), `accepting a rejected transfer should be refused, got: ${refused || 'accepted'}`);
    assert((await asSender.stockVouchers.incoming({ view: 'sent' })).some((row) => row.id === t2 && row.status === 'rejected' && row.decisionReason === 'الكمية غير مطابقة'),
      'the sender sees the rejection and its reason');
    await transfer(asSender, B, 12, t2);
    assert((await voucher(t2)).receipt_status === 'pending' && (await voucher(t2)).receipt_reason === null, 'the edited transfer waits again');
    assert(await quantity(A) === 53 && await quantity(B) === 25, 'the edited transfer takes its 12 out of A again');
    await asReceiver.stockVouchers.acceptIncoming({ id: t2, seen: await lineIds(t2) });
    assert(await quantity(B) === 37, 'accepted after the edit: 12 into B');
    pass('rejecting needs a reason, puts the quantity back, refuses posting; the edit sends it again');

    // 6. deleting a waiting transfer.
    const t4 = await transfer(asSender, B, 3);
    assert(await quantity(A) === 50, 'waiting t4 took 3 out of A');
    await asSender.stockVouchers.delete({ id: t4 });
    assert(await quantity(A) === 53 && await quantity(B) === 37, 'deleting a waiting transfer puts the 3 back');
    pass('deleting a waiting transfer puts the quantity back');

    // 7. also held for the sender's own approval.
    const t5 = await transfer(asHeld, B, 4);
    assert(await quantity(A) === 53 && (await moves(t5)).length === 0, 'held for the sender\'s approval: nothing moves yet');
    const fromScreen = (await asReceiver.stockVouchers.incoming({ view: 'waiting' })).find((row) => row.id === t5);
    assert(fromScreen && !fromScreen.mayDecide && fromScreen.senderApproval, 'shown waiting for the sender\'s approval, not to decide yet');
    refused = await refusal(() => asReceiver.stockVouchers.acceptIncoming({ id: t5, seen: [] as number[] }));
    assert(refused, 'accepting with no lines seen should be refused');
    refused = await refusal(async () => asReceiver.stockVouchers.acceptIncoming({ id: t5, seen: await lineIds(t5) }));
    assert(refused.includes('اعتماد جهة الإرسال'), `receiving before the sender's approval should be refused, got: ${refused || 'accepted'}`);
    const approval = (await asManager.approvals.list({ view: 'waiting' })).find((row) => row.documentId === t5);
    assert(approval, 'the sender\'s approval waits on the approvals screen');
    await asManager.approvals.approve({ id: approval.id, revision: approval.revision });
    assert(await quantity(A) === 49 && await quantity(B) === 37 && (await voucher(t5)).receipt_status === 'pending',
      'approved by the sender\'s side: out of A only, still waiting for B');
    await asReceiver.stockVouchers.acceptIncoming({ id: t5, seen: await lineIds(t5) });
    assert(await quantity(B) === 41, 'then received: 4 into B');
    pass('a transfer held for the sender\'s approval is received only after it');

    console.log('[transfer-receipt] TRANSFER RECEIPT BY APPROVAL = PASS');
  } finally {
    await client.end();
    if (activePool) await activePool.end();
    const cleanup = new Client({ connectionString: adminUrl });
    await cleanup.connect();
    await cleanup.query(`DROP DATABASE IF EXISTS "${testDb}"`);
    await cleanup.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
