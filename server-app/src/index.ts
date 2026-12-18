import './startup-banner.js';  // ← أول import — يطبع بيانات التشخيص قبل أي كود آخر
// [1/6] بانر بدء التشغيل يُطبع داخل startup-banner.js
console.log('[2/6] Loading environment (env.ts + config.json)...');
import express from 'express';
import cors from 'cors';
import { createExpressMiddleware } from '@trpc/server/adapters/express';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import { spawnSync } from 'child_process';
import { ENV } from './env.js';
import { logger } from './logger.js';
import { createContext } from './trpc.js';
import { appRouter } from './routers/index.js';
import { hubApi } from './services/printCenter.js';
import { loginHandler, logoutHandler, meHandler, getAuthCookieOptions } from './auth.js';
import { pool, databaseFolder } from './db.js';
import { databaseScope, listDatabases, chooseDatabase } from './lib/databaseChoice.js';
import { checkSchema } from './check-schema.js';
import { APP_VERSION } from './app-version.js';
import { REQUIRED_SCHEMA_VERSION } from './schema-version.js';
import { synchronizePrimaryKeySequences } from '../../installer/core/database/SequenceCompatibilityRepair.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ─── مجلد رفع الملفات ─────────────────────────────────────────────────────────
// أولوية الاختيار:
//   1. UPLOADS_DIR  (تُعيَّنه Electron أو أي wrapper قبل تشغيل الخادم)
//   2. Windows:     C:\ProgramData\OneSoft\uploads   ← لا يُمسح أبداً بالتحديث
//   3. غير Windows: {cwd()}/uploads
//
// لماذا ProgramData وليس AppData أو Program Files؟
//   • Program Files يُستبدَل كاملاً عند تحديث NSIS installer
//   • AppData\Roaming يختلف بين المستخدمين
//   • ProgramData مشترك لكل المستخدمين + يُبقي الـ installer عليه
//   ← نفس المسار المستخدم بالفعل لـ onesoft.config.json
const uploadsDir = process.env.UPLOADS_DIR
  ? process.env.UPLOADS_DIR
  : process.platform === 'win32'
    ? path.join(process.env['PROGRAMDATA'] || 'C:\\ProgramData', 'OneSoft', 'uploads')
    : path.join(process.cwd(), 'uploads');

console.log('[3/6] All modules loaded — creating HTTP app...');
const app = express();
let startupReady = false;
let startupPhase: 'database' | 'migration' | 'foundation' | 'ready' = 'database';
let startupFailure: {
  migration?: string;
  message: string;
} | null = null;

// ─── Middleware ───────────────────────────────────────────────────────────────
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// ─── Databases (one per business) ───────────────────────────────
// The list and the choice come before the scope; every route after it runs on the chosen database.
app.get('/api/public/databases', (req, res) => { void listDatabases(req, res).catch((error) => res.status(500).json({ error: String(error?.message ?? error) })); });
app.post('/api/public/database', chooseDatabase);
app.use(databaseScope);

// ─── Auth Routes ──────────────────────────────────────────────────────────────
app.post('/api/auth/login', loginHandler);
// Branch servers' exchange with the head office (services/syncTransport.ts): by site key, not by user.
// A branch reaches the database whose site it is (each database its own «مرسال»).
const siteDatabase = async (req: express.Request, res: express.Response, next: express.NextFunction) => (await import('./services/syncTransport.js')).siteDatabase(req, res, next);
app.post('/api/sync/push', express.json({ limit: '50mb' }), siteDatabase, async (req, res) => (await import('./services/syncTransport.js')).pushHandler(req, res));
app.post('/api/sync/pull', siteDatabase, async (req, res) => (await import('./services/syncTransport.js')).pullHandler(req, res));
app.post('/api/auth/logout', logoutHandler);
app.get('/api/auth/logout', logoutHandler);
app.get('/api/auth/me', meHandler);

