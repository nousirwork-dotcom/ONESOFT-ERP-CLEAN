import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { sql } from 'drizzle-orm';
import type { NextFunction } from 'express';
import { db, poolOf, runInDatabase, forEachDatabase } from '../db.js';
import { databases, databaseState } from '../lib/databases.js';
import { ENV } from '../env.js';
import { REQUIRED_SCHEMA_VERSION } from '../schema-version.js';

/**
 * Sync transport (docs/BRANCH_SITES_AND_OWNERSHIP_DESIGN.md §11).
 *
 * A branch server starts every exchange: it sends what it recorded (push), then
 * asks for what the head office has for it (pull). So only the head office
 * needs an address the branches reach. Each site has a secret key; the head
 * office keeps its hash. A change is applied once (sync_inbox), each source
 * transaction whole or not at all, in the order it happened.
 */

type Row = Record<string, unknown>;
export type Change = {
  change_id: string; table_name: string; operation: 'INSERT' | 'UPDATE' | 'DELETE';
  row_data: Row; tx_id: string; global_id: string | null; id: string;
};

const rowsOf = (result: unknown): Row[] => {
  const value = result as { rows?: Row[] } | Row[];
  return Array.isArray(value) ? value : (value.rows ?? []);
};
const hash = (key: string) => crypto.createHash('sha256').update(key).digest('hex');

/** Bookkeeping on synced tables (a site's last contact) that is not itself a change to send. */
async function unrecorded(statement: ReturnType<typeof sql>) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('onesoft.sync_applying', 'on', true)`);
    await tx.execute(statement);
  });
}
export const CLOCK_WARNING_SECONDS = 300;
const BATCH = 1000;

/** The changes of a list, by their source transaction, in order. */
function byTransaction(changes: Change[]): Change[][] {
  const groups = new Map<string, Change[]>();
  for (const change of [...changes].sort((a, b) => Number(a.id) - Number(b.id))) {
    const key = String(change.tx_id);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(change);
  }
  return [...groups.values()].sort((a, b) => Number(a[0].id) - Number(b[0].id));
}

/**
 * Applies received changes: each source transaction in one transaction here,
 * skipping changes applied before. `relayFrom` (at the head office) records
 * master data again for the other branches, marked with the branch it came from.
 */
export async function applyChanges(changes: Change[], sourceNode: string, relayFrom: number | null): Promise<string[]> {
  const applied: string[] = [];
  for (const group of byTransaction(changes)) {
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('onesoft.sync_applying', 'on', true)`);
      if (relayFrom != null) await tx.execute(sql`SELECT set_config('onesoft.relay_from_site', ${String(relayFrom)}, true)`);
      for (const change of group) {
        const seen = rowsOf(await tx.execute(sql`SELECT 1 FROM sync_inbox WHERE change_id = ${change.change_id}::uuid`));
        if (!seen.length) {
          await tx.execute(sql`SELECT onesoft_sync_apply(${change.table_name}, ${change.operation}, ${JSON.stringify(change.row_data)}::jsonb)`);
          await tx.execute(sql`
            INSERT INTO sync_inbox (change_id, source_node_id, table_name, global_id)
            VALUES (${change.change_id}::uuid, ${sourceNode}::uuid, ${change.table_name}, ${change.global_id}::uuid)`);
        }
        applied.push(change.change_id);
      }
    });
  }
  return applied;
}

// ── Head office: the two endpoints a branch calls ──────────────────────────

/**
 * Each database has its own «مرسال»: its own head office role, branches and keys. A branch's call reaches the
 * database whose site it is, found by its site and key (a key is a random code, so it belongs to one site only);
 * a call no database knows goes to the chosen one, which refuses it as before.
 */
