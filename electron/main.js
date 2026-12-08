'use strict';

/**
 * main.js — Electron Main Process
 * OneSoft ERP Desktop Launcher
 *
 * المهام:
 *  - قفل التطبيق (instance واحد فقط)
 *  - تشغيل خادم Express في الخلفية
 *  - عرض splash screen أثناء التشغيل
 *  - فتح المتصفح عند الجاهزية
 *  - أيقونة System Tray مع قوائم التحكم
 */

const {
  app, BrowserWindow, Tray, Menu, shell,
  ipcMain, dialog, nativeImage,
} = require('electron');
const { autoUpdater } = require('electron-updater');
const path  = require('path');
const fs    = require('fs');
const http  = require('http');
const os    = require('os');
const { spawn, execSync } = require('child_process');

// ── مسارات ────────────────────────────────────────────────────────────────────
const IS_DEV      = !app.isPackaged;
const APP_ROOT    = IS_DEV
  ? path.join(__dirname, '..')
  : path.join(process.resourcesPath);

const SERVER_DIST = IS_DEV
  ? path.join(APP_ROOT, 'server-app', 'dist', 'index.mjs')
  : path.join(APP_ROOT, 'server', 'dist', 'index.mjs');

// ── وضع التطوير المباشر (Live Dev) ───────────────────────────────────────────
// عند تعيين ONESOFT_DEV_URL (مثل http://localhost:5000 لخادم Vite):
//   • النافذة تفتح الواجهة المحلية مباشرة — أي تعديل يظهر فورًا (HMR) بدون بناء.
//   • لا يتم تشغيل server-app/dist — الخادم يعمل بواسطة سكربت التطوير (tsx watch).
//   • الإعدادات والسجلات في مجلد منفصل OneSoftERP-Dev حتى لا تختلط بأي نسخة مثبّتة.
const DEV_UI_URL = (!app.isPackaged && process.env.ONESOFT_DEV_URL) || '';
const APPDATA_DIR_NAME = DEV_UI_URL ? 'OneSoftERP-Dev' : 'OneSoftERP';

const CONFIG_PATH = path.join(
  app.getPath('appData'), APPDATA_DIR_NAME, 'config.json'
);
const LOG_DIR = path.join(app.getPath('appData'), APPDATA_DIR_NAME, 'logs');
const DATA_DIR = path.join(app.getPath('appData'), APPDATA_DIR_NAME);

// ── ProgramData — مستوى الجهاز (الترخيص + device_id) ─────────────────────────
// يُستخدم ProgramData لأن البرنامج يعمل كـ Background Service مشترك بين
// جميع مستخدمي Windows — ليس مرتبطاً بمستخدم واحد مثل AppData\Roaming.
//
//   C:\ProgramData\OneSoft\              ← ONESOFT_DATA_DIR
//   C:\ProgramData\OneSoft\device_id     ← machine-level UUID
//   C:\ProgramData\OneSoft\license\      ← license.dat + .session
const PROGRAMDATA_ROOT = process.env.PROGRAMDATA ||
  (process.platform === 'win32' ? path.join('C:', 'ProgramData') : null);
const ONESOFT_DATA_DIR = PROGRAMDATA_ROOT
  ? path.join(PROGRAMDATA_ROOT, 'OneSoft')
  : DATA_DIR;  // dev fallback (Linux/Mac)

// ── إعداد المجلدات ────────────────────────────────────────────────────────────
[
  DATA_DIR,
  LOG_DIR,
  ONESOFT_DATA_DIR,
  path.join(ONESOFT_DATA_DIR, 'license'),
].forEach(d => { try { fs.mkdirSync(d, { recursive: true }); } catch {} });