// ─── Auto-Login (Electron — localhost only) ──────────────────────────────────
// يعمل في كل وضع (dev + production) طالما:
//   1. الطلب من localhost (127.0.0.1 أو ::1)
//   2. ELECTRON_MODE=1
//   3. المستخدم الأول لديه كلمة مرور فارغة (لم تُعيَّن)
// إذا كان المستخدم قد عيَّن كلمة مرور → يُعاد 403 ويُظهر شاشة الدخول.
app.post('/api/auth/auto-login', async (req, res) => {
  const isLocalhost = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '');
  const isElectron  = ENV.isElectron;

  // في الإنتاج: auto-login يجب أن يكون الطلب من localhost + Electron
  // في التطوير (Replit preview): نرخّص الـ Electron فقط في production.
  if (ENV.nodeEnv === 'production' && (!isElectron || !isLocalhost)) {
    return res.status(403).json({ error: 'auto-login متاح فقط لتطبيق Electron من localhost' });
  }

  try {
    const { db }        = await import('./db.js');
    const { users }     = await import('./schema.js');
    const { eq }        = await import('drizzle-orm');
    const { createToken } = await import('./auth.js');

    // نجيب أول مستخدم نشط بدور admin أو superadmin
    const user = await db.query.users.findFirst({
      where: eq(users.isActive, true),
      orderBy: (u, { asc }) => [asc(u.id)],
    });
    if (!user) return res.status(404).json({ error: 'لا يوجد مستخدم' });

    // الدخول التلقائي يعمل فقط إذا password_status = 'not_set' (في الإنتاج)
    // في التطوير: نسمح بالدخول التلقائي دائماً لتسهيل الاختبار
    if (ENV.nodeEnv === 'production' && user.passwordStatus !== 'not_set') {
      return res.status(403).json({ error: 'يجب تسجيل الدخول يدوياً' });
    }

    const token = await createToken({ userId: user.id, orgId: user.orgId, username: user.username, role: user.role, sessionVersion: user.sessionVersion ?? 1 });
    res.cookie(ENV.cookieName, token, { ...getAuthCookieOptions(), maxAge: ENV.sessionExpiry });
    return res.json({ success: true, user: { id: user.id, name: user.name, username: user.username, role: user.role, orgId: user.orgId } });
  } catch (err) {
    console.error('[AutoLogin]', err);
    return res.status(500).json({ error: 'خطأ في الخادم' });
  }
});

// ─── Public Branding (no auth — needed before login page renders) ────────────
// The signed-in user's organization, or the first one on the login screen.
app.get('/api/public/branding', async (req, res) => {
  const { fetchOrgBranding } = await import('./routers/branding.js');
  const { getUserFromRequest } = await import('./auth.js');
  const user = await getUserFromRequest(req).catch(() => null);
  return res.json(await fetchOrgBranding(user?.orgId));
});

// ─── Static Uploads (شعارات ومرفقات) ─────────────────────────────────────────
app.use('/uploads', express.static(uploadsDir));

// ─── Logo Upload (يتطلب مصادقة + صلاحية إدارة الهوية) ───────────────────────
app.post('/api/upload/logo', async (req, res) => {
  try {
    const { getUserFromRequest } = await import('./auth.js');
    const user = await getUserFromRequest(req);
    if (!user) return res.status(401).json({ error: 'يجب تسجيل الدخول أولاً' });

    const perms = (user.extraPermissions ?? {}) as Record<string, boolean>;
    const allowed = ['admin', 'superadmin'].includes(user.role) || perms.manage_branding === true;
    if (!allowed) return res.status(403).json({ error: 'ليس لديك صلاحية إدارة هوية النظام' });

    const { data, kind } = req.body as { data?: string; kind?: string };
    const bytes = Buffer.from(String(data ?? '').replace(/^data:[^;]+;base64,/, ''), 'base64');
    // Decided by the content: anything else served from here could run as a page.
    const ext = bytes.subarray(0, 4).toString('hex') === '89504e47' ? 'png'
      : bytes.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'jpg'
      : bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP' ? 'webp' : null;
    if (!ext) return res.status(400).json({ error: 'ارفع صورة PNG أو JPG أو WEBP' });
    if (bytes.length > 5 * 1024 * 1024) return res.status(400).json({ error: 'الصورة أكبر من 5 ميجا' });

    const dir = path.join(uploadsDir, 'branding', ...databaseFolder());
    fs.mkdirSync(dir, { recursive: true });
    // A new name each time, so the old picture is not shown from the cache.
    const filename = `${kind === 'login' ? 'login' : 'logo'}_${user.orgId}_${Date.now()}.${ext}`;
    fs.writeFileSync(path.join(dir, filename), bytes);

    return res.json({ url: `/uploads/${['branding', ...databaseFolder(), filename].join('/')}` });
  } catch (err) {
    console.error('[UploadLogo]', err);
    return res.status(500).json({ error: 'خطأ أثناء حفظ الشعار' });
  }
});