export async function siteDatabase(req: Request, res: Response, next: NextFunction) {
  const siteId = Number(req.header('x-onesoft-site'));
  const key = String(req.header('x-onesoft-key') ?? '');
  if (Number.isInteger(siteId) && siteId > 0 && key) {
    for (const { key: database } of databases()) {
      if (!databaseState(database).ready) continue;
      try {
        const { rows } = await poolOf(database).query(
          `SELECT 1 FROM sync_sites s, sync_node n WHERE n.id = 1 AND n.role = 'center' AND s.id = $1 AND s.key_hash = $2`, [siteId, hash(key)]);
        if (rows.length) return runInDatabase(database, () => next());
      } catch { /* this database cannot answer now: the others still can */ }
    }
  }
  next();
}

type Caller = { siteId: number; nodeId: string; status: string };

/** Who is calling: a site, by its key, from the one server registered on it. */
async function authenticate(req: Request, res: Response): Promise<Caller | null> {
  const siteId = Number(req.header('x-onesoft-site'));
  const key = String(req.header('x-onesoft-key') ?? '');
  const nodeId = String(req.header('x-onesoft-node') ?? '');
  const refuse = (status: number, message: string) => { res.status(status).json({ error: message }); return null; };
  const [self] = rowsOf(await db.execute(sql`SELECT role FROM sync_node WHERE id = 1`));
  if (self?.role !== 'center') return refuse(409, 'هذا الجهاز ليس المركز الرئيسي');
  if (req.header('x-onesoft-schema') !== REQUIRED_SCHEMA_VERSION) return refuse(409, `إصدار البرنامج في الفرع غير إصدار المركز الرئيسي (${REQUIRED_SCHEMA_VERSION})`);
  if (!Number.isInteger(siteId) || siteId < 1 || !key || !/^[0-9a-f-]{36}$/i.test(nodeId)) return refuse(401, 'بيانات الفرع ناقصة');
  const [site] = rowsOf(await db.execute(sql`SELECT key_hash, node_id, status FROM sync_sites WHERE id = ${siteId}`));
  if (!site?.key_hash || String(site.key_hash) !== hash(key)) return refuse(401, 'مفتاح الفرع غير صحيح');
  if (site.node_id && String(site.node_id) !== nodeId) return refuse(409, 'هذا الموقع مسجَّل عليه سيرفر آخر');
  if (!site.node_id) {
    // The first server to call with the key is the site's; the key serves no other.
    await unrecorded(sql`UPDATE sync_sites SET node_id = ${nodeId}::uuid, registered_at = now() WHERE id = ${siteId} AND node_id IS NULL`);
  }
  return { siteId, nodeId, status: String(site.status) };
}

async function seen(caller: Caller, clock: unknown) {
  const skew = typeof clock === 'string' ? Math.round((Date.parse(clock) - Date.now()) / 1000) : null;
  await unrecorded(sql`UPDATE sync_sites SET last_seen_at = now(), clock_skew_seconds = ${Number.isFinite(skew) ? skew : null} WHERE id = ${caller.siteId}`);
}

/** «سجل عمليات المزامنة»: one line; entries older than 90 days go. Never fails the exchange. */
export async function syncLog(event: string, fields: { site?: number | null; sent?: number; received?: number; ok?: boolean; detail?: string | null } = {}) {
  try {
    await db.execute(sql`INSERT INTO sync_log (site_id, event, sent, received, ok, detail)
      VALUES (${fields.site ?? null}, ${event}, ${fields.sent ?? 0}, ${fields.received ?? 0}, ${fields.ok ?? true}, ${fields.detail ?? null})`);
    await db.execute(sql`DELETE FROM sync_log WHERE at < now() - interval '90 days'`);
  } catch (error) {
    console.error('[sync] log:', error instanceof Error ? error.message : error);
  }
}

/** POST /api/sync/push: a branch's recorded changes. */
export async function pushHandler(req: Request, res: Response) {
  try {
    const caller = await authenticate(req, res); if (!caller) return;
    await seen(caller, req.body?.clock);
    if (caller.status === 'stopped') { res.status(423).json({ error: 'أوقف المركز الرئيسي هذا الفرع', stopped: true, serverNow: new Date().toISOString() }); return; }
    const changes = Array.isArray(req.body?.changes) ? (req.body.changes as Change[]) : [];
    const acked = await applyChanges(changes, caller.nodeId, caller.siteId);
    if (changes.length) await syncLog('receive', { site: caller.siteId, received: changes.length });
    res.json({ acked, serverNow: new Date().toISOString() });
  } catch (error) {
    console.error('[sync] push failed:', error instanceof Error ? error.message : error);
    await syncLog('receive', { ok: false, detail: error instanceof Error ? error.message : String(error) });
    res.status(500).json({ error: error instanceof Error ? error.message : 'فشل التطبيق' });
  }
}