// ── قراءة الإعدادات ───────────────────────────────────────────────────────────
function loadConfig() {
  const defaults = {
    port:       3000,
    dbUrl:      'postgresql://postgres:postgres@localhost:5432/onesoft_erp',
    dbType:     'postgresql',
    jwtSecret:  '',
    backupDir:  path.join(DATA_DIR, 'backups'),
    logDir:     LOG_DIR,
    nodeEnv:    'production',
    openBrowserOnStart: true,
    language:   'ar',
  };
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const raw = fs.readFileSync(CONFIG_PATH, 'utf-8');
      return { ...defaults, ...JSON.parse(raw) };
    }
  } catch (e) {
    writeLog('WARN', `config parse error: ${e.message}`);
  }
  // إنشاء ملف إعدادات افتراضي
  try { fs.writeFileSync(CONFIG_PATH, JSON.stringify(defaults, null, 2), 'utf-8'); } catch {}
  return defaults;
}

// ── سجلات التطبيق ─────────────────────────────────────────────────────────────
function writeLog(level, msg) {
  const ts   = new Date().toISOString();
  const line = `[${ts}] [${level}] ${msg}\n`;
  process.stdout.write(line);
  try {
    const today = ts.slice(0, 10);
    fs.appendFileSync(path.join(LOG_DIR, `electron-${today}.log`), line);
  } catch {}
}

// ── Launch ID — يتغيّر عند كل تشغيل للتطبيق ─────────────────────────────────
// يُولَّد مرة واحدة عند بدء التشغيل ويُمرَّر عبر preload للواجهة.
// يضمن أن إغلاق التطبيق وإعادة فتحه يُلغي جلسة المتصفح
// حتى لو ظلت Cookie صالحة.
const LAUNCH_ID = require('crypto').randomUUID();
// طباعة Launch ID في DEV فقط — لإثبات تغيّره بين كل تشغيل
// ممنوع طباعته في الإنتاج (app.isPackaged = true في Production)
if (!app.isPackaged) {
  console.log('[auth] Electron Launch ID:', LAUNCH_ID);
}

// ── حالة عامة ─────────────────────────────────────────────────────────────────
let splashWin        = null;
let mainWin          = null;
let tray             = null;
let serverProc       = null;
let serverReady      = false;
let isQuitting       = false;
let exitRequestPending = false;
let cfg              = loadConfig();
let brandingSettings = {};  // cached after fetchBrandingSettings() at startup
const SERVER_URL      = `http://localhost:${cfg.port}`;

const WINDOW_STATE_PATH = path.join(DATA_DIR, 'window-state.json');

// ── قفل النسخة الواحدة ────────────────────────────────────────────────────────
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  // نسخة أخرى تعمل بالفعل — أظهر نافذتها بدل فتح متصفح جديد
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWin) {
      if (mainWin.isMinimized()) mainWin.restore();
      mainWin.show();
      mainWin.focus();
    } else if (splashWin) {
      splashWin.focus();
    }
  });
}

// ── تشغيل خادم Backend ────────────────────────────────────────────────────────
function startServer() {
  if (serverProc) return;
  if (DEV_UI_URL) {
    writeLog('INFO', 'live dev mode — server is managed by the dev script, not Electron');
    return;
  }
  writeLog('INFO', `starting server: ${SERVER_DIST}`);

  const env = {
    ...process.env,
    PORT:         String(cfg.port),
    DATABASE_URL: cfg.dbUrl,
    DB_TYPE:      cfg.dbType,
    JWT_SECRET:   cfg.jwtSecret || undefined,
    NODE_ENV:     cfg.nodeEnv,
    LOG_DIR:      cfg.logDir,
    BACKUP_DIR:   cfg.backupDir,
    ELECTRON_MODE:    '1',
    ONESOFT_DATA_DIR: ONESOFT_DATA_DIR,
  };
  // حذف المفاتيح الفارغة
  Object.keys(env).forEach(k => { if (!env[k]) delete env[k]; });

  serverProc = spawn(process.execPath, [SERVER_DIST], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: false,
  });

  serverProc.stdout.on('data', d => writeLog('SERVER', d.toString().trim()));
  serverProc.stderr.on('data', d => writeLog('SERVER_ERR', d.toString().trim()));
  serverProc.on('exit', (code, sig) => {
    writeLog('WARN', `server exited code=${code} sig=${sig}`);
    serverProc  = null;
    serverReady = false;
    if (tray) updateTrayMenu();
  });
}