app.get('/api/pictures/:kind/:id', (req, res) => { void import('./lib/pictures.js').then(({ pictureHandler }) => pictureHandler(req, res)).catch((error) => { console.error('[pictures]', error instanceof Error ? error.message : error); if (!res.headersSent) res.status(500).end(); }); });
app.get('/api/asset-photos/:id', (req, res) => { void import('./lib/pictures.js').then(({ assetPhotoHandler }) => assetPhotoHandler(req, res)).catch((error) => { console.error('[asset-photos]', error instanceof Error ? error.message : error); if (!res.headersSent) res.status(500).end(); }); });
// The recovery page, while the database cannot be opened (services/recoveryPage.ts).
(await import('./services/recoveryPage.js')).mountRecoveryPage(app, () => !startupReady && !!startupFailure);
app.get('/api/health', (_req, res) => res.status(startupReady ? 200 : 503).json({
  status:    startupReady ? 'ok' : startupFailure ? 'migration_failed' : 'starting',
  ready:     startupReady,
  startupPhase: startupFailure ? 'migration' : startupPhase,
  migration: startupFailure?.migration,
  message:   startupFailure?.message,
  version:   APP_VERSION,
  env:       ENV.nodeEnv,
  port:      ENV.port,
  electron:  ENV.isElectron,
  ts:        new Date().toISOString(),
}));

// ─── System/Services Status (requires authenticated admin/superadmin session) ──
app.get('/api/system/status', async (req, res) => {
  const { getUserFromRequest } = await import('./auth.js');
  const user = await getUserFromRequest(req);
  if (!user) return res.status(401).json({ error: 'يجب تسجيل الدخول أولاً' });

  const adminRoles = ['admin', 'superadmin'];
  if (!adminRoles.includes(user.role)) {
    return res.status(403).json({ error: 'هذه الصفحة متاحة للمسؤولين فقط' });
  }

  const configPath = process.platform === 'win32'
    ? 'C:\\ProgramData\\OneSoft\\config\\onesoft.config.json'
    : path.join(process.env['HOME'] ?? '/tmp', '.onesoft', 'config', 'onesoft.config.json');

  let config: Record<string, unknown> | null = null;
  try {
    if (fs.existsSync(configPath)) {
      config = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as Record<string, unknown>;
    }
  } catch { /* ignore */ }

  const svcStatus = (name: string): string => {
    if (process.platform !== 'win32') return 'n/a';
    try {
      const r = spawnSync('sc', ['query', name], { encoding: 'utf-8', stdio: 'pipe' });
      const out = String(r.stdout ?? '');
      if (out.includes('RUNNING'))       return 'running';
      if (out.includes('STOPPED'))       return 'stopped';
      if (out.includes('START_PENDING')) return 'starting';
      if (out.includes('1060') || String(r.stderr ?? '').includes('1060')) return 'not-installed';
      return 'unknown';
    } catch { return 'unknown'; }
  };

  const db    = config?.['database'] as Record<string, unknown> | undefined;
  const srv   = config?.['server']   as Record<string, unknown> | undefined;
  const paths = config?.['paths']    as Record<string, unknown> | undefined;

  return res.json({
    backendPort:    ENV.port,
    frontendPort:   Number(srv?.['frontendPort'] ?? 5000),
    backendStatus:  svcStatus('OneSoft-Server'),
    frontendStatus: svcStatus('OneSoft-Client'),
    dbHost:         db ? String(db['host'] ?? 'localhost') : 'localhost',
    dbPort:         db ? Number(db['port']  ?? 5432)       : 5432,
    dbName:         db ? String(db['name']  ?? 'onesoft_erp') : 'onesoft_erp',
    dbUser:         db ? String(db['user']  ?? 'onesoft_app') : 'onesoft_app',
    logPath:        String(paths?.['logs'] ?? 'C:\\ProgramData\\OneSoft\\Logs'),
    configPath,
    configFound:    config !== null,
    platform:       process.platform,
    nodeVersion:    process.version,
    uptime:         Math.floor(process.uptime()),
  });
});