/**
 * POST /api/sync/pull: what the head office has for a branch after its cursor —
 * master data, and the transactions about this site's documents; never another
 * branch's documents, nor what came from this branch. Recent changes are sent
 * again (a transaction may commit after a later one); the branch skips those.
 */
export async function pullHandler(req: Request, res: Response) {
  try {
    const caller = await authenticate(req, res); if (!caller) return;
    await seen(caller, req.body?.clock);
    const cursor = Math.max(0, Number(req.body?.cursor ?? 0) || 0);
    // What this branch receives: master data, its own documents' transactions; never what came from it.
    const forCaller = sql`COALESCE(origin_site, -1) <> ${caller.siteId}
        AND (is_master OR site_id = ${caller.siteId} OR (site_id IS NULL AND tx_id IN (SELECT tx_id FROM sync_outbox WHERE site_id = ${caller.siteId} AND id > ${cursor} - 2000)))`;
    const columns = sql`id, change_id, table_name, operation, row_data, tx_id, global_id`;
    // New changes first: re-reading the recent ones (a transaction may commit after a later one) never takes their place.
    const fresh = rowsOf(await db.execute(sql`SELECT ${columns} FROM sync_outbox WHERE id > ${cursor} AND ${forCaller} ORDER BY id LIMIT ${BATCH + 1}`));
    const more = fresh.length > BATCH;
    let changes = fresh.slice(0, BATCH);
    // Whole transactions only: a cut last one goes next time, and one larger than a batch goes whole, never in part.
    if (more) {
      const lastTx = String(changes[changes.length - 1].tx_id);
      const kept = changes.filter((change) => String(change.tx_id) !== lastTx);
      changes = kept.length ? kept : rowsOf(await db.execute(sql`SELECT ${columns} FROM sync_outbox WHERE id > ${cursor} AND tx_id = ${lastTx} AND ${forCaller} ORDER BY id`));
    }
    // Then, in what room is left, the recent ones again, whole transactions too.
    const room = BATCH - changes.length;
    if (room > 0) {
      const again = rowsOf(await db.execute(sql`SELECT ${columns} FROM sync_outbox WHERE id > ${cursor} - 2000 AND id <= ${cursor} AND created_at > now() - interval '10 minutes' AND ${forCaller} ORDER BY id LIMIT ${room + 1}`));
      let reread = again.slice(0, room);
      if (again.length > room && reread.length) { const cut = String(reread[reread.length - 1].tx_id); reread = reread.filter((change) => String(change.tx_id) !== cut); }
      changes = [...reread, ...changes];
    }
    const [top] = rowsOf(await db.execute(sql`SELECT COALESCE(max(id), 0) AS id FROM sync_outbox`));
    const next = more ? Math.max(cursor, ...changes.map((change) => Number(change.id))) : Math.max(cursor, Number(top.id));
    res.json({
      changes: changes.map((change) => ({ ...change, id: String(change.id), tx_id: String(change.tx_id) })),
      cursor: next, more, serverNow: new Date().toISOString(), status: caller.status,
    });
  } catch (error) {
    console.error('[sync] pull failed:', error instanceof Error ? error.message : error);
    res.status(500).json({ error: error instanceof Error ? error.message : 'فشل السحب' });
  }
}

// ── Branch server: the exchange every 30 seconds ───────────────────────────

type Node = { role: string; node_id: string; site_id: number; center_url: string | null; site_key: string | null; pull_cursor: string; last_error: string | null };

