/**
 * A second organization on the same program (a contracting company beside a grocery): made from the system
 * manager's screen, it starts with its own chart of accounts and setup, at once, and the first one's data stays apart.
 *
 * Usage: DATABASE_URL=<admin url> tsx scripts/test-second-organization.ts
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
const testDb = `onesoft_second_org_${process.pid}`;
const testUrl = new URL(adminUrl); testUrl.pathname = `/${testDb}`;
function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(`SECOND ORGANIZATION FAIL: ${message}`); }
const pass = (message: string) => console.log(`[second-organization] ${message}: PASS`);

async function main() {
  const admin = new Client({ connectionString: adminUrl }); await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDb}"`); await admin.query(`CREATE DATABASE "${testDb}"`); await admin.end();
  const client = new Client({ connectionString: testUrl.toString() }); await client.connect();
  const q = (text: string, values: unknown[] = []) => client.query(text, values);
  let pool: { end: () => Promise<void> } | null = null;
  try {
    await q(baseSchema);
    for (const migration of migrations) await q(migration);
    const first = Number((await q(`INSERT INTO organizations (code, name, status) VALUES ('GROCERY', 'بقالة', 'active') RETURNING id`)).rows[0].id);
    await q(`INSERT INTO chart_of_accounts (org_id, code, name, account_type) VALUES ($1, '9999', 'حساب البقالة', 'asset')`, [first]);
    const boss = Number((await q(`INSERT INTO users (org_id, username, password_hash, name, role) VALUES ($1, 'root', 'x', 'Root', 'superadmin') RETURNING id`, [first])).rows[0].id);

    process.env.DATABASE_URL = testUrl.toString();
    const [{ appRouter }, { createCallerFactory }, dbModule] = await Promise.all([import('../src/routers/index.js'), import('../src/trpc.js'), import('../src/db.js')]);
    pool = (dbModule as any).pool ?? null;
    const caller = createCallerFactory(appRouter)({ req: {} as any, res: {} as any, user: { id: boss, orgId: first, role: 'superadmin', username: 'root', name: 'Root', extraPermissions: null } as any });
    const org = await caller.orgs.create({ code: 'contract', name: 'مقاولات', currency: 'SAR', maxUsers: 5, adminUsername: 'contract_admin', adminPassword: 'test-only-123', adminName: 'مدير المقاولات' } as any);
    assert(org.code === 'CONTRACT', `code ${org.code}`);
    const accounts = Number((await q(`SELECT count(*) FROM chart_of_accounts WHERE org_id = $1`, [org.id])).rows[0].count);
    assert(accounts > 10, `the new organization has ${accounts} accounts`);
    pass(`the new organization starts with its chart of accounts (${accounts}) at once`);
    const leaked = Number((await q(`SELECT count(*) FROM chart_of_accounts WHERE org_id = $1 AND code = '9999'`, [org.id])).rows[0].count);
    const own = Number((await q(`SELECT count(*) FROM chart_of_accounts WHERE org_id = $1 AND code = '9999'`, [first])).rows[0].count);
    assert(leaked === 0 && own === 1, 'the first organization\'s account stays its own');
    pass('the first organization\'s data stays apart');
    const adminRow = (await q(`SELECT role FROM users WHERE org_id = $1 AND username = 'contract_admin'`, [org.id])).rows[0];
    assert(adminRow?.role === 'admin', 'its admin');
    let refused = '';
    try { await caller.orgs.create({ code: 'CONTRACT', name: 'مقاولات 2', adminUsername: 'abc', adminPassword: 'abcdef', adminName: 'ab' } as any); } catch (e: any) { refused = e.message; }
    assert(refused.includes('مستخدم'), `a repeated code: ${refused}`);
    pass('its admin is made, and a code in use is refused');
    console.log('[second-organization] ALL PASS');
  } finally {
    await pool?.end().catch(() => {});
    await client.end();
    const drop = new Client({ connectionString: adminUrl }); await drop.connect();
    await drop.query(`DROP DATABASE IF EXISTS "${testDb}" WITH (FORCE)`).catch(() => {}); await drop.end();
  }
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