// ─── Restart Windows Service (requires superadmin session + same-origin) ───────
app.post('/api/system/restart-service', async (req, res) => {
  const { getUserFromRequest } = await import('./auth.js');
  const user = await getUserFromRequest(req);
  if (!user) return res.status(401).json({ ok: false, error: 'يجب تسجيل الدخول أولاً' });
  if (user.role !== 'superadmin') {
    return res.status(403).json({ ok: false, error: 'هذه العملية متاحة للمسؤول الأعلى فقط' });
  }

  const origin = req.headers['origin'] ?? '';
  const host   = req.headers['host']   ?? '';
  const normalizeOrigin = (o: string) => o.replace(/^https?:\/\//, '').replace(/:\d+$/, '');
  const normalizeHost   = (h: string) => h.replace(/:\d+$/, '');
  if (origin && normalizeOrigin(origin) !== normalizeHost(host)) {
    return res.status(403).json({ ok: false, error: 'طلب مرفوض — مصدر غير مسموح' });
  }

  if (process.platform !== 'win32') {
    return res.json({ ok: true, message: 'Linux — لا توجد خدمات Windows' });
  }

  const { name } = req.body as { name?: string };
  const allowed  = ['OneSoft-Server', 'OneSoft-Client'];
  if (!name || !allowed.includes(name)) {
    return res.status(400).json({ ok: false, error: 'اسم خدمة غير مسموح' });
  }

  try {
    spawnSync('sc', ['stop', name],  { encoding: 'utf-8', stdio: 'pipe' });
    await new Promise(r => setTimeout(r, 2500));
    spawnSync('sc', ['start', name], { encoding: 'utf-8', stdio: 'pipe' });
    return res.json({ ok: true, message: `تمّت إعادة تشغيل ${name}` });
  } catch (err) {
    return res.status(500).json({ ok: false, error: String(err) });
  }
});

// ─── Backup Download (requires superadmin session) ────────────────────────────
app.get('/download/backup', async (req, res) => {
  const { getUserFromRequest } = await import('./auth.js');
  const user = await getUserFromRequest(req);
  if (!user) return res.status(401).json({ error: 'يجب تسجيل الدخول أولاً' });
  if (user.role !== 'superadmin') {
    return res.status(403).json({ error: 'تنزيل النسخة الاحتياطية متاح للمسؤول الأعلى فقط' });
  }
  const file = path.join(__dirname, '..', '..', 'OneSoft-ERP-backup-20260626.zip');
  console.log(`[Backup] Download requested by superadmin: ${user.username} (id=${user.id})`);
  res.download(file, 'OneSoft-ERP-backup-20260626.zip', (err) => {
    if (err && !res.headersSent) res.status(404).json({ error: 'الملف غير موجود' });
  });
});

// ─── Device Hub: prints for computers that open the program in a browser ───
app.use('/onesoft/print', hubApi);

// ─── tRPC ─────────────────────────────────────────────────────────────────────
app.use('/api/trpc', createExpressMiddleware({
  router: appRouter,
  createContext: ({ req, res }) => createContext({ req, res }),
}));

// ─── Static Files (React Build - Production Only) ─────────────────────────────
import { existsSync } from 'fs';
const clientBuildPath = path.join(__dirname, '..', '..', 'client-app', 'dist');
const clientIndexPath = path.join(clientBuildPath, 'index.html');
const clientFilesExist = existsSync(clientIndexPath);
console.log(`[OneSoft] __dirname        = ${__dirname}`);
console.log(`[OneSoft] clientBuildPath  = ${clientBuildPath}`);
console.log(`[OneSoft] index.html found = ${clientFilesExist}`);

if (clientFilesExist) {
  const NO_CACHE_HEADERS = {
    'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
    'Pragma': 'no-cache',
    'Expires': '0',
    'Surrogate-Control': 'no-store',
  };

  app.use(express.static(clientBuildPath, {
    index: false, // نتعامل مع index.html يدوياً
    setHeaders: (res, filePath) => {
      const basename = path.basename(filePath);
      // sw.js و manifest.json: لا كاش أبداً
      if (basename === 'sw.js' || basename === 'manifest.json') {
        Object.entries(NO_CACHE_HEADERS).forEach(([k, v]) => res.setHeader(k, v));
        return;
      }
      // أصول مع hash في اسم الملف (assets/name.HASH.js): كاش دائم
      if (filePath.includes(`${path.sep}assets${path.sep}`) && /\.[a-f0-9]{8,}\.(js|css|woff2?|ttf|eot|svg|png|webp|ico)$/i.test(basename)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
    },
  }));

  // index.html: لا يُخزَّن في الكاش أبداً — يجب دائماً تحميل أحدث نسخة
  app.get('*', (_req, res) => {
    Object.entries(NO_CACHE_HEADERS).forEach(([k, v]) => res.set(k, v));
    res.sendFile(clientIndexPath);
  });
} else {
  const devDomain = process.env.REPLIT_DEV_DOMAIN;
  app.get('*', (req, res) => {
    if (devDomain) {
      res.redirect(`https://${devDomain}:5000${req.path}`);
    } else {
      // في الـ production: اعرض صفحة تشخيص بدل إعادة توجيه فارغة
      const diagPage = `<!DOCTYPE html>
<html dir="rtl" lang="ar"><head><meta charset="utf-8">
<style>body{margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;
background:#FEF3C7;font-family:system-ui,sans-serif;direction:rtl;}
.box{max-width:600px;padding:32px;background:#fff;border-radius:12px;box-shadow:0 4px 24px rgba(0,0,0,.1);}
h2{color:#92400E;margin:0 0 16px;}
code{display:block;background:#F3F4F6;padding:8px 12px;border-radius:6px;font-size:12px;margin:4px 0;word-break:break-all;}
</style></head>
<body><div class="box">
<h2>⚠️ ملفات الواجهة غير موجودة</h2>
<p>لم يجد الخادم ملفات React في المسار المتوقع.</p>
<p><b>المسار المتوقع:</b></p>
<code>${clientBuildPath.replace(/</g,'&lt;')}</code>
<p><b>__dirname:</b></p>
<code>${__dirname.replace(/</g,'&lt;')}</code>
<p><b>PORT:</b> ${process.env.PORT || 3000}</p>
<p style="margin-top:16px;color:#6B7280;font-size:12px">
  إذا رأيت هذه الصفحة، أرسل هذه المعلومات للدعم الفني.
</p>
</div></body></html>`;
      res.status(503).send(diagPage);
    }
  });
}

// ─── Start — مع logging تفصيلي لكل مرحلة ────────────────────────────────────
//
// ⚠️ التسلسل الحرج:
//   1. app.listen() يُستدعى أولاً — قبل أي فحص لقاعدة البيانات
//      السبب: فحص الصحة في المثبّت (installer) يفحص port 3000 ويعطيه 90 ثانية فقط.
//      إذا لم يبدأ الاستماع قبل انتهاء المهلة → يظهر خطأ "لا يستجيب" حتى لو المتعطل
//      هو انتظار المخطط وليس الخادم نفسه.
//   2. waitForDatabaseReady() يعمل بعد بدء الاستماع — يستغرق حتى 150 ثانية
//      في أسوأ الحالات (30 محاولة × 5 ثوانٍ). هذا مقبول لأن الخادم يستجيب
//      لـ /api/health طوال هذا الوقت.
//   3. إذا فشل التهيئة بعد كل المحاولات → process.exit(1) → NSSM يعيد التشغيل.

console.log(`[4/6] Starting HTTP server on port ${ENV.port} (DB init will follow)...`);
let _listenRetries = 0;
const _maxListenRetries = 6;

// ── Installer Foundation pass ───────────────────────────────────────────────
// The upgrade core runs this mode before starting OneSoft-Server. It imports
// the production Foundation engine but never opens an HTTP listener, so a
// Legacy database cannot be exposed as a running application between
// migrations and Foundation completion.
if (process.env['ONESOFT_FOUNDATION_ONLY'] === '1') {
  try {
    console.log(`[foundation-only] schemaVersion=${REQUIRED_SCHEMA_VERSION}`);
    const { runFoundationUpdateForAllOrgs } = await import('./foundation-update.js');
    const foundationResult = await runFoundationUpdateForAllOrgs(ENV.dbUrl);
    console.log(
      `[foundation-only] foundationHash=${foundationResult.snapshotHash ?? 'unknown'} ` +
      `foundationVersion=${foundationResult.exportedAt ?? 'unknown'}`,
    );
    if (!foundationResult.ok) {
      console.error('[foundation-only] FOUNDATION_INCOMPLETE', foundationResult);
      await finishFoundationProcess(1);
    }
    await verifySchemaAndSynchronizeSequences('foundation-only');
    console.log('[foundation-only] FOUNDATION_OK');
    await finishFoundationProcess(0);
  } catch (error) {
    console.error('[foundation-only] FOUNDATION_INCOMPLETE', error);
    await finishFoundationProcess(1);
  }
}

async function finishFoundationProcess(code: number): Promise<never> {
  await pool.end().catch(() => {});
  // console.log/error writes can be asynchronous when stdout/stderr are pipes
  // (the installer captures both). Wait for both streams before exiting so the
  // parent always receives the complete Foundation diagnostic.
  await Promise.all([
    new Promise<void>((resolve) => process.stdout.write('', () => resolve())),
    new Promise<void>((resolve) => process.stderr.write('', () => resolve())),
  ]);
  process.exit(code);
}

/**
 * Final database integrity gate shared by Fresh startup and the Legacy
 * foundation-only process:
 *   Foundation → schema verification → all PK sequence synchronization → Ready
 */
async function verifySchemaAndSynchronizeSequences(stage: string): Promise<void> {
  if (!(await checkSchema(pool))) {
    throw new Error(`فشل تحقق المخطط بعد Foundation (${stage})`);
  }

  const client = await pool.connect();
  try {
    const result = await synchronizePrimaryKeySequences(client, (event) => {
      const line = `[database-integrity:${stage}] ${event.message}`;
      logger.info('database-integrity', line);
      console.log(line);
    });
    logger.info('database-integrity', 'DATABASE_INTEGRITY_READY', {
      stage,
      sequencesInspected: result.inspected,
      sequencesRepaired: result.repaired,
      sequencesPreserved: result.preserved,
    });
  } finally {
    client.release();
  }
}

const server = app.listen(ENV.port, () => {
  console.log(`[5/6] ✅ OneSoft ERP listening on http://localhost:${ENV.port}`);
  logger.info('server', `OneSoft ERP HTTP server started on http://localhost:${ENV.port}`, {
    env: ENV.nodeEnv, electron: ENV.isElectron, status: 'db-initializing',
  });
});

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    _listenRetries++;
    if (_listenRetries <= _maxListenRetries) {
      console.error(`[5/6] ⚠️ المنفذ ${ENV.port} مشغول — إعادة المحاولة خلال 10s (${_listenRetries}/${_maxListenRetries})...`);
      setTimeout(() => {
        server.close();
        server.listen(ENV.port);
      }, 10_000);
    } else {
      console.error(`[5/6] ❌ المنفذ ${ENV.port} مشغول بعد ${_maxListenRetries} محاولات — الخروج.`);
      process.exit(1);
    }
  } else {
    console.error(`[5/6] ❌ خطأ في تشغيل الخادم: ${err.message}`);
    process.exit(1);
  }
});