async function call(node: Node, path: string, body: unknown) {
  const url = new URL(path, node.center_url!.endsWith('/') ? node.center_url! : `${node.center_url}/`);
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json', 'x-onesoft-site': String(node.site_id), 'x-onesoft-key': String(node.site_key),
      'x-onesoft-node': String(node.node_id), 'x-onesoft-schema': REQUIRED_SCHEMA_VERSION,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  const data = await response.json().catch(() => ({})) as Row;
  return { status: response.status, data };
}

/** One exchange with the head office: send, then receive. Returns what moved. */
export async function syncOnce(): Promise<{ sent: number; received: number; stopped: boolean; error: string | null }> {
  const [node] = rowsOf(await db.execute(sql`SELECT role, node_id, site_id, center_url, site_key, pull_cursor, last_error FROM sync_node WHERE id = 1`)) as unknown as Node[];
  if (node?.role !== 'branch' || !node.center_url || !node.site_key) return { sent: 0, received: 0, stopped: false, error: 'هذا الجهاز ليس سيرفر فرع مفعَّلًا' };
  let sent = 0; let received = 0; let stopped = false;
  const noteClock = async (serverNow: unknown) => {
    if (typeof serverNow !== 'string') return;
    await db.execute(sql`UPDATE sync_node SET clock_skew_seconds = ${Math.round((Date.now() - Date.parse(serverNow)) / 1000)} WHERE id = 1`);
  };
  try {
    // Send, whole transactions, oldest first.
    for (let round = 0; round < 20; round++) {
      const pending = rowsOf(await db.execute(sql`
        SELECT id, change_id, table_name, operation, row_data, tx_id, global_id FROM sync_outbox
        WHERE sent_at IS NULL ORDER BY id LIMIT ${BATCH + 1}`));
      if (!pending.length) break;
      let batch = pending.slice(0, BATCH);
      // Whole transactions only: a cut last one goes next round, and one larger than a batch goes whole, never in part.
      if (pending.length > BATCH) {
        const lastTx = String(batch[batch.length - 1].tx_id);
        const kept = batch.filter((change) => String(change.tx_id) !== lastTx);
        batch = kept.length ? kept : rowsOf(await db.execute(sql`
          SELECT id, change_id, table_name, operation, row_data, tx_id, global_id FROM sync_outbox
          WHERE sent_at IS NULL AND tx_id = ${lastTx} ORDER BY id`));
      }
      const { status, data } = await call(node, 'api/sync/push', {
        clock: new Date().toISOString(),
        changes: batch.map((change) => ({ ...change, id: String(change.id), tx_id: String(change.tx_id) })),
      });
      await noteClock(data.serverNow);
      if (status === 423) { stopped = true; break; }
      if (status !== 200) throw new Error(String(data.error ?? `الإرسال رُفض (${status})`));
      const acked = (data.acked as string[]) ?? [];
      if (acked.length) await db.execute(sql`UPDATE sync_outbox SET sent_at = now(), last_error = NULL WHERE change_id IN (${sql.join(acked.map((id) => sql`${id}::uuid`), sql`, `)})`);
      sent += acked.length;
      await db.execute(sql`UPDATE sync_node SET last_push_at = now() WHERE id = 1`);
      if (pending.length <= BATCH) break;
    }
    // Receive, until nothing is left.
    let cursor = Number(node.pull_cursor);
    for (let round = 0; round < 50; round++) {
      const { status, data } = await call(node, 'api/sync/pull', { cursor, clock: new Date().toISOString() });
      if (status !== 200) throw new Error(String(data.error ?? `الاستلام رُفض (${status})`));
      await noteClock(data.serverNow);
      const changes = (data.changes as Change[]) ?? [];
      if (changes.length) {
        const before = rowsOf(await db.execute(sql`SELECT count(*) AS n FROM sync_inbox`))[0];
        await applyChanges(changes, '00000000-0000-0000-0000-000000000000', null);
        const after = rowsOf(await db.execute(sql`SELECT count(*) AS n FROM sync_inbox`))[0];
        received += Number(after.n) - Number(before.n);
      }
      cursor = Number(data.cursor ?? cursor);
      await db.execute(sql`UPDATE sync_node SET pull_cursor = ${cursor}, last_pull_at = now(), last_error = NULL WHERE id = 1`);
      if (data.status === 'stopped') stopped = true;
      if (!data.more) break;
    }
    if (sent || received) await syncLog('exchange', { site: Number(node.site_id), sent, received });
    return { sent, received, stopped, error: null };
  } catch (error) {
    const message = error instanceof Error ? (error.name === 'TimeoutError' ? 'لا رد من المركز الرئيسي' : error.message) : String(error);
    // The same error every 30 seconds is one entry, not thousands.
    if (message !== node.last_error) await syncLog('exchange', { site: Number(node.site_id), sent, received, ok: false, detail: message });
    await db.execute(sql`UPDATE sync_node SET last_error = ${message} WHERE id = 1`);
    return { sent, received, stopped, error: message };
  }
}