function stopServer() {
  if (!serverProc) return;
  writeLog('INFO', 'stopping server');
  try { serverProc.kill('SIGTERM'); } catch {}
  serverProc  = null;
  serverReady = false;
}

// ── Window State (remember_window_size) ───────────────────────────────────────
function loadWindowState() {
  try {
    if (fs.existsSync(WINDOW_STATE_PATH)) {
      return JSON.parse(fs.readFileSync(WINDOW_STATE_PATH, 'utf-8'));
    }
  } catch (e) {
    writeLog('WARN', `loadWindowState: ${e.message}`);
  }
  return null;
}

function saveWindowState(win) {
  try {
    if (!win || win.isDestroyed()) return;
    if (win.isFullScreen()) return;         // تجنّب حفظ أبعاد وضع ملء الشاشة
    const bounds      = win.getBounds();
    const isMaximized = win.isMaximized();
    fs.writeFileSync(
      WINDOW_STATE_PATH,
      JSON.stringify({ ...bounds, isMaximized }, null, 2),
      'utf-8'
    );
  } catch (e) {
    writeLog('WARN', `saveWindowState: ${e.message}`);
  }
}

// ── Branding Settings Fetch (for Electron features) ───────────────────────────
function fetchBrandingSettings() {
  return new Promise(resolve => {
    const req = http.get(`${SERVER_URL}/api/public/branding`, res => {
      let data = '';
      res.on('data', d => { data += d; });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch { resolve({}); }
      });
    });
    req.on('error', () => resolve({}));
    req.setTimeout(3000, () => { try { req.destroy(); } catch {} resolve({}); });
  });
}

// ── انتظار جاهزية الخادم ─────────────────────────────────────────────────────
function waitForServer(maxMs = 30000, intervalMs = 500) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const steps = [
      { pct: 10, msg: 'جارٍ تشغيل الخادم...' },
      { pct: 30, msg: 'جارٍ الاتصال بقاعدة البيانات...' },
      { pct: 60, msg: 'جارٍ تحميل الإعدادات...' },
      { pct: 80, msg: 'جارٍ تهيئة النظام...' },
      { pct: 95, msg: 'لحظات وسيكون البرنامج جاهزاً...' },
    ];
    let stepIdx = 0;

    const tick = () => {
      const elapsed = Date.now() - start;
      const pct = Math.min(95, Math.round((elapsed / maxMs) * 95));

      // إرسال تقدم للـ splash
      if (splashWin && !splashWin.isDestroyed()) {
        const stepMsg = steps[Math.min(stepIdx, steps.length - 1)];
        if (pct > (steps[stepIdx]?.pct ?? 0)) stepIdx++;
        splashWin.webContents.send('splash:progress', { pct, msg: stepMsg.msg });
      }

      http.get(`${SERVER_URL}/api/health`, res => {
        if (res.statusCode === 200) {
          if (splashWin && !splashWin.isDestroyed()) {
            splashWin.webContents.send('splash:progress', { pct: 100, msg: 'البرنامج جاهز ✓' });
          }
          setTimeout(resolve, 500);
        } else {
          if (elapsed >= maxMs) reject(new Error('server timeout'));
          else setTimeout(tick, intervalMs);
        }
      }).on('error', () => {
        if (elapsed >= maxMs) reject(new Error('server timeout'));
        else setTimeout(tick, intervalMs);
      });
    };
    tick();
  });
}

// ── Splash Screen ─────────────────────────────────────────────────────────────
function createSplash() {
  splashWin = new BrowserWindow({
    width:  420,
    height: 340,
    frame:  false,
    transparent: false,
    resizable:   false,
    alwaysOnTop: true,
    center:      true,
    skipTaskbar: true,
    webPreferences: {
      preload:          path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration:  false,
    },
  });
  splashWin.loadFile(path.join(__dirname, 'splash.html'));
  splashWin.webContents.once('did-finish-load', () => {
    splashWin.webContents.send('splash:version', app.getVersion());
  });
}