// ── انتظار جاهزية قاعدة البيانات + إصلاح ذاتي للمخطط ───────────────────────
console.log('[6/6] Connecting to PostgreSQL...');
console.log(`      URL  : ${ENV.dbUrl.replace(/:([^:@]+)@/, ':***@')}`);
console.log(`      User : ${ENV.dbUser}`);
console.log(`      Host : ${ENV.dbHost}`);
console.log(`      DB   : ${ENV.dbName}`);

const MAX_ATTEMPTS   = 30;
const RETRY_DELAY_MS = 5_000;
let autoMigrateTried = false;

async function waitForDatabaseReady(): Promise<boolean> {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const ok = await checkSchema(pool);
    if (ok) return true;

    if (!autoMigrateTried && ENV.nodeEnv !== 'production') {
      autoMigrateTried = true;
      try {
        await pool.query('SELECT 1');
        console.log('[startup] الجداول غير مكتملة — جارٍ تطبيق auto-migrate...');
        const { autoMigrate } = await import('./auto-migrate.js');
        const result = await autoMigrate(pool);
        if (result.ok) {
          console.log('[startup] ✅ auto-migrate نجح — إعادة فحص المخطط...');
          continue;
        } else {
          startupPhase = 'migration';
          startupFailure = {
            migration: result.failedMigration,
            message: safeStartupMessage(result.error ?? 'فشل ترحيل قاعدة البيانات'),
          };
          console.error(`[startup] ❌ auto-migrate فشل: ${startupFailure.message}`);
          return false;
        }
      } catch {
        // فشل الاتصال أصلاً — الانتظار العادي أدناه سيتكفل بإعادة المحاولة
      }
    }

    // Production never performs DDL. If PostgreSQL is reachable but the
    // schema is not the version shipped by this build, fail deterministically
    // on the first check so the installer can report migration_failed.
    if (ENV.nodeEnv === 'production') {
      try {
        await pool.query('SELECT 1');
        startupPhase = 'migration';
        startupFailure = {
          migration: await findPendingMigration(),
          message: 'قاعدة البيانات متصلة لكن مخططها غير مكتمل. يجب تشغيل الترقية من المثبّت.',
        };
        return false;
      } catch {
        // PostgreSQL itself may still be starting; retain bounded retries.
      }
    }

    console.log(
      `[startup] قاعدة البيانات غير جاهزة بعد (محاولة ${attempt}/${MAX_ATTEMPTS}) — ` +
      `إعادة المحاولة خلال ${RETRY_DELAY_MS / 1000} ثوانٍ...`
    );
    await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
  }
  return false;
}