/** On a branch server: an exchange every 30 seconds (ONESOFT_SYNC_INTERVAL_MS to change it). */
export function startSyncClient() {
  let running = false;
  const every = Math.max(1000, Number(process.env.ONESOFT_SYNC_INTERVAL_MS) || 30_000);
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const [node] = rowsOf(await db.execute(sql`SELECT role, site_key FROM sync_node WHERE id = 1`));
      if (node?.role === 'branch' && node.site_key) {
        const result = await syncOnce();
        if (result.error) console.error('[sync] exchange failed:', result.error);
        else if (result.sent || result.received) console.log(`[sync] sent ${result.sent}, received ${result.received}`);
      }
    } catch (error) {
      console.error('[sync] tick failed:', error instanceof Error ? error.message : error);
    } finally {
      running = false;
    }
  };
  // A branch exchange for each database that is a branch, one after another.
  setInterval(() => void forEachDatabase('sync', tick), every).unref();
  void forEachDatabase('sync', tick);
}

// ── The branch key: issued at the head office, used once on the branch server ──

type Token = { v: 1; site: number; code: string; name: string; key: string; center: string; cursor: number };

/** At the head office: a new key for a site (any older one stops working), as a token for its branch server. */
export async function issueBranchToken(siteId: number, centerUrl: string): Promise<string> {
  const [site] = rowsOf(await db.execute(sql`SELECT id, code, name FROM sync_sites WHERE id = ${siteId}`));
  if (!site || siteId < 1) throw new Error('اختر موقع فرع');
  const key = crypto.randomBytes(24).toString('base64url');
  return db.transaction(async (tx) => {
    // From now on the head office records changes for its branches.
    await tx.execute(sql`UPDATE sync_node SET role = 'center', site_id = 0 WHERE id = 1 AND role = 'standalone'`);
    const [self] = rowsOf(await tx.execute(sql`SELECT role FROM sync_node WHERE id = 1`));
    if (self?.role !== 'center') throw new Error('مفتاح الفرع يُنشأ من المركز الرئيسي فقط');
    await tx.execute(sql`UPDATE sync_sites SET key_hash = ${hash(key)}, node_id = NULL, registered_at = NULL WHERE id = ${siteId}`);
    const [top] = rowsOf(await tx.execute(sql`SELECT COALESCE(max(id), 0) AS id FROM sync_outbox`));
    const token: Token = { v: 1, site: siteId, code: String(site.code), name: String(site.name), key, center: centerUrl, cursor: Number(top.id) };
    return `ONESOFT-BRANCH:${Buffer.from(JSON.stringify(token)).toString('base64url')}`;
  }).then(async (text) => { await syncLog('key', { site: siteId, detail: `مفتاح جديد للموقع ${String(site.code)}` }); return text; });
}

export function readBranchToken(text: string): Token {
  const body = text.trim().replace(/^ONESOFT-BRANCH:/, '');
  let token: Token;
  try { token = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Token; } catch { throw new Error('مفتاح الفرع غير صحيح'); }
  if (token?.v !== 1 || !Number.isInteger(token.site) || token.site < 1 || token.site > 20 || !token.key || !/^https?:\/\//.test(String(token.center))) {
    throw new Error('مفتاح الفرع غير صحيح');
  }
  return token;
}

