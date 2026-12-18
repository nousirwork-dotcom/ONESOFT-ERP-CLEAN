'use strict';
/**
 * What the page asks of the computer: printing without a dialog, the cash
 * drawer, the customer's screen and full screen. Both desktop programs use it:
 * this folder's, for development, and the installed one (installer/electron).
 */
const { app, BrowserWindow, ipcMain, nativeImage, screen, shell } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseNetworkPrinter, drawPage, sendToPrinter } = require('./networkPrint');
const { sendRaw, sendRawFast, warmRaw, stopRaw } = require('./rawPrint');
const { textReceipt, textReceiptPreview, codePageSample } = require('./textReceipt');

/** The cashier's own program: this one started from its desktop icon, in a window and a sign-in of its own. */
const isPos = process.argv.includes('--pos');
// Its print key is the computer's, from the main program's folder.
const home = app.getPath('userData');
/** Called before anything else. One cashier window; opening it again shows it. */
function startAsPos(getWindow) {
  if (!isPos) return;
  app.setPath('userData', `${home}-pos`); app.setAppUserModelId('com.onesoft.erp.pos');
  if (!app.requestSingleInstanceLock()) { app.exit(0); return; }
  app.on('second-instance', () => { const win = getWindow(); if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
}

/** `posIcon` is a file on the disk, and `posArgs` what the icon starts this program with. `getWindow` answers the program's window; only its page is listened to. */
function registerDesk({ getWindow, log, posIcon, posArgs = [] }) {
  // ── الطباعة المباشرة على طابعات ويندوز (مركز الطباعة) ──
  const fromMainWindow = (event) => { const win = getWindow(); return !!win && !win.isDestroyed() && event.sender === win.webContents; };
  // هوية الجهاز في مركز الطباعة: ملف ثابت، لأن توجيهات الطابعات مربوطة بها
  let printKey = '';
  // One key for the computer, whichever copy of the program asks (installed, development,
  // another version): each with its own key, the computer showed twice, and a printer chosen
  // on the copy not running waited for it. The program's own older key is kept, so its
  // printers and their rules stay.
  const sharedKey = path.join(app.getPath('appData'), 'OneSoft', 'print-device.txt');
  const readKey = (file) => { try { const key = fs.readFileSync(file, 'utf8').trim(); return /^[0-9a-f-]{36}$/.test(key) ? key : ''; } catch { return ''; } };
  ipcMain.on('print:key', (event) => {
    if (!printKey) {
      printKey = readKey(sharedKey) || readKey(path.join(home, 'print-device.txt')) || require('crypto').randomUUID();
      if (readKey(sharedKey) !== printKey) {
        try { fs.mkdirSync(path.dirname(sharedKey), { recursive: true }); fs.writeFileSync(sharedKey, printKey, 'utf8'); } catch (err) { log('ERROR', `print key: ${err.message}`); }
      }
    }
    event.returnValue = printKey;
  });
  ipcMain.handle('print:printers', async (event) => {
    if (!fromMainWindow(event)) return { computer: '', printers: [] };
    const printers = await getWindow().webContents.getPrintersAsync();
    return { computer: os.hostname(), printers: printers.map((p) => p.name), standard: printers.find((p) => p.isDefault)?.name || '' };
  });
  // Jobs wait in a queue each: a picture's page is drawn in the one hidden window, so pictures go one at a time;
  // a receipt in the printer's letters, the drawer and the code page sample need no window, and each printer has its own
  // queue for them — a kitchen printer that stopped no longer holds the cashier's receipts.
  const queues = new Map();
  const PRINT_LIMIT = 75000;
  // The text receipt drawn from the bytes it prints, for the screen's preview.
  ipcMain.handle('print:textPreview', (event, receipt, codePage) => {
    if (!fromMainWindow(event) || typeof receipt !== 'object' || !receipt) return '';
    try { return textReceiptPreview(receipt, { codePage: Number(codePage) || 22 }); } catch (err) { log('WARN', `text preview: ${err.message}`); return ''; }
  });
  ipcMain.handle('print:html', (event, job) => {
    if (!fromMainWindow(event) || typeof job?.html !== 'string' || typeof job.printer !== 'string') return { error: 'طلب طباعة غير صحيح' };
    const key = /<!--onesoft:(text |codepages|drawer)/.test(job.html) ? `printer:${job.printer}` : 'window';
    const printing = queues.get(key) ?? Promise.resolve();
    // واحدة واحدة، بترتيب الطلب
    // A page the printer or Windows never answers for must not keep every page after it waiting.
    const result = printing.then(() => new Promise((resolve) => {
      const timer = setTimeout(() => {
        log('WARN', `print to ${job.printer} gave no answer in ${PRINT_LIMIT / 1000}s`);
        if (key === 'window' && printWin && !printWin.isDestroyed()) printWin.destroy();
        resolve({ error: 'الطابعة لم ترد، تأكد أنها متصلة وتعمل' });
      }, PRINT_LIMIT);
      printHtml(job).then((done) => { clearTimeout(timer); resolve(done); }, (err) => { clearTimeout(timer); resolve({ error: err.message }); });
    }));
    queues.set(key, result);
    return result;
  });
  // نبضة فتح درج النقدية المتصل بطابعة الإيصالات
  const DRAWER = Buffer.from([0x1b, 0x70, 0, 25, 250]);
  const PAPERS = { A3: [297, 420], A4: [210, 297], A5: [148, 210], Letter: [215.9, 279.4] };
  // One hidden window draws every page, made once: a new one for each receipt cost most of a second.
  // Jobs come one at a time (`printing`), and it closes with the program's window.
  // The helper that sends a receipt straight to a USB printer, started now so the first one is quick.
  warmRaw(); app.on('will-quit', stopRaw);
  let printWin = null;
  const printWindow = () => {
    if (printWin && !printWin.isDestroyed()) return printWin;
    // A hidden window is not drawn again by Chromium unless told not to throttle it: the second receipt waited for a frame that never came.
    printWin = new BrowserWindow({ show: false, paintWhenInitiallyHidden: true, width: 900, height: 1200, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
    printWin.on('closed', () => { printWin = null; });
    const main = getWindow(); if (main && !main.isDestroyed()) main.once('closed', () => { if (printWin && !printWin.isDestroyed()) printWin.destroy(); });
    return printWin;
  };
  /** The promise's answer, or `fallback` once `ms` passed without one. */
  const within = (ms, fallback, promise) => Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(fallback), ms))]);
  // Windows is slow to list its printers: the list is kept a minute.
  let known = { at: 0, names: new Set() };
  const hasPrinter = async (name) => {
    if (Date.now() - known.at > 60000 || !known.names.has(name)) known = { at: Date.now(), names: new Set((await getWindow().webContents.getPrintersAsync()).map((p) => p.name)) };
    return known.names.has(name);
  };
  // Made while the cashier works, so the first receipt finds it ready.
  setTimeout(() => { try { printWindow(); } catch { /* the first page makes it */ } }, 5000);
  async function printHtml({ html, printer, copies }) {
    const started = Date.now();
    const network = parseNetworkPrinter(printer);
    if (!network && printer.startsWith('IP ')) return { error: 'عنوان الطابعة غير صحيح' };
    if (!network && !(await hasPrinter(printer))) return { error: 'الطابعة غير موجودة في ويندوز على هذا الجهاز' };
    if (html.includes('<!--onesoft:drawer-->')) return { error: network ? await sendToPrinter(network, DRAWER) : await sendRaw(printer, DRAWER) };
    // A receipt in the printer's own letters: no page to draw, a few hundred bytes to send.
    const asText = /<!--onesoft:text (\d{1,3}) ([A-Za-z0-9+/=]+)-->/.exec(html);
    if (asText || html.includes('<!--onesoft:codepages-->')) {
      const one = asText ? textReceipt(JSON.parse(Buffer.from(asText[2], 'base64').toString('utf8')), { codePage: Number(asText[1]) }) : codePageSample();
      const times = Math.min(Math.max(Number(copies) || 1, 1), 20); const bytes = Buffer.concat(Array.from({ length: times }, () => one));
      const error = network ? await sendToPrinter(network, bytes) : await sendRawFast(printer, bytes);
      log(error ? 'WARN' : 'INFO', `print to ${printer}: ${error || 'sent as text'} (${Date.now() - started} ms)`); return { error };
    }
    const file = path.join(app.getPath('temp'), `onesoft-print-${require('crypto').randomUUID()}.html`);
    const win = printWindow(); let broken = true;
    try {
      // الصفحة ترسم ما تحمله فقط: بلا سكربتات ولا شبكة
      const closed = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'">`;
      fs.writeFileSync(file, `<!doctype html><meta charset="utf-8">${closed}${html.replace(/^\s*<!doctype[^>]*>/i, '')}`, 'utf8');
      await win.loadFile(file);
      if (network) {
        // طابعة واحدة لا توقف بقية الطلبات
        const page = await Promise.race([drawPage(win, nativeImage, network.paper), new Promise((_, reject) => setTimeout(() => reject(new Error('تعذر تجهيز الصفحة للطباعة')), 30000))]);
        const times = Math.min(Math.max(Number(copies) || 1, 1), 20);
        broken = false; return { error: await sendToPrinter(network, Buffer.concat(Array.from({ length: times }, () => page))) };
      }
      // Its fonts and pictures first: a QR code not yet drawn has no height.
      log('INFO', `print to ${printer}: page loaded (${Date.now() - started} ms)`);
      // A font or picture that never settles must not hold the page: it is measured as it stands.
      const height = await within(10000, 0, win.webContents.executeJavaScript('Promise.all([document.fonts.ready, ...[...document.images].map((i) => (i.complete ? 0 : i.decode().catch(() => 0)))]).then(() => Math.max(...[...document.body.children].map((e) => e.getBoundingClientRect().bottom), 0) + scrollY)'));
      const [, size = ''] = /@page\s*\{[^}]*?size:\s*([^;}]+)/.exec(html) || [];
      const landscape = /landscape/.test(size);
      const numbers = [...size.matchAll(/([\d.]+)mm/g)].map((m) => Number(m[1]));
      const named = Object.keys(PAPERS).find((name) => new RegExp(`\\b${name}\\b`, 'i').test(size) || (numbers.length === 2 && PAPERS[name].every((side) => numbers.some((n) => Math.abs(n - side) < 1))));
      const roll = !named && numbers[0] > 0 && numbers[0] <= 120;
      // A receipt on a roll goes to the printer as a picture in its own commands (ESC/POS), past the
      // Windows driver: the driver took two seconds and more before the paper moved. If that fails,
      // the driver prints it as before.
      if (roll) {
        try {
          const page = await within(20000, null, drawPage(win, nativeImage, numbers[0] <= 60 ? 58 : 80));
          if (!page) { try { win.webContents.debugger.detach(); } catch { /* not attached */ } throw new Error('drawing the page took too long'); }
          const times = Math.min(Math.max(Number(copies) || 1, 1), 20);
          const error = await sendRawFast(printer, Buffer.concat(Array.from({ length: times }, () => page)));
          if (!error) { broken = false; log('INFO', `print to ${printer}: sent as ESC/POS (${Date.now() - started} ms)`); return { error: '' }; }
          log('WARN', `fast print to ${printer}: ${error}`);
        } catch (err) { log('WARN', `fast print to ${printer}: ${err.message}`); }
      }
      const options = { silent: true, printBackground: true, deviceName: printer, copies: Math.min(Math.max(Number(copies) || 1, 1), 20) };
      if (named) Object.assign(options, { pageSize: named, landscape: landscape || (numbers.length === 2 && numbers[0] > numbers[1]) });
      // ورق الرول بطول الإيصال نفسه
      else if (roll) options.pageSize = { width: Math.round(numbers[0] * 1000), height: Math.round(Math.max(50, height * 25.4 / 96 + 8) * 1000) };
      log('INFO', `print to ${printer}: through the Windows driver`);
      const done = await new Promise((resolve) => win.webContents.print(options, (ok, reason) => resolve({ error: ok ? '' : `ويندوز رفض الطباعة: ${reason}` })));
      broken = false; log(done.error ? 'WARN' : 'INFO', `print to ${printer}: ${done.error || 'done'} (${Date.now() - started} ms)`); return done;
    } finally {
      // Kept for the next page, unless it failed half way.
      if (broken && !win.isDestroyed()) win.destroy();
      fs.rm(file, { force: true }, () => {});
    }
  }
  // ── شاشة العميل: على الشاشة الثانية إن وجدت، وإلا نافذة عادية ──
  let displayWin = null;
  const closeDisplay = () => { if (displayWin && !displayWin.isDestroyed()) displayWin.destroy(); displayWin = null; };
  ipcMain.handle('display:close', (event) => { if (fromMainWindow(event)) closeDisplay(); });
  ipcMain.handle('display:open', async (event) => {
    if (!fromMainWindow(event)) return { second: false };
    const mainWin = getWindow(); const here = screen.getDisplayMatching(mainWin.getBounds()); const other = screen.getAllDisplays().find((d) => d.id !== here.id);
    if (!displayWin || displayWin.isDestroyed()) {
      displayWin = new BrowserWindow({ ...(other ? other.bounds : { width: 900, height: 600 }), fullscreen: !!other, autoHideMenuBar: true, title: 'شاشة العميل', webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
      displayWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); displayWin.webContents.on('will-navigate', (e) => e.preventDefault());
      mainWin.once('closed', closeDisplay);
      await displayWin.loadURL(new URL('/customer-display', mainWin.webContents.getURL()).href).catch((err) => log('ERROR', `customer display: ${err.message}`));
      if (!mainWin.isDestroyed()) mainWin.focus();
    }
    return { second: !!other };
  });
  // ── أيقونة الكاشير على سطح المكتب ──
  ipcMain.handle('pos:install', (event) => {
    if (!fromMainWindow(event)) return { ok: false };
    const file = path.join(app.getPath('desktop'), 'كاشير OneSoft.lnk');
    const ok = shell.writeShortcutLink(file, fs.existsSync(file) ? 'replace' : 'create', { target: process.execPath, args: [...posArgs, '--pos'].join(' '), cwd: path.dirname(process.execPath), icon: posIcon, iconIndex: 0, description: 'نقطة البيع', appUserModelId: 'com.onesoft.erp.pos' });
    if (!ok) log('ERROR', 'pos shortcut was not written');
    return { ok };
  });
  ipcMain.handle('pos:setFullScreen', (_e, v) => {
    if (fromMainWindow(_e)) getWindow().setFullScreen(Boolean(v));
    return { ok: true };
  });
}

/** Tells the page when its window enters or leaves full screen. */
function watchFullScreen(win) {
  for (const [event, on] of [['enter-full-screen', true], ['leave-full-screen', false]]) win.on(event, () => { if (!win.isDestroyed()) win.webContents.send('pos:fullscreenChanged', on); });
}

module.exports = { registerDesk, watchFullScreen, startAsPos, isPos };