const schemaOk = await waitForDatabaseReady();
if (!schemaOk) {
  console.error(`[startup] ❌ [6/6] FAILED — تعذّر الاتصال بقاعدة البيانات أو إصلاح المخطط بعد ${MAX_ATTEMPTS} محاولة.`);
  console.error(`          DATABASE_URL source: ${ENV.configSource}`);
  if (!startupFailure) {
    startupPhase = 'migration';
    startupFailure = {
      migration: await findPendingMigration(),
      message: 'قاعدة البيانات غير جاهزة. يجب تشغيل الترقية من المثبّت.',
    };
  }
  // Keep the HTTP listener alive so the installer can receive a deterministic
  // migration_failed health response instead of observing an endless restart
  // loop from NSSM. No application bootstrap or DDL runs after this point.
  await new Promise<void>(() => {});
}
// ─── تهيئة أول تشغيل ─────────────────────────────────────────────────────────
// على قاعدة بيانات جديدة (جدول المستخدمين فارغ): يُنشئ مؤسسة تجريبية + مستخدم ADMIN
// بكلمة مرور فارغة. على قاعدة موجودة: no-op (لا يمس أي مستخدم أو صلاحية).
try {
  const { ensureDefaultAdmin } = await import('./bootstrap.js');
  await ensureDefaultAdmin();
} catch (err) {
  console.error('[startup] ⚠️ ensureDefaultAdmin error:', err);
}