/**
 * On the branch server (a restored copy of the head office's database): becomes
 * the branch server of the token's site. Its ids move to the site's range, and
 * what the copy had recorded as the head office is dropped.
 */
export async function activateBranch(text: string) {
  const token = readBranchToken(text);
  return db.transaction(async (tx) => {
    const [self] = rowsOf(await tx.execute(sql`SELECT role, site_id FROM sync_node WHERE id = 1`));
    if (self?.role === 'branch') throw new Error('هذا الجهاز مفعَّل كسيرفر فرع من قبل');
    const [site] = rowsOf(await tx.execute(sql`SELECT id FROM sync_sites WHERE id = ${token.site}`));
    if (!site) throw new Error('الموقع غير موجود في هذه القاعدة: استعد نسخة أحدث من قاعدة المركز الرئيسي');
    await tx.execute(sql`DELETE FROM sync_outbox`);
    await tx.execute(sql`DELETE FROM sync_inbox`);
    const [moved] = rowsOf(await tx.execute(sql`SELECT onesoft_set_site_ranges(${token.site}::smallint) AS n`));
    await tx.execute(sql`
      UPDATE sync_node SET role = 'branch', site_id = ${token.site}, center_url = ${token.center}, site_key = ${token.key},
        pull_cursor = ${token.cursor}, registered_at = now(), last_error = NULL WHERE id = 1`);
    await tx.execute(sql`SELECT set_config('onesoft.sync_applying', 'on', true)`);
    await tx.execute(sql`UPDATE sync_sites SET node_id = (SELECT node_id FROM sync_node WHERE id = 1), registered_at = now() WHERE id = ${token.site}`);
    return { site: token.site, name: token.name, ranges: Number(moved.n) };
  }).then(async (result) => { await syncLog('activate', { site: result.site, detail: `تفعيل سيرفر الفرع ${result.name}` }); return result; });
}

// ── «إنشاء قاعدة الفرع»: the key and the backup in one file, in the right order ──

/**
 * At the head office: a new key for the site, then a backup that carries it
 * (sync_node.branch_package is set only while the backup is taken). The branch
 * server, started from that file, activates itself (activatePackagedBranch).
 */
export async function createBranchDatabase(siteId: number, centerUrl: string, userId: number | null) {
  const token = await issueBranchToken(siteId, centerUrl);
  const { code } = readBranchToken(token);
  const { runBackup } = await import('./backups.js');
  await db.execute(sql`UPDATE sync_node SET branch_package = ${token} WHERE id = 1`);
  try {
    const result = await runBackup('branch', userId, code);
    if (!result.name) throw new Error(`تعذّر إنشاء قاعدة الفرع: ${result.error}`);
    await syncLog('branch_db', { site: siteId, detail: result.name });
    return { name: result.name, size: result.size ?? 0, site: siteId, code };
  } finally {
    await db.execute(sql`UPDATE sync_node SET branch_package = NULL WHERE id = 1`);
  }
}

/**
 * At start: a database recovered from a branch file becomes that branch's
 * server. A key left in any other database (a backup cut short) is dropped.
 */
export async function activatePackagedBranch() {
  const [node] = rowsOf(await db.execute(sql`SELECT role, branch_package FROM sync_node WHERE id = 1`));
  if (!node?.branch_package) return null;
  const { activeRecovery } = await import('./backups.js');
  const recovered = activeRecovery();
  const fromBranchFile = recovered?.from.startsWith('branch_') && recovered.name === ENV.dbName;
  try {
    if (fromBranchFile && node.role !== 'branch') {
      const result = await activateBranch(String(node.branch_package));
      console.log(`[sync] activated as the branch server of site ${result.site} (${result.name}) from ${recovered!.from}`);
      return result;
    }
    return null;
  } finally {
    await db.execute(sql`UPDATE sync_node SET branch_package = NULL WHERE id = 1`);
  }
}