// ── النافذة الرئيسية (React جوّه Electron — بدل المتصفح الخارجي) ──────────────
function createMainWindow() {
  if (mainWin && !mainWin.isDestroyed()) {
    mainWin.show();
    mainWin.focus();
    return;
  }

  const bs           = brandingSettings || {};
  const rememberSize = bs.remember_window_size !== false;   // default true
  const fullscreen   = bs.fullscreen_on_start === true;
  const winState     = rememberSize ? loadWindowState() : null;

  writeLog('INFO', `createMainWindow: rememberSize=${rememberSize} fullscreen=${fullscreen} savedState=${JSON.stringify(winState)}`);

  // ── حساب أبعاد النافذة الأولية ──
  // الأولوية: fullscreen_on_start يتجاهل الحجم المحفوظ ويبدأ من الحجم الافتراضي ثم يكبّر
  // remember_window_size يُفعَّل فقط إذا كان fullscreen_on_start مُعطَّلاً
  const canRestoreSize = rememberSize && !fullscreen;

  const winOpts = {
    width:           (canRestoreSize && winState?.width)  ? winState.width  : 1400,
    height:          (canRestoreSize && winState?.height) ? winState.height : 900,
    minWidth:        1024,
    minHeight:       640,
    show:            false,   // يظهر فقط بعد ready-to-show
    backgroundColor: '#F7F5F0',
    autoHideMenuBar: true,
    webPreferences: {
      preload:          path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration:  false,
      sandbox:          true,
    },
  };

  // استعادة موضع النافذة فقط إذا لم يكن fullscreen مفعّلاً
  if (canRestoreSize && winState?.x !== undefined && winState?.y !== undefined) {
    winOpts.x = winState.x;
    winOpts.y = winState.y;
  }

  mainWin = new BrowserWindow(winOpts);

  // POS fullscreen sync: notify renderer of Electron fullscreen state changes
  mainWin.on('enter-full-screen', () => {
    if (!mainWin.isDestroyed()) mainWin.webContents.send('pos:fullscreenChanged', true);
  });
  mainWin.on('leave-full-screen', () => {
    if (!mainWin.isDestroyed()) mainWin.webContents.send('pos:fullscreenChanged', false);
  });

  mainWin.once('ready-to-show', () => {
    // fullscreen_on_start: تكبير النافذة لملء الشاشة
    if (fullscreen || (rememberSize && winState?.isMaximized)) {
      mainWin.maximize();
    }
    mainWin.show();
  });

  // حفظ حجم النافذة وموضعها عند تغييرها (remember_window_size)
  if (rememberSize) {
    const onBoundsChange = () => saveWindowState(mainWin);
    mainWin.on('resize',     onBoundsChange);
    mainWin.on('move',       onBoundsChange);
    mainWin.on('unmaximize', onBoundsChange);
    mainWin.on('maximize',   () => {
      // نحفظ isMaximized = true عند التكبير
      try {
        if (!mainWin || mainWin.isDestroyed()) return;
        const bounds = mainWin.getBounds();
        fs.writeFileSync(WINDOW_STATE_PATH,
          JSON.stringify({ ...bounds, isMaximized: true }, null, 2), 'utf-8');
      } catch {}
    });
  }

  const windowUrl = DEV_UI_URL || SERVER_URL;
  mainWin.loadURL(windowUrl).catch(err => {
    writeLog('ERROR', `main window failed to load ${windowUrl}: ${err.message}`);
  });

  // علامة X الرئيسية: رسالة تأكيد قبل إغلاق البرنامج بالكامل
  // (مع خيار التصغير إلى شريط النظام للحفاظ على سلوك الـ Tray)
  mainWin.on('close', (e) => {
    if (isQuitting) return;
    e.preventDefault();
    requestApplicationExit();
  });

  mainWin.on('closed', () => { mainWin = null; });

  // أي رابط خارجي (target=_blank) يُفتح في متصفح النظام، لا نافذة Electron جديدة
  // أما صفحات المعاينة التي يكتبها البرنامج نفسه فتُفتح هنا: المتصفح لا يقدر يقرأها
  mainWin.webContents.setWindowOpenHandler(({ url }) => {
    if (url === 'about:blank' || url === '' || url.startsWith(`blob:${new URL(windowUrl).origin}/`)) {
      return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: { preload: undefined, contextIsolation: true, nodeIntegration: false, sandbox: true } } };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });
}


