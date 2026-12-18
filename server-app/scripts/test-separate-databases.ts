/**
 * One program, several databases (one per business, like Aswaq's list): each request works on the database its
 * sign-in chose, a session is no key to another database (where user 1 is someone else), and the same org id in
 * two databases never shares data or memory.
 *
 * Usage: DATABASE_URL=<admin url> tsx scripts/test-separate-databases.ts
 */
import fs from 'node:fs';
import os from 'node:os';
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
const names = [`onesoft_sepdb_a_${process.pid}`, `onesoft_sepdb_b_${process.pid}`];
const urlOf = (name: string) => { const u = new URL(adminUrl); u.pathname = `/${name}`; return u.toString(); };
function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(`SEPARATE DATABASES FAIL: ${message}`); }
const pass = (message: string) => console.log(`[separate-databases] ${message}: PASS`);

async function main() {
  const admin = new Client({ connectionString: adminUrl }); await admin.connect();
  for (const name of names) { await admin.query(`DROP DATABASE IF EXISTS "${name}"`); await admin.query(`CREATE DATABASE "${name}"`); }
  await admin.end();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'onesoft-sepdb-'));
  let close: (() => Promise<void>) | null = null;
  try {
    for (const [index, name] of names.entries()) {
      const c = new Client({ connectionString: urlOf(name) }); await c.connect();
      await c.query(baseSchema); for (const m of migrations) await c.query(m);
      await c.query(`INSERT INTO organizations (code, name, status) VALUES ('ORG', $1, 'active')`, [index ? 'Contracting' : 'Grocery']);
      await c.query(`INSERT INTO users (org_id, username, password_hash, name, role, session_version) VALUES (1, 'admin', 'x', $1, 'admin', 1)`, [index ? 'Contracting admin' : 'Grocery admin']);
      await c.query(`INSERT INTO customers (org_id, code, name) VALUES (1, 'C1', $1)`, [index ? 'Contracting customer' : 'Grocery customer']);
      await c.end();
    }
    fs.writeFileSync(path.join(dataDir, 'databases.json'), JSON.stringify({ default: 'main', databases: [{ key: 'contracting', label: 'Contracting', name: names[1] }] }));
    process.env.ONESOFT_DATA_DIR = dataDir;
    process.env.DATABASE_URL = urlOf(names[0]);
    const dbModule = await import('../src/db.js');
    const { db, runInDatabase, currentDatabase, inDatabase, forEachDatabase, closeDatabases } = dbModule;
    close = closeDatabases;
    const { markDatabase, databases } = await import('../src/lib/databases.js');
    const { customers } = await import('../src/schema.js');
    const { createToken, verifyToken } = await import('../src/auth.js');
    assert(databases().map((d) => d.key).join(',') === 'main,contracting', `listed ${databases().map((d) => d.key)}`);
    markDatabase('contracting', true);

    const inMain = await db.select().from(customers);
    const inContracting = await runInDatabase('contracting', () => db.select().from(customers));
    assert(inMain.length === 1 && inMain[0].name === 'Grocery customer', `main sees ${inMain.map((r) => r.name)}`);
    assert(inContracting.length === 1 && inContracting[0].name === 'Contracting customer', `contracting sees ${inContracting.map((r) => r.name)}`);
    pass('each database shows only its own customers (both are org 1, customer 1)');

    const insideTx = await runInDatabase('contracting', () => db.transaction(async (tx) => (await tx.select().from(customers))[0]?.name));
    assert(insideTx === 'Contracting customer', `a transaction ran on ${insideTx}`);
    const parallel = await Promise.all([runInDatabase('contracting', async () => { await new Promise((r) => setTimeout(r, 30)); return currentDatabase(); }), (async () => currentDatabase())()]);
    assert(parallel[0] === 'contracting' && parallel[1] === 'main', `parallel requests ${parallel}`);
    pass('transactions and requests running together keep their own database');

    const token = await runInDatabase('contracting', () => createToken({ userId: 1, orgId: 1, username: 'admin', role: 'admin', sessionVersion: 1 }));
    assert(await runInDatabase('contracting', () => verifyToken(token)), 'its own database accepts the session');
    assert((await verifyToken(token)) === null, 'the main database accepts the contracting session');
    pass('a session from one database is refused in the other, though user 1 exists in both');

    assert(runInDatabase('contracting', () => inDatabase(1)) !== inDatabase(1), 'memory keys of org 1 are shared');
    const seen: string[] = [];
    await forEachDatabase('test', async () => { seen.push((await db.select().from(customers))[0].name); });
    assert(seen.join('|') === 'Grocery customer|Contracting customer', `background run saw ${seen}`);
    markDatabase('contracting', false, 'test');
    const skipped: string[] = [];
    await forEachDatabase('test', (key) => { skipped.push(key); });
    assert(skipped.join() === 'main', `a closed database ran: ${skipped}`);
    pass('kept memory is named per database; background work visits each ready database and skips a closed one');

    // Each database its own «مرسال»: a branch's call reaches the database whose site it is.
    markDatabase('contracting', true);
    const siteKey = '11111111-2222-3333-4444-555555555555';
    const keyHash = (await import('node:crypto')).createHash('sha256').update(siteKey).digest('hex');
    await runInDatabase('contracting', async () => {
      await dbModule.pool.query(`UPDATE sync_node SET role = 'center' WHERE id = 1`);
      await dbModule.pool.query(`INSERT INTO sync_sites (id, code, name, key_hash, status) VALUES (7, 'B7', 'Branch', $1, 'active')`, [keyHash]);
    });
    const { siteDatabase } = await import('../src/services/syncTransport.js');
    const reach = (key: string) => new Promise<string>((done) => {
      const headers: Record<string, string> = { 'x-onesoft-site': '7', 'x-onesoft-key': key };
      void siteDatabase({ header: (name: string) => headers[name.toLowerCase()] } as any, {} as any, () => done(currentDatabase()));
    });
    assert((await reach(siteKey)) === 'contracting', 'the branch call did not reach its database');
    assert((await reach('99999999-2222-3333-4444-555555555555')) === 'main', 'an unknown key reached a database');
    pass('a branch reaches the database whose site it is; an unknown key reaches none of the others');

    let refused = '';
    try { runInDatabase('missing', () => 1); } catch (e: any) { refused = e.message; }
    assert(refused.includes('غير مسجلة'), `an unknown database: ${refused}`);
    pass('an unknown database is refused, not replaced by another');
    console.log('[separate-databases] ALL PASS');
  } finally {
    await close?.().catch(() => {});
    const drop = new Client({ connectionString: adminUrl }); await drop.connect();
    for (const name of names) await drop.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`).catch(() => {});
    await drop.end();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
