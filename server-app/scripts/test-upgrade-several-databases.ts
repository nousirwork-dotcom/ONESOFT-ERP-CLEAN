/**
 * The upgrade brings every listed database up to date (databases.json, one per business), not the main one only:
 * each is backed up, migrated under onesoft_schema_owner, given onesoft_app's rights and its setup, and checked;
 * one that fails stops the upgrade and every database backed up in it is put back.
 *
 * Runs on a temporary PostgreSQL cluster of its own (initdb/pg_ctl on PATH), never on the development database.
 * Usage: PATH=<PostgreSQL bin>:$PATH tsx scripts/test-upgrade-several-databases.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const serverAppPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const drizzleDir = path.join(serverAppPath, 'drizzle');
const tags = (JSON.parse(fs.readFileSync(path.join(drizzleDir, 'meta/_journal.json'), 'utf8')) as { entries: Array<{ tag: string }> }).entries.map((e) => e.tag);
const baseSchema = fs.readFileSync(path.join(drizzleDir, 'base_schema.sql'), 'utf8');
const sqlOf = (tag: string) => fs.readFileSync(path.join(drizzleDir, `${tag}.sql`), 'utf8');

const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'onesoft-several-'));
process.env.ProgramData = testRoot; process.env.PROGRAMDATA = testRoot; process.env.HOME = testRoot; process.env.USERPROFILE = testRoot;
process.env.ONESOFT_DATA_DIR = path.join(testRoot, 'OneSoft');
fs.mkdirSync(process.env.ONESOFT_DATA_DIR, { recursive: true });

const port = 46_000 + (process.pid % 1_000);
const admin = { host: '127.0.0.1', port, database: 'postgres', user: 'postgres', password: '' };
const mainDb = 'onesoft_main';
const runtimePassword = `runtime-${process.pid}`;
const dbOpts = { ...admin, database: mainDb, user: 'onesoft_app', password: runtimePassword };
const databaseUrl = `postgresql://onesoft_app:${runtimePassword}@127.0.0.1:${port}/${mainDb}`;
const clusterDir = path.join(testRoot, 'pgdata');
const pass = (m: string) => console.log(`[upgrade-several] ${m}: PASS`);
const q = (s: string) => `"${s.replace(/"/g, '""')}"`;

async function withClient<T>(options: pg.ClientConfig, run: (c: pg.Client) => Promise<T>) {
  const c = new pg.Client(options); await c.connect();
  try { return await run(c); } finally { await c.end().catch(() => {}); }
}

/** The program's tables up to all but the last migration, with the ledger saying so: the upgrade has one to apply. */
async function seedOneBehind(options: pg.ClientConfig) {
  await withClient(options, async (c) => {
    await c.query(baseSchema);
    for (const tag of tags.slice(0, -1)) await c.query(sqlOf(tag));
    await c.query(`CREATE TABLE IF NOT EXISTS __drizzle_migrations (id SERIAL PRIMARY KEY, tag TEXT NOT NULL UNIQUE, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    await c.query(`CREATE TABLE IF NOT EXISTS _schema_version (id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1), version TEXT NOT NULL, stamped_at TIMESTAMP NOT NULL DEFAULT now())`);
    for (const tag of tags.slice(0, -1)) await c.query(`INSERT INTO __drizzle_migrations (tag) VALUES ($1) ON CONFLICT DO NOTHING`, [tag]);
    await c.query(`INSERT INTO _schema_version (id, version) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET version = EXCLUDED.version`, [tags.at(-2)]);
    await c.query(`INSERT INTO organizations (code, name, status) VALUES ('ORG', 'Test', 'active')`);
    await c.query(`INSERT INTO users (org_id, username, password_hash, name, role) VALUES (1, 'admin', 'x', 'Admin', 'admin')`);
    await c.query(`INSERT INTO customers (org_id, code, name) VALUES (1, 'C1', $1)`, [options.database]);
  });
}

/** A database added the way the «قواعد البيانات» screen does it on a customer's computer. */
async function addDatabase(name: string, roles: typeof import('../../installer/core/database/DatabaseRoleManager.js')) {
  await withClient(admin, async (c) => {
    await c.query(`CREATE DATABASE ${q(name)} ENCODING 'UTF8' TEMPLATE template0`);
    await c.query(`ALTER DATABASE ${q(name)} OWNER TO onesoft_schema_owner`);
    await c.query(`GRANT CONNECT ON DATABASE ${q(name)} TO onesoft_migrator, onesoft_app`);
  });
  await withClient({ ...admin, database: name }, (c) => roles.runOwnershipRepairTransaction(c as any, { ...admin, database: name } as any));
  await seedOneBehind({ ...admin, database: name, options: '-c role=onesoft_schema_owner' } as any);
  await roles.repairRuntimePrivileges(`postgresql://postgres@127.0.0.1:${port}/${name}`, () => {});
}

const ledgerHasLast = (database: string) => withClient({ ...admin, database }, async (c) =>
  (await c.query(`SELECT 1 FROM __drizzle_migrations WHERE tag = $1`, [tags.at(-1)])).rowCount === 1);

async function main() {
  execFileSync('initdb', ['-D', clusterDir, '-U', 'postgres', '--auth=trust', '-E', 'UTF8', '--no-locale'], { stdio: 'pipe' });
  execFileSync('pg_ctl', ['-D', clusterDir, '-o', `-p ${port} -c listen_addresses=127.0.0.1`, '-l', path.join(testRoot, 'pg.log'), '-w', 'start'], { stdio: 'ignore', timeout: 60_000 }); // postgres keeps a piped output open on Windows
  try {

    const [{ UpgradeManager }, roles, { ConfigManager }] = await Promise.all([
      import('../../installer/core/upgrade/UpgradeManager.js'),
      import('../../installer/core/database/DatabaseRoleManager.js'),
      import('../../installer/core/config/ConfigManager.js'),
    ]);
    const config = ConfigManager.initDefault({ dbPassword: runtimePassword });
    Object.assign(config.database, { host: '127.0.0.1', port, name: mainDb, user: 'onesoft_app', password: runtimePassword });
    ConfigManager.save(config);

    // An installation, as the installer makes it: the database, the three roles, the program's tables built under
    // onesoft_schema_owner (one migration behind, for the upgrade to apply), onesoft_app given its rights.
    await withClient(admin, (c) => c.query(`CREATE DATABASE ${q(mainDb)}`));
    const provisioned = await new roles.DatabaseRoleManager().provision(admin, mainDb, runtimePassword);
    await withClient({ ...admin, database: mainDb }, (c) => roles.runOwnershipRepairTransaction(c as any, { ...admin, database: mainDb } as any));
    await seedOneBehind({ ...admin, database: mainDb, options: '-c role=onesoft_schema_owner' } as any);
    await roles.repairRuntimePrivileges(`postgresql://postgres@127.0.0.1:${port}/${mainDb}`, () => {});
    let saved: any = provisioned.migration;
    const rollbacks: string[] = [];
    const manager = new UpgradeManager({
      backupManager: { backup: async (o: any) => { const dir = path.join(testRoot, 'backups', `${o.dbOpts.database}-${Date.now()}-${Math.random()}`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'database.sql'), '-- test\n'); return dir; } } as any,
      rollbackManager: { rollback: async (o: any) => { rollbacks.push(o.dbOpts.database); return { ok: true, databaseRollback: 'not-attempted', roleBootstrapRollback: 'preserved', ownershipRollback: 'preserved', serviceRollback: 'not-attempted' }; } } as any,
      serviceManager: { stop: () => ({ success: true }), start: () => ({ success: true }), getStatus: () => 'not-installed' } as any,
      loadMigrationCredential: () => saved,
      saveMigrationCredential: (credential: any) => { saved = credential; },
      validateAdminCredential: async () => undefined,
    } as any);
    const upgrade = (force: boolean) => manager.upgrade({
      serverAppPath, backupsDir: path.join(testRoot, 'backups'), dbOpts, databaseUrl, targetVersion: '9.9.9',
      backendPort: port + 1, adminDbOpts: { ...admin, database: mainDb }, forceRoleProvision: force,
    } as any, (e: any) => { if (process.env.VERBOSE) console.log(e.level, e.message.slice(0, 300)); });

    // 1. The main database alone (no backend runs here, so the upgrade stops at the health check, after every
    //    database step).
    const first = await upgrade(false);
    assert.equal(first.stage, 'health-check', `first upgrade stopped at ${first.stage}: ${first.error}`);
    assert.ok(saved, 'the migrator login was kept');
    assert.ok(await ledgerHasLast(mainDb), 'the main database got the last migration');

    // 2. A second database, added by the screen, one migration behind.
    await addDatabase('onesoft_main_db2', roles);
    fs.writeFileSync(path.join(process.env.ONESOFT_DATA_DIR!, 'databases.json'), JSON.stringify({ default: 'main', databases: [{ key: 'db2', label: 'Contracting', name: 'onesoft_main_db2' }] }));
    rollbacks.length = 0;
    const second = await upgrade(false);
    assert.equal(second.stage, 'health-check', `second upgrade stopped at ${second.stage}: ${second.error}`);
    assert.ok(await ledgerHasLast('onesoft_main_db2'), 'the second database was not migrated');
    const seen = await withClient({ ...dbOpts, database: 'onesoft_main_db2' }, async (c) => (await c.query(`SELECT name FROM customers`)).rows.map((r) => r.name));
    assert.deepEqual(seen, ['onesoft_main_db2'], 'onesoft_app cannot read the second database after the upgrade');
    const setup = await withClient({ ...admin, database: 'onesoft_main_db2' }, async (c) => Number((await c.query(`SELECT count(*) FROM chart_of_accounts`)).rows[0].count));
    assert.ok(setup > 10, `the second database got no setup (${setup} accounts)`);
    assert.ok(rollbacks.includes('onesoft_main_db2') && rollbacks.includes(mainDb), `a failure later puts back both: ${rollbacks}`);
    pass('the upgrade migrates a listed database, gives onesoft_app its rights and its setup, and puts it back with the main one when a later step fails');

    // 3. A listed database that cannot be upgraded stops the upgrade; every database backed up in it goes back.
    await addDatabase('onesoft_main_bad', roles);
    await withClient({ ...admin, database: 'onesoft_main_bad' }, (c) => c.query(`INSERT INTO __drizzle_migrations (tag) VALUES ('9999_not_in_this_version')`));
    fs.writeFileSync(path.join(process.env.ONESOFT_DATA_DIR!, 'databases.json'), JSON.stringify({ default: 'main', databases: [
      { key: 'db2', label: 'Contracting', name: 'onesoft_main_db2' }, { key: 'bad', label: 'Broken', name: 'onesoft_main_bad' }] }));
    rollbacks.length = 0;
    const third = await upgrade(false);
    assert.equal(third.success, false);
    assert.equal(third.stage, 'extra-database:bad', `stopped at ${third.stage}: ${third.error}`);
    assert.match(String(third.error), /Broken/);
    assert.deepEqual(rollbacks, ['onesoft_main_bad', 'onesoft_main_db2', mainDb], `put back: ${rollbacks}`);
    assert.equal(fs.readFileSync(ConfigManager.getConfigPath(), 'utf8').includes(mainDb), true, 'the configuration is kept');
    pass('a database that cannot be upgraded stops it by name, and every database backed up in it is put back, newest first');
    console.log('[upgrade-several] ALL PASS');
  } finally {
    try { execFileSync('pg_ctl', ['-D', clusterDir, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore', timeout: 60_000 }); } catch { /* already stopped */ }
    fs.rmSync(testRoot, { recursive: true, force: true });
  }
}
console.log('[upgrade-several] starting a temporary PostgreSQL cluster on port', port);
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
