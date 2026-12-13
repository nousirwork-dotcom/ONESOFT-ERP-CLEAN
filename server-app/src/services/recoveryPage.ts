import type { Express, Request, Response } from 'express';

/**
 * The recovery page: when the server cannot open its database, it still listens
 * so this page can bring it back from a healthy backup («استعادة البيانات
 * بمساعدة نسخة احتياطية سليمة»). Only from the server machine itself, and only
 * while startup has failed; otherwise the routes answer as if they did not exist.
 */
export function mountRecoveryPage(app: Express, failed: () => boolean) {
  const local = (req: Request) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(String(req.socket.remoteAddress));
  const open = (req: Request, res: Response) => {
    if (failed() && local(req)) return true;
    res.status(404).send('Not found');
    return false;
  };

  app.get('/recovery', (req, res) => {
    if (!open(req, res)) return;
    res.type('html').send(PAGE);
  });
  app.get('/api/recovery/backups', async (req, res) => {
    if (!open(req, res)) return;
    try {
      const { listBackups } = await import('./backups.js');
      res.json({ backups: listBackups() });
    } catch (error) {
      res.status(500).json({ error: (error as Error).message });
    }
  });
  app.post('/api/recovery/run', async (req, res) => {
    if (!open(req, res)) return;
    try {
      const { recoverFrom, restartSoon } = await import('./backups.js');
      const result = await recoverFrom(String(req.body?.name ?? ''), null);
      res.json({ ok: true, database: result.database });
      restartSoon();
    } catch (error) {
      res.status(500).json({ error: (error as Error).message });
    }
  });
}

const PAGE = `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>OneSoft — استرجاع قاعدة البيانات</title>
<style>
body{font-family:Tahoma,Arial,sans-serif;background:#f3f1f6;margin:0;color:#222}
.wrap{max-width:860px;margin:40px auto;background:#fff;border:1px solid #ddd5e2;border-radius:12px;padding:24px}
h1{font-size:20px;margin:0 0 6px}p{color:#555;font-size:14px;line-height:1.8}
table{width:100%;border-collapse:collapse;font-size:13px;margin-top:12px}th,td{padding:8px;border-bottom:1px solid #eee;text-align:right}
th{background:#f1ecf4;color:#555}button{background:#406b93;color:#fff;border:0;border-radius:6px;padding:6px 14px;cursor:pointer}
button:disabled{opacity:.5}.msg{margin-top:14px;padding:10px;border-radius:8px;font-size:14px}.ok{background:#e0f3e7;color:#1a6b3c}.err{background:#fde4e1;color:#9b2c22}
</style></head><body><div class="wrap">
<h1>تعذّر فتح قاعدة البيانات</h1>
<p>لم يستطع البرنامج فتح قاعدة بياناته. يمكن تشغيله من نسخة احتياطية سليمة: تُستعاد النسخة في قاعدة جديدة، ويُتحقق منها، ثم يُعاد تشغيل البرنامج عليها. القاعدة الحالية لا تُمس وتبقى كما هي.</p>
<p>اختر أحدث نسخة سليمة. هذه الصفحة لا تعمل إلا من جهاز السيرفر نفسه.</p>
<table><thead><tr><th>النسخة</th><th>التاريخ</th><th>الحجم</th><th></th></tr></thead><tbody id="rows"><tr><td colspan="4">جاري التحميل...</td></tr></tbody></table>
<div id="msg"></div>
</div>
<script>
const size = (b) => b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : (b / 1024).toFixed(0) + ' KB';
const msg = (text, ok) => { const m = document.getElementById('msg'); m.className = 'msg ' + (ok ? 'ok' : 'err'); m.textContent = text; };
async function load() {
  const r = await fetch('/api/recovery/backups'); const j = await r.json();
  const rows = document.getElementById('rows');
  if (!j.backups || !j.backups.length) { rows.innerHTML = '<tr><td colspan="4">لا توجد نسخ احتياطية في مجلد النسخ.</td></tr>'; return; }
  rows.innerHTML = '';
  for (const b of j.backups) {
    const tr = document.createElement('tr');
    tr.innerHTML = '<td dir="ltr" style="font-family:monospace"></td><td></td><td></td><td><button>تشغيل من هذه النسخة</button></td>';
    tr.children[0].textContent = b.name; tr.children[1].textContent = new Date(b.mtime).toLocaleString('en-GB'); tr.children[2].textContent = size(b.size);
    tr.querySelector('button').onclick = () => run(b.name);
    rows.appendChild(tr);
  }
}
async function run(name) {
  if (!confirm('تشغيل البرنامج من النسخة ' + name + '؟')) return;
  document.querySelectorAll('button').forEach((b) => b.disabled = true);
  msg('جاري الاستعادة والتحقق... قد يستغرق ذلك دقائق.', true);
  const r = await fetch('/api/recovery/run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
  const j = await r.json();
  if (!r.ok) { msg('فشلت الاستعادة: ' + j.error, false); document.querySelectorAll('button').forEach((b) => b.disabled = false); return; }
  msg('تمت الاستعادة في القاعدة ' + j.database + '. يُعاد تشغيل البرنامج الآن؛ افتحه بعد دقيقة.', true);
}
load();
</script></body></html>`;