// ── Foundation Update للعملاء الحاليين ───────────────────────────────────────
// يُضيف السجلات التأسيسية الجديدة فقط (idempotent — لا يُعدّل أو يحذف أي سجل).
try {
  const { runFoundationUpdateForAllOrgs } = await import('./foundation-update.js');
  // Normal Backend startup uses onesoft_app only. The upgrade-only process
  // already completed the administrative Foundation pass with onesoft_migrator
  // and SET ROLE onesoft_schema_owner before this service is started.
  const foundationResult = await runFoundationUpdateForAllOrgs();
  if (!foundationResult.ok) {
    console.error('[startup] ❌ FOUNDATION_INCOMPLETE — server will not announce readiness.', foundationResult);
    process.exit(1);
  }
  await verifySchemaAndSynchronizeSequences('startup');
} catch (err) {
  console.error('[startup] ❌ FOUNDATION_INCOMPLETE — server startup aborted:', err);
  process.exit(1);
}

// ── The other databases (one per business) ───────────────────────────
// Each is checked, brought up to date (in development; in production by the installer), set up as the main one is,
// and opened. One that fails stays closed with its reason; the main database and the others work on.
{
  const { databases: listed, markDatabase } = await import('./lib/databases.js');
  const { runInDatabase, poolOf } = await import('./db.js');
  for (const { key, name } of listed().slice(1)) {
    try {
      await runInDatabase(key, async () => {
        let ok = await checkSchema(poolOf(key));
        if (!ok && ENV.nodeEnv !== 'production') {
          const { autoMigrate } = await import('./auto-migrate.js');
          const migrated = await autoMigrate(poolOf(key));
          if (!migrated.ok) throw new Error(migrated.error ?? 'فشل ترحيل قاعدة البيانات');
          ok = await checkSchema(poolOf(key));
        }
        if (!ok) throw new Error('مخطط القاعدة غير مكتمل؛ يلزم تشغيل الترقية من المثبّت');
        const { ensureDefaultAdmin } = await import('./bootstrap.js');
        await ensureDefaultAdmin();
        const { runFoundationUpdateForAllOrgs } = await import('./foundation-update.js');
        if (!(await runFoundationUpdateForAllOrgs()).ok) throw new Error('لم يكتمل تأسيس القاعدة');
        await verifySchemaAndSynchronizeSequences(`startup:${key}`);
      });
      markDatabase(key, true);
      console.log(`[databases] ✅ ${key} (${name}) ready`);
    } catch (error) {
      const reason = safeStartupMessage(error instanceof Error ? error.message : String(error));
      markDatabase(key, false, reason);
      console.error(`[databases] ❌ ${key} (${name}) stays closed: ${reason}`);
    }
  }
}

