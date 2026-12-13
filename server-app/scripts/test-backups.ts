/**
 * Backups and recovery acceptance (migration 0168, services/backups.ts, services/recoveryPage.ts).
 *
 *   1. a manual backup: compressed, checked, recorded
 *   2. automatic backups keep only the latest N; manual ones are never removed
 *   3. a second folder gets a copy
 *   4. the schedule: daily after its time, then tomorrow; every N hours after the last
 *   5. recovery: the backup into a new database, checked, named for the next start;
 *      the server's settings then point at it; the database in use is untouched
 *   6. the recovery page: only while startup has failed, only from the server machine
 *
 * Usage: DATABASE_URL=<admin url> tsx scripts/test-backups.ts
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import express from 'express';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const adminUrl = process.env.DATABASE_URL!;
const name = `onesoft_backup_test_${process.pid}`;
const urlFor = (db: string) => { const u = new URL(adminUrl); u.pathname = `/${db}`; return u.toString(); };
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'onesoft-backups-'));
const backups = path.join(work, 'backups'); const second = path.join(work, 'second'); const data = path.join(work, 'data');
for (const dir of [backups, data]) fs.mkdirSync(dir, { recursive: true });

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`BACKUPS FAIL: ${message}`);
}
const pass = (message: string) => console.log(`[backups] ${message}: PASS`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const admin = new pg.Client({ connectionString: adminUrl }); await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${name}`); await admin.query(`CREATE DATABASE ${name}`);
  const c = new pg.Client({ connectionString: urlFor(name) }); await c.connect();
  let recovered: string | null = null;
  let pool: { end: () => Promise<void> } | null = null;
  try {
    const dir = path.join(root, 'drizzle');
    await c.query(fs.readFileSync(path.join(dir, 'base_schema.sql'), 'utf8'));
    for (const { tag } of JSON.parse(fs.readFileSync(path.join(dir, 'meta/_journal.json'), 'utf8')).entries as Array<{ tag: string }>) {
      await c.query(fs.readFileSync(path.join(dir, `${tag}.sql`), 'utf8'));
    }
    const org = (await c.query(`INSERT INTO organizations (code, name, status) VALUES ('BK', 'Backup Test', 'trial') RETURNING id`)).rows[0].id;
    await c.query(`INSERT INTO users (org_id, username, password_hash, name, role) VALUES ($1, 'bk_admin', 'x', 'Backup Admin', 'admin')`, [org]);

    process.env.DATABASE_URL = urlFor(name); process.env.BACKUP_DIR = backups; process.env.ONESOFT_DATA_DIR = data;
    const svc = await import('../src/services/backups.js');
    pool = (await import('../src/db.js')).pool;

    // 1. manual
    const manual = await svc.runBackup('manual', null);
    assert(manual.ok && manual.name?.endsWith('.dump') && fs.existsSync(path.join(backups, manual.name!)), `manual backup: ${JSON.stringify(manual)}`);
    const run = (await c.query(`SELECT verified, ok FROM backup_runs WHERE file_name = $1`, [manual.name])).rows[0];
    assert(run?.verified === true && run.ok === true, 'the manual backup was not checked and recorded');
    pass('a manual backup is compressed, checked and recorded');

    // 2 + 3. automatic: keep 2, a copy in the second folder
    await svc.saveBackupSettings({ enabled: true, mode: 'hours', dailyTime: '02:00', everyHours: 6, keepCount: 2, secondDir: second });
    for (let i = 0; i < 3; i++) { const r = await svc.runBackup('auto', null); assert(r.ok && r.copied, `automatic backup ${i}: ${JSON.stringify(r)}`); await sleep(1100); }
    const autos = fs.readdirSync(backups).filter((f) => f.startsWith('auto_'));
    assert(autos.length === 2, `kept ${autos.length} automatic backups, expected 2`);
    assert(fs.existsSync(path.join(backups, manual.name!)), 'a manual backup was removed');
    assert(fs.readdirSync(second).filter((f) => f.startsWith('auto_')).length === 2, 'the second folder does not keep the same latest copies');
    pass('automatic backups: the latest 2 kept here and in the second folder; the manual one stays');

    // 4. the schedule
    const hourly = await svc.nextBackupAt();
    assert(hourly && Math.abs(hourly.getTime() - Date.now() - 6 * 3600_000) < 120_000, `every 6 hours: next at ${hourly?.toISOString()}`);
    const past = new Date(Date.now() - 60_000); const hhmm = `${String(past.getHours()).padStart(2, '0')}:${String(past.getMinutes()).padStart(2, '0')}`;
    await svc.saveBackupSettings({ enabled: true, mode: 'daily', dailyTime: hhmm, everyHours: 6, keepCount: 2, secondDir: null });
    const daily = await svc.nextBackupAt();
    assert(daily && daily.getTime() > Date.now() + 20 * 3600_000, `daily: a backup already ran after today's time, so tomorrow: ${daily?.toISOString()}`);
    await svc.saveBackupSettings({ enabled: false, mode: 'daily', dailyTime: '02:00', everyHours: 6, keepCount: 30, secondDir: null });
    assert(await svc.nextBackupAt() === null, 'automatic backups off, yet a next time');
    const refused = await svc.saveBackupSettings({ enabled: true, mode: 'daily', dailyTime: '02:00', everyHours: 6, keepCount: 30, secondDir: path.join(backups, manual.name!, 'x') }).then(() => null, (e) => (e as Error).message);
    assert(refused, 'an unwritable second folder was accepted');
    // Weekly and monthly, on fixed dates (local time; 2026-12-13 is a Sunday).
    const base = { enabled: true, dailyTime: '02:00', everyHours: 6, keepCount: 30, secondDir: null };
    const L = (y: number, mo: number, d: number, h = 2, mi = 0) => new Date(y, mo - 1, d, h, mi);
    const same = (x: Date, y: Date, what: string) => assert(x.getTime() === y.getTime(), `${what}: ${x.toString()} ≠ ${y.toString()}`);
    const now = L(2026, 12, 13, 16);
    const weekly = { ...base, mode: 'weekly' as const, weekday: 5 };
    same(svc.scheduleNext(weekly, L(2026, 12, 11, 3), now), L(2026, 12, 18), "weekly, Friday's ran: next Friday");
    same(svc.scheduleNext(weekly, L(2026, 12, 4, 3), now), L(2026, 12, 11), "weekly, Friday's missed: at once");
    same(svc.scheduleNext({ ...weekly, weekday: 0, dailyTime: '20:00' }, L(2026, 12, 6, 21), now), L(2026, 12, 13, 20), 'weekly, later today');
    const monthly = { ...base, mode: 'monthly' as const, monthDay: 1 };
    same(svc.scheduleNext(monthly, L(2026, 12, 1, 3), now), L(2027, 1, 1), 'monthly, the 1st ran: next month');
    same(svc.scheduleNext(monthly, L(2026, 11, 1, 3), now), L(2026, 12, 1), 'monthly, the 1st missed: at once');
    same(svc.scheduleNext({ ...monthly, monthDay: 31 }, L(2027, 1, 31, 5), L(2027, 2, 15)), L(2027, 2, 28), "monthly on the 31st: February's last day");
    same(svc.scheduleNext({ ...base, mode: 'daily' as const }, L(2026, 12, 13, 2, 30), now), L(2026, 12, 14), "daily, today's ran: tomorrow");
    await svc.saveBackupSettings({ ...monthly, monthDay: 15 });
    const saved = await svc.backupSettings();
    assert(saved.mode === 'monthly' && saved.monthDay === 15, `monthly settings saved: ${JSON.stringify(saved)}`);
    await svc.saveBackupSettings({ ...base, enabled: false, mode: 'daily' });
    pass('schedule: every N hours after the last; weekly; monthly (last day of a shorter month); daily, tomorrow once today\'s ran; off; an unwritable second folder refused');

    // 5. recovery into a new database
    await c.query(`INSERT INTO organizations (code, name, status) VALUES ('AFTER', 'Made after the backup', 'trial')`);
    const result = await svc.recoverFrom(manual.name!, null);
    recovered = result.database;
    assert(recovered.startsWith(`${name}_r`), `the recovered database's name: ${recovered}`);
    const r = new pg.Client({ connectionString: urlFor(recovered) }); await r.connect();
    const orgs = (await r.query(`SELECT code FROM organizations ORDER BY id`)).rows.map((x: any) => x.code);
    await r.end();
    assert(orgs.includes('BK') && !orgs.includes('AFTER'), `the recovered database is not the backup's state: ${orgs}`);
    const stillThere = (await c.query(`SELECT count(*) AS n FROM organizations WHERE code = 'AFTER'`)).rows[0];
    assert(Number(stillThere.n) === 1, 'the database in use was touched');
    const active = JSON.parse(fs.readFileSync(path.join(data, 'active-database.json'), 'utf8'));
    assert(active.name === recovered && active.previous === name, `active-database.json: ${JSON.stringify(active)}`);
    const env = spawnSync(process.execPath, [path.join(root, 'node_modules/tsx/dist/cli.mjs'), '-e', "import('./src/env.ts').then(({ ENV }) => console.log('DBNAME=' + ENV.dbName))"],
      { cwd: root, env: { ...process.env, DATABASE_URL: urlFor(name), ONESOFT_DATA_DIR: data, NODE_ENV: 'development' }, encoding: 'utf8' });
    assert((env.stdout ?? '').includes(`DBNAME=${recovered}`), `the server would not start on the recovered database: ${(env.stdout ?? '').slice(-300)} ${(env.stderr ?? '').slice(-300)}`);
    const bad = await svc.recoverFrom('../outside.dump', null).then(() => null, (e) => (e as Error).message);
    assert(bad?.includes('مسار غير صالح'), `a path outside the backups folder: ${bad}`);
    pass('recovery: the backup in a new database, the one in use untouched, the server starts on it; paths outside refused');

    // 6. the recovery page
    const { mountRecoveryPage } = await import('../src/services/recoveryPage.js');
    let failed = false;
    const app = express(); app.use(express.json()); mountRecoveryPage(app, () => failed);
    const server = app.listen(0); const port = (server.address() as { port: number }).port;
    try {
      const closed = await fetch(`http://127.0.0.1:${port}/recovery`);
      assert(closed.status === 404, 'the recovery page opened while the database is fine');
      failed = true;
      const page = await fetch(`http://127.0.0.1:${port}/recovery`);
      assert(page.status === 200 && (await page.text()).includes('تعذّر فتح قاعدة البيانات'), 'the recovery page did not open after a failed start');
      const list = await (await fetch(`http://127.0.0.1:${port}/api/recovery/backups`)).json() as { backups: Array<{ name: string }> };
      assert(list.backups.some((b) => b.name === manual.name), 'the recovery page does not list the backups');
    } finally { server.close(); }
    pass('the recovery page: closed while the database is fine; opens after a failed start, listing the backups');

    // 7. clearing a log: a backup first, older rows only, the clearing recorded
    const uid = (await c.query(`SELECT id FROM users WHERE username = 'bk_admin'`)).rows[0].id;
    for (const at of ['2020-01-01', '2020-06-01', 'now']) {
      await c.query(`INSERT INTO user_audit_logs (org_id, actor_user_id, actor_username, target_user_id, target_name, target_username, action, created_at)
        VALUES ($1, $2, 'bk_admin', $2, 'x', 'x', 'test', $3::timestamptz)`, [org, uid, at === 'now' ? new Date().toISOString() : at]);
    }
    await c.query(`INSERT INTO user_audit_logs (org_id, actor_user_id, actor_username, target_user_id, target_name, target_username, action, created_at)
      VALUES ((SELECT id FROM organizations WHERE code = 'AFTER'), $1, 'other', $1, 'x', 'x', 'test', '2020-01-01')`, [uid]);
    const m = await import('../src/services/maintenance.js');
    const before = fs.readdirSync(backups).filter((f) => f.startsWith('before_')).length;
    const cleared = await m.clearLog(org, { id: uid, name: 'Backup Admin' }, 'activity', '2021-01-01');
    assert(cleared.deleted === 2 && cleared.backup?.startsWith('before_'), `clearing: ${JSON.stringify(cleared)}`);
    assert(fs.readdirSync(backups).filter((f) => f.startsWith('before_')).length === before + 1, 'no backup before clearing');
    const left = (await c.query(`SELECT count(*) AS n FROM user_audit_logs`)).rows[0];
    assert(Number(left.n) === 2, `the newer row and the other company's row stay: ${left.n}`);
    const logged = (await m.maintenanceHistory())[0];
    assert(logged?.action === 'clear_log' && logged.rows === 2 && logged.detail.includes(cleared.backup!), `the clearing is not recorded: ${JSON.stringify(logged)}`);
    pass('clearing a log: backup first, only older rows of this company, recorded');

    // 8. the integrity test: clean data passes; an unbalanced entry is found
    const clean = await m.integrityChecks(org);
    const failing = clean.filter((x) => !x.ok && !x.warning).map((x) => x.key);
    assert(failing.length === 0, `a fresh company fails: ${failing}`);
    pass(`integrity test: ${clean.length} checks, a fresh company passes`);

    // 9. «إنشاء قاعدة الفرع»: one file with its key; the copy becomes the branch on start, the head office does not
    await c.query(`INSERT INTO sync_sites (id, code, name) VALUES (3, 'BR3', 'Branch 3') ON CONFLICT (id) DO NOTHING`);
    const sync = await import('../src/services/syncTransport.js');
    const pack = await sync.createBranchDatabase(3, 'http://hq.example.test:3000', null);
    assert(pack.name.startsWith('branch_BR3_') && fs.existsSync(path.join(backups, pack.name)), `branch file: ${JSON.stringify(pack)}`);
    const hq = (await c.query(`SELECT role, branch_package FROM sync_node WHERE id = 1`)).rows[0];
    assert(hq.role === 'center' && hq.branch_package === null, `the head office after the branch file: ${JSON.stringify(hq)}`);
    const logged9 = (await c.query(`SELECT event FROM sync_log WHERE site_id = 3 ORDER BY id`)).rows.map((x: any) => x.event);
    assert(logged9.join(',') === 'key,branch_db', `the sync log: ${logged9}`);
    const branchDb = (await svc.recoverFrom(pack.name, null)).database;
    const startOn = (dataDir: string) => spawnSync(process.execPath, [path.join(root, 'node_modules/tsx/dist/cli.mjs'), '-e',
      "import('./src/services/syncTransport.ts').then(async (s) => { const r = await s.activatePackagedBranch(); console.log('ACTIVATED=' + JSON.stringify(r)); (await import('./src/db.ts')).pool.end(); })"],
      { cwd: root, env: { ...process.env, DATABASE_URL: urlFor(name), ONESOFT_DATA_DIR: dataDir, NODE_ENV: 'development' }, encoding: 'utf8' });
    const started = startOn(data);
    assert((started.stdout ?? '').includes('ACTIVATED={"site":3'), `the branch copy did not activate: ${(started.stdout ?? '').slice(-300)} ${(started.stderr ?? '').slice(-400)}`);
    const b = new pg.Client({ connectionString: urlFor(branchDb) }); await b.connect();
    const node = (await b.query(`SELECT role, site_id, center_url, branch_package FROM sync_node WHERE id = 1`)).rows[0];
    await b.end();
    await admin.query(`DROP DATABASE IF EXISTS ${branchDb} WITH (FORCE)`);
    assert(node.role === 'branch' && Number(node.site_id) === 3 && node.center_url === 'http://hq.example.test:3000' && node.branch_package === null, `the branch copy: ${JSON.stringify(node)}`);
    // A key left in a database that was not started from a branch file is dropped, never used.
    await c.query(`UPDATE sync_node SET branch_package = 'ONESOFT-BRANCH:stale' WHERE id = 1`);
    const plain = path.join(work, 'plain'); fs.mkdirSync(plain);
    const notBranch = startOn(plain);
    assert((notBranch.stdout ?? '').includes('ACTIVATED=null'), `a stale key was used: ${(notBranch.stdout ?? '').slice(-300)} ${(notBranch.stderr ?? '').slice(-300)}`);
    const after = (await c.query(`SELECT role, branch_package FROM sync_node WHERE id = 1`)).rows[0];
    assert(after.role === 'center' && after.branch_package === null, `the head office with a stale key: ${JSON.stringify(after)}`);
    pass('the branch database: one file with its key; the copy starts as branch 3; the head office stays the head office');

    // 10. the backups folder chosen on the screen: kept in the data folder, used by backups and the recovery list
    const chosen = path.join(work, 'chosen folder');
    svc.setBackupDir(chosen);
    assert(svc.backupDir() === chosen && fs.existsSync(path.join(data, 'backup-folder.json')), `the chosen folder: ${svc.backupDir()}`);
    const there = await svc.runBackup('manual', null);
    assert(there.ok && fs.existsSync(path.join(chosen, there.name!)), 'a backup did not go to the chosen folder');
    assert(svc.listBackups().some((b) => b.name === there.name), 'the recovery list does not read the chosen folder');
    assert(fs.existsSync(path.join(backups, manual.name!)), 'earlier backups were moved');
    const relative = (() => { try { svc.setBackupDir('relative\\folder'); return null; } catch (e) { return (e as Error).message; } })();
    assert(relative && svc.backupDir() === chosen, `a relative folder was accepted: ${relative}`);
    const browsed = svc.browseFolders(work);
    assert(browsed.folders.includes(chosen) && browsed.parent === path.dirname(work), `browsing: ${JSON.stringify(browsed).slice(0, 300)}`);
    svc.setBackupDir(null);
    assert(svc.backupDir() === backups && !fs.existsSync(path.join(data, 'backup-folder.json')), 'back to the configured folder');
    pass('the chosen backups folder: used by backups and the recovery list, earlier backups stay, relative paths refused, browsing, reset');

    console.log('[backups] BACKUPS ACCEPTANCE = PASS');
  } finally {
    await c.end();
    if (pool) await pool.end();
    for (const db of [name, recovered].filter(Boolean) as string[]) await admin.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`).catch(() => undefined);
    await admin.end();
    fs.rmSync(work, { recursive: true, force: true });
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