function createTray() {
  const iconPath = path.join(__dirname, 'assets', 'icon-tray.png');
  const img = fs.existsSync(iconPath)
    ? nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 })
    : nativeImage.createEmpty();

  tray = new Tray(img);
  tray.setToolTip('OneSoft ERP');
  tray.on('double-click', () => createMainWindow());
  updateTrayMenu();
}

function updateTrayMenu() {
  if (!tray) return;
  const running = !!serverProc;
  const menu = Menu.buildFromTemplate([
    { label: 'OneSoft ERP', enabled: false },
    { type: 'separator' },
    {
      label:   running ? '🟢 الخادم يعمل' : '🔴 الخادم متوقف',
      enabled: false,
    },
    { type: 'separator' },
    {
      label: 'فتح البرنامج',
      click: () => createMainWindow(),
      enabled: running,
    },
    {
      label: 'فتح في المتصفح (بديل)',
      click: () => shell.openExternal(SERVER_URL),
      enabled: running,
    },
    {
      label: running ? 'إيقاف الخادم' : 'تشغيل الخادم',
      click: () => {
        if (running) { stopServer(); }
        else         { startServer(); waitForServer(20000).catch(() => {}); }
        setTimeout(updateTrayMenu, 1000);
      },
    },
    { type: 'separator' },
    {
      label: 'إعدادات البرنامج',
      click: () => shell.openPath(CONFIG_PATH),
    },
    {
      label: 'مجلد السجلات',
      click: () => shell.openPath(LOG_DIR),
    },
    { type: 'separator' },
    {
      label: 'إنهاء البرنامج',
      click: () => {
        requestApplicationExit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

// ── IPC Handlers ──────────────────────────────────────────────────────────────
// Launch ID — يُقرأ بشكل متزامن من preload عبر sendSync
ipcMain.on('get-launch-id-sync', (event) => { event.returnValue = LAUNCH_ID; });

ipcMain.handle('get-config',       ()  => cfg);

// ── الطباعة المباشرة على طابعات ويندوز (مركز الطباعة) ──
const fromMainWindow = (event) => !!mainWin && !mainWin.isDestroyed() && event.sender === mainWin.webContents;
// هوية الجهاز في مركز الطباعة: ملف ثابت، لأن توجيهات الطابعات مربوطة بها
let printKey = '';
ipcMain.on('print:key', (event) => {
  const file = path.join(app.getPath('userData'), 'print-device.txt');
  try { printKey = printKey || fs.readFileSync(file, 'utf8').trim(); } catch { /* أول مرة */ }
  if (!/^[0-9a-f-]{36}$/.test(printKey)) {
    printKey = require('crypto').randomUUID();
    try { fs.writeFileSync(file, printKey, 'utf8'); } catch (err) { writeLog('ERROR', `print key: ${err.message}`); }
  }
  event.returnValue = printKey;
});
ipcMain.handle('print:printers', async (event) => {
  if (!fromMainWindow(event)) return { computer: '', printers: [] };
  const printers = await mainWin.webContents.getPrintersAsync();
  return { computer: os.hostname(), printers: printers.map((p) => p.name) };
});
let printing = Promise.resolve();
ipcMain.handle('print:html', (event, job) => {
  if (!fromMainWindow(event) || typeof job?.html !== 'string' || typeof job.printer !== 'string') return { error: 'طلب طباعة غير صحيح' };
  // واحدة واحدة، بترتيب الطلب
  const result = printing.then(() => printHtml(job)).catch((err) => ({ error: err.message }));
  printing = result;
  return result;
});
const { parseNetworkPrinter, drawPage, sendToPrinter } = require('./networkPrint');
const { sendRaw } = require('./rawPrint');
// نبضة فتح درج النقدية المتصل بطابعة الإيصالات
const DRAWER = Buffer.from([0x1b, 0x70, 0, 25, 250]);
const PAPERS = { A3: [297, 420], A4: [210, 297], A5: [148, 210], Letter: [215.9, 279.4] };
async function printHtml({ html, printer, copies }) {
  const network = parseNetworkPrinter(printer);
  if (!network && printer.startsWith('IP ')) return { error: 'عنوان الطابعة غير صحيح' };
  if (!network && !(await mainWin.webContents.getPrintersAsync()).some((p) => p.name === printer)) return { error: 'الطابعة غير موجودة في ويندوز على هذا الجهاز' };
  if (html.includes('<!--onesoft:drawer-->')) return { error: network ? await sendToPrinter(network, DRAWER) : await sendRaw(printer, DRAWER) };
  const file = path.join(app.getPath('temp'), `onesoft-print-${require('crypto').randomUUID()}.html`);
  const win = new BrowserWindow({ show: false, width: 900, height: 1200, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  try {
    // الصفحة ترسم ما تحمله فقط: بلا سكربتات ولا شبكة
    const closed = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'">`;
    fs.writeFileSync(file, `<!doctype html><meta charset="utf-8">${closed}${html.replace(/^\s*<!doctype[^>]*>/i, '')}`, 'utf8');
    await win.loadFile(file);
    if (network) {
      // طابعة واحدة لا توقف بقية الطلبات
      const page = await Promise.race([drawPage(win, nativeImage, network.paper), new Promise((_, reject) => setTimeout(() => reject(new Error('تعذر تجهيز الصفحة للطباعة')), 30000))]);
      const times = Math.min(Math.max(Number(copies) || 1, 1), 20);
      return { error: await sendToPrinter(network, Buffer.concat(Array.from({ length: times }, () => page))) };
    }
    const height = await win.webContents.executeJavaScript('document.fonts.ready.then(() => Math.max(...[...document.body.children].map((e) => e.getBoundingClientRect().bottom), 0) + scrollY)');
    const [, size = ''] = /@page\s*\{[^}]*?size:\s*([^;}]+)/.exec(html) || [];
    const landscape = /landscape/.test(size);
    const numbers = [...size.matchAll(/([\d.]+)mm/g)].map((m) => Number(m[1]));
    const named = Object.keys(PAPERS).find((name) => new RegExp(`\\b${name}\\b`, 'i').test(size) || (numbers.length === 2 && PAPERS[name].every((side) => numbers.some((n) => Math.abs(n - side) < 1))));
    const roll = !named && numbers[0] > 0 && numbers[0] <= 120;
    const options = { silent: true, printBackground: true, deviceName: printer, copies: Math.min(Math.max(Number(copies) || 1, 1), 20) };
    if (named) Object.assign(options, { pageSize: named, landscape: landscape || (numbers.length === 2 && numbers[0] > numbers[1]) });
    // ورق الرول بطول الإيصال نفسه
    else if (roll) options.pageSize = { width: Math.round(numbers[0] * 1000), height: Math.round(Math.max(50, height * 25.4 / 96 + 8) * 1000) };
    return await new Promise((resolve) => win.webContents.print(options, (ok, reason) => resolve({ error: ok ? '' : `ويندوز رفض الطباعة: ${reason}` })));
  } finally {
    win.destroy();
    fs.rm(file, { force: true }, () => {});
  }
}
// ── شاشة العميل: على الشاشة الثانية إن وجدت، وإلا نافذة عادية ──
let displayWin = null;
const closeDisplay = () => { if (displayWin && !displayWin.isDestroyed()) displayWin.destroy(); displayWin = null; };
ipcMain.handle('display:close', (event) => { if (fromMainWindow(event)) closeDisplay(); });
ipcMain.handle('display:open', async (event) => {
  if (!fromMainWindow(event)) return { second: false };
  const { screen } = require('electron'); const here = screen.getDisplayMatching(mainWin.getBounds()); const other = screen.getAllDisplays().find((d) => d.id !== here.id);
  if (!displayWin || displayWin.isDestroyed()) {
    displayWin = new BrowserWindow({ ...(other ? other.bounds : { width: 900, height: 600 }), fullscreen: !!other, autoHideMenuBar: true, title: 'شاشة العميل', webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
    displayWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); displayWin.webContents.on('will-navigate', (e) => e.preventDefault());
    mainWin.once('closed', closeDisplay);
    await displayWin.loadURL(new URL('/customer-display', mainWin.webContents.getURL()).href).catch((err) => writeLog('ERROR', `customer display: ${err.message}`));
    if (!mainWin.isDestroyed()) mainWin.focus();
  }
  return { second: !!other };
});
ipcMain.handle('open-browser',     ()  => shell.openExternal(SERVER_URL));
ipcMain.handle('get-server-status',()  => ({ running: !!serverProc, ready: serverReady, url: SERVER_URL }));
ipcMain.handle('window:minimize',  ()  => {
  if (mainWin && !mainWin.isDestroyed()) mainWin.minimize();
});
ipcMain.handle('window:maximize',   ()  => {
  if (!mainWin || mainWin.isDestroyed()) return;
  if (mainWin.isMaximized()) mainWin.restore();
  else mainWin.maximize();
});
ipcMain.handle('window:is-maximized', () => (
  !!mainWin && !mainWin.isDestroyed() && mainWin.isMaximized()
));
ipcMain.handle('window:close',      ()  => requestApplicationExit());
ipcMain.handle('app:get-version',   ()  => app.getVersion());
ipcMain.handle('restart-server',   ()  => {
  stopServer();
  setTimeout(() => { startServer(); waitForServer(20000).catch(() => {}); }, 1000);
  return { ok: true };
});

// الشاشة تعرض رسالة الإغلاق وتؤكد ظهورها. لو ما أكدتش (صفحة واقفة أو فاضية)
// نسأل من النافذة نفسها، حتى لا يبقى البرنامج غير قابل للإغلاق.
let exitShownTimer = null;
let exitDialogOpen = false;
function requestApplicationExit() {
  if (isQuitting || exitDialogOpen || !mainWin || mainWin.isDestroyed()) return;
  exitRequestPending = true;
  mainWin.show();
  mainWin.focus();
  mainWin.webContents.send('app:exit-request');
  clearTimeout(exitShownTimer);
  exitShownTimer = setTimeout(confirmExitFromWindow, 2000);
}

async function confirmExitFromWindow() {
  if (isQuitting || exitDialogOpen || !mainWin || mainWin.isDestroyed()) return;
  exitDialogOpen = true;
  try {
    const { response } = await dialog.showMessageBox(mainWin, {
      type: 'warning', title: 'OneSoft ERP', message: 'الشاشة لا تستجيب. هل تريد إنهاء البرنامج؟',
      buttons: ['لا، رجوع', 'نعم، إنهاء البرنامج'], defaultId: 0, cancelId: 0, noLink: true,
    });
    exitRequestPending = false;
    if (response === 1) { isQuitting = true; app.quit(); }
  } finally {
    exitDialogOpen = false;
  }
}

ipcMain.on('app:exit-shown', () => clearTimeout(exitShownTimer));

ipcMain.on('app:exit-response', (_event, response) => {
  if (!exitRequestPending) return;
  exitRequestPending = false;
  clearTimeout(exitShownTimer);
  if (response === 'cancel') return;
  if (response === 'confirm') {
    isQuitting = true;
    app.quit();
  }
});
ipcMain.handle('pos:setFullScreen', (_e, v) => {
  const win = BrowserWindow.getFocusedWindow();
  if (win) win.setFullScreen(Boolean(v));
  return { ok: true };
});
ipcMain.handle('get-logs', (_e, n = 100) => {
  try {
    const today   = new Date().toISOString().slice(0, 10);
    const logFile = path.join(LOG_DIR, `electron-${today}.log`);
    if (!fs.existsSync(logFile)) return [];
    return fs.readFileSync(logFile, 'utf-8').split('\n').filter(Boolean).slice(-n);
  } catch { return []; }
});

// ── فحص هل الخادم يعمل بالفعل (مثلاً Windows Service) ────────────────────────
function checkServerRunning() {
  return new Promise(resolve => {
    http.get(`${SERVER_URL}/api/health`, res => {
      resolve(res.statusCode === 200);
    }).on('error', () => resolve(false));
  });
}

// ── دورة حياة التطبيق ─────────────────────────────────────────────────────────
app.whenReady().then(async () => {
  writeLog('INFO', `OneSoft ERP v${app.getVersion()} starting`);
  writeLog('INFO', `config: ${CONFIG_PATH}`);
  writeLog('INFO', `server: ${SERVER_DIST}`);

  // 1. إنشاء Splash
  createSplash();

  // 2. تشغيل الخادم — فقط إذا لم يكن يعمل بالفعل كـ Windows Service
  const alreadyRunning = await checkServerRunning();
  if (alreadyRunning) {
    writeLog('INFO', 'Windows Service is already running — skipping startServer()');
    serverReady = true;
  } else {
    startServer();
  }

  // 3. انتظار الجاهزية
  try {
    await waitForServer(45000);
    serverReady = true;
    writeLog('INFO', 'server is ready');

    // 4a. جلب إعدادات الهوية لتطبيق fullscreen_on_start و remember_window_size
    try {
      brandingSettings = await fetchBrandingSettings();
      writeLog('INFO', `branding: transition=${brandingSettings.opening_transition} fullscreen=${brandingSettings.fullscreen_on_start} rememberSize=${brandingSettings.remember_window_size}`);
    } catch (e) {
      writeLog('WARN', `fetchBrandingSettings failed: ${e.message}`);
      brandingSettings = {};
    }

    // 4b. إغلاق Splash وفتح نافذة Electron الرئيسية (بدل المتصفح الخارجي)
    if (splashWin && !splashWin.isDestroyed()) {
      setTimeout(() => {
        try { splashWin.close(); } catch {}
        splashWin = null;
      }, 800);
    }

    createMainWindow();

  } catch (err) {
    writeLog('ERROR', `server failed to start: ${err.message}`);
    if (splashWin && !splashWin.isDestroyed()) {
      splashWin.webContents.send('splash:progress', { pct: 0, msg: '❌ فشل تشغيل الخادم. تحقق من السجلات.' });
    }
    dialog.showErrorBox(
      'فشل تشغيل OneSoft ERP',
      `لم يستطع الخادم البدء خلال المهلة المحددة.\n\nتحقق من:\n• قاعدة البيانات تعمل\n• المنفذ ${cfg.port} غير مستخدم\n\nالسجلات: ${LOG_DIR}`
    );
  }

  // 5. إنشاء Tray
  createTray();

  // 6. فحص التحديثات (مستقبلاً)
  // autoUpdater.checkForUpdatesAndNotify();
});

app.on('window-all-closed', () => {
  // نبقى في الـ Tray بعد إغلاق النوافذ
});

app.on('before-quit', () => {
  isQuitting = true;
  writeLog('INFO', 'app quitting');
  // حفظ حجم النافذة قبل الإغلاق (remember_window_size)
  if (mainWin && !mainWin.isDestroyed() && brandingSettings?.remember_window_size !== false) {
    saveWindowState(mainWin);
  }
  stopServer();
});

app.on('will-quit', () => {
  stopServer();
});