console.log('[6/6] ✅ PostgreSQL connected — schema OK — server fully ready');
startupPhase = 'ready';
startupReady = true;

// Durable Mock-only ZATCA queue. It is started only after schema validation,
// survives process restarts through PostgreSQL, and never contacts Production.
try {
  const { startZatcaQueueWorker } = await import('./services/zatcaQueue.js');
  startZatcaQueueWorker();
  console.log('[zatca-queue] durable Mock worker started');
} catch (err) {
  console.error('[zatca-queue] worker could not start:', err);
}

try {
  const { startMessaging } = await import('./services/messaging.js');
  await startMessaging();
  (await import('./services/pos.js')).startPos();
  (await import('./services/handover.js')).startHandover();
  try { await (await import('./services/syncTransport.js')).activatePackagedBranch(); }
  catch (error) { console.error('[sync] branch activation from the branch file failed:', error); }
  (await import('./services/syncTransport.js')).startSyncClient();
  (await import('./services/backups.js')).startBackupScheduler();
} catch (err) {
  console.error('[messaging] worker could not start:', err);
}
try {
  const { syncPortal } = await import('./services/customerPortal.js');
  await syncPortal();
} catch (err) {
  console.error('[portal] could not start:', err);
}

export type { AppRouter } from './routers/index.js';

function safeStartupMessage(value: string): string {
  return value
    .replace(/postgres(?:ql)?:\/\/\S+/gi, 'postgresql://***')
    .replace(/password authentication failed for user ".*?"/gi, 'database authentication failed')
    .replace(/(password|secret|token|credential|api[-_]?key|private[-_]?key)\s*[:=]\s*\S+/gi, '$1=***');
}

async function findPendingMigration(): Promise<string | undefined> {
  try {
    const journalPath = path.join(__dirname, '..', 'drizzle', 'meta', '_journal.json');
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      entries?: Array<{ tag: string }>;
    };
    const ledger = await pool.query<{ tag: string }>(
      'SELECT tag FROM __drizzle_migrations ORDER BY id',
    ).catch(() => ({ rows: [] as { tag: string }[] }));
    const applied = new Set(ledger.rows.map((row) => row.tag));
    return (journal.entries ?? []).find((entry) => !applied.has(entry.tag))?.tag
      ?? (await pool.query<{ version: string }>(
        'SELECT version FROM _schema_version WHERE id = 1',
      ).catch(() => ({ rows: [] as { version: string }[] })) ).rows[0]?.version
      ?? REQUIRED_SCHEMA_VERSION;
  } catch {
    return REQUIRED_SCHEMA_VERSION;
  }
}
