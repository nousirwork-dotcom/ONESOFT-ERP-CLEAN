import crypto from 'node:crypto';
import { TRPCError } from '@trpc/server';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { protectedProcedure, router } from '../trpc.js';
import { db } from '../db.js';
import { withFonts } from '../print/library.js';
import { desktopHash, hashOf, takeJobs, tidyJobs } from '../services/printCenter.js';
import { pdfOf } from '../services/pdf.js';

const id = z.number().int().positive();
const key = z.string().uuid();
const windowsName = z.string().trim().min(1, 'أدخل اسم الطابعة').max(300);
/** A thermal printer by its address: "IP 192.168.1.50:9100", or with " 58mm". The desktop program prints to it. */
const NETWORK = /^IP (\d{1,3}(?:\.\d{1,3}){3}):91\d\d( 58mm)?$/; const LOCAL = /^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/;
const bad = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message });
async function checkPrinter(orgId: number, deviceId: number, name: string, forKind?: string) {
  if (!name.startsWith('IP ')) return;
  const ip = NETWORK.exec(name)?.[1];
  if (!ip || ip.split('.').some((part) => Number(part) > 255)) throw bad('عنوان الطابعة غير صحيح. اكتبه بهذا الشكل 192.168.1.50 والمنفذ 9100.');
  if (!LOCAL.test(ip)) throw bad('يجب أن تكون الطابعة على الشبكة الداخلية');
  if (forKind && forKind !== 'receipt' && forKind !== 'kitchen') throw bad('الطابعة المضافة بعنوان IP تطبع الإيصالات وتذاكر المطبخ فقط');
  const { rows } = await db.execute(sql`SELECT 1 FROM print_devices WHERE id = ${deviceId} AND org_id = ${orgId} AND kind = 'desktop'`);
  if (!rows.length) throw bad('الطباعة بعنوان IP متاحة من أجهزة برنامج سطح المكتب');
}
const PRINT_KINDS = { document: 'كل المستندات A4', receipt: 'إيصال 80 مم', kitchen: 'تذاكر المطبخ', sales: 'المبيعات', purchases: 'المشتريات', accounts: 'السندات والقيود والكشوف', stock: 'المخزون' } as const;
type Kind = keyof typeof PRINT_KINDS;
const kind = z.enum(Object.keys(PRINT_KINDS) as [Kind, ...Kind[]]);
const rule = z.object({ kind, branchId: id.nullable(), /** The computer printed from; null is any. */ deviceId: id.nullable(), /** The printer's computer. */ onDevice: id, windowsName, copies: z.number().int().min(1, 'عدد النسخ من 1 إلى 20').max(20, 'عدد النسخ من 1 إلى 20'), preview: z.boolean() });
const missing = (message: string) => new TRPCError({ code: 'NOT_FOUND', message });
const ONLINE = sql`d.last_seen > now() - interval '2 minutes'`;

export const printCenterRouter = router({
  overview: protectedProcedure.query(async ({ ctx }) => {
    const { orgId } = ctx.user;
    const { rows: devices } = await db.execute(sql`SELECT d.id, d.kind, d.name, d.windows_printers, ${ONLINE} AS online, to_char(d.last_seen AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD HH24:MI') AS seen, ARRAY(SELECT p.windows_name::text FROM print_printers p WHERE p.device_id = d.id ORDER BY p.windows_name) AS added FROM print_devices d WHERE d.org_id = ${orgId} ORDER BY d.name, d.id`);
    const { rows: rules } = await db.execute(sql`SELECT r.kind, r.branch_id, r.device_id, p.device_id AS on_device, p.windows_name, r.copies, r.preview FROM print_rules r JOIN print_printers p ON p.id = r.printer_id WHERE r.org_id = ${orgId} ORDER BY r.id`);
    return {
      kinds: PRINT_KINDS,
      devices: devices.map((d) => ({ id: Number(d.id), kind: d.kind as 'desktop' | 'hub', name: String(d.name), online: Boolean(d.online), seen: String(d.seen), printers: [...new Set([...(d.kind === 'desktop' ? d.windows_printers as string[] : []), ...(d.added as string[])])] })),
      rules: rules.map((r) => ({ kind: r.kind as Kind, branchId: r.branch_id as number | null, deviceId: r.device_id as number | null, onDevice: Number(r.on_device), windowsName: String(r.windows_name), copies: Number(r.copies), preview: Boolean(r.preview) })),
    };
  }),
  saveRules: protectedProcedure.input(z.array(rule).max(200)).mutation(async ({ ctx, input }) => {
    const { orgId } = ctx.user;
    if (new Set(input.map((r) => `${r.kind}/${r.branchId}/${r.deviceId}`)).size !== input.length) throw new TRPCError({ code: 'BAD_REQUEST', message: 'يوجد توجيه مكرر لنفس المستند والفرع والجهاز.' });
    const own = async (table: 'warehouses' | 'print_devices', ids: Array<number | null>) => {
      const asked = [...new Set(ids.filter((one) => one !== null))];
      const { rows } = await db.execute(sql`SELECT id FROM ${sql.identifier(table)} WHERE org_id = ${orgId} AND id = ANY(${`{${asked.join(',')}}`}::int[])`);
      if (rows.length !== asked.length) throw missing('الفرع أو الجهاز غير موجود. حدّث الصفحة.');
    };
    await own('warehouses', input.map((r) => r.branchId)); await own('print_devices', input.flatMap((r) => [r.deviceId, r.onDevice]));
    for (const r of input) await checkPrinter(orgId, r.onDevice, r.windowsName, r.kind);
    await db.transaction(async (tx) => {
      await tx.execute(sql`DELETE FROM print_rules WHERE org_id = ${orgId}`);
      for (const r of input) {
        const { rows: [printer] } = await tx.execute(sql`INSERT INTO print_printers (org_id, device_id, windows_name) VALUES (${orgId}, ${r.onDevice}, ${r.windowsName}) ON CONFLICT (device_id, windows_name) DO UPDATE SET windows_name = EXCLUDED.windows_name RETURNING id`);
        await tx.execute(sql`INSERT INTO print_rules (org_id, kind, branch_id, device_id, printer_id, copies, preview) VALUES (${orgId}, ${r.kind}, ${r.branchId}, ${r.deviceId}, ${printer.id}, ${r.copies}, ${r.preview})`);
      }
    });
    return { success: true };
  }),

  /** One branch's printer for receipts or kitchen tickets; null leaves it to the general rule. The other rules stay. */
  setRule: protectedProcedure.input(z.object({ kind: z.enum(['receipt', 'kitchen']), branchId: id, printer: z.object({ onDevice: id, windowsName }).nullable() })).mutation(async ({ ctx, input }) => {
    const { orgId } = ctx.user; const { kind: what, branchId, printer } = input;
    const { rows: own } = await db.execute(sql`SELECT 1 FROM warehouses WHERE id = ${branchId} AND org_id = ${orgId}`); if (!own.length) throw missing('الفرع غير موجود');
    if (printer) { const { rows } = await db.execute(sql`SELECT 1 FROM print_devices WHERE id = ${printer.onDevice} AND org_id = ${orgId}`); if (!rows.length) throw missing('الجهاز غير موجود'); await checkPrinter(orgId, printer.onDevice, printer.windowsName, what); }
    await db.transaction(async (tx) => {
      const { rows: [old] } = await tx.execute(sql`DELETE FROM print_rules WHERE org_id = ${orgId} AND kind = ${what} AND branch_id = ${branchId} AND device_id IS NULL RETURNING copies, preview`);
      if (!printer) return;
      const { rows: [made] } = await tx.execute(sql`INSERT INTO print_printers (org_id, device_id, windows_name) VALUES (${orgId}, ${printer.onDevice}, ${printer.windowsName}) ON CONFLICT (device_id, windows_name) DO UPDATE SET windows_name = EXCLUDED.windows_name RETURNING id`);
      await tx.execute(sql`INSERT INTO print_rules (org_id, kind, branch_id, device_id, printer_id, copies, preview) VALUES (${orgId}, ${what}, ${branchId}, NULL, ${made.id}, ${old?.copies ?? 1}, ${old?.preview ?? false})`);
    });
    return { success: true };
  }),

  /** Shown once; DeviceHub trades it for a key of its own. */
  pairingCode: protectedProcedure.mutation(async ({ ctx }) => {
    const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; const part = () => Array.from({ length: 4 }, () => letters[crypto.randomInt(letters.length)]).join(''); const code = `${part()}-${part()}`;
    await db.execute(sql`DELETE FROM print_pairing_codes WHERE expires_at < now()`);
    await db.execute(sql`INSERT INTO print_pairing_codes (code_hash, org_id, expires_at) VALUES (${hashOf(code)}, ${ctx.user.orgId}, now() + interval '15 minutes')`);
    return { code };
  }),
  addPrinter: protectedProcedure.input(z.object({ deviceId: id, windowsName })).mutation(async ({ ctx, input }) => {
    await checkPrinter(ctx.user.orgId, input.deviceId, input.windowsName);
    const { rows } = await db.execute(sql`INSERT INTO print_printers (org_id, device_id, windows_name) SELECT org_id, id, ${input.windowsName} FROM print_devices WHERE id = ${input.deviceId} AND org_id = ${ctx.user.orgId} ON CONFLICT (device_id, windows_name) DO UPDATE SET windows_name = EXCLUDED.windows_name RETURNING id, (SELECT ${ONLINE} FROM print_devices d WHERE d.id = device_id) AS online`);
    if (!rows.length) throw missing('الجهاز غير موجود');
    return { printerId: Number(rows[0].id), online: Boolean(rows[0].online) };
  }),
  removePrinter: protectedProcedure.input(z.object({ deviceId: id, windowsName })).mutation(async ({ ctx, input }) => {
    await db.execute(sql`DELETE FROM print_printers WHERE org_id = ${ctx.user.orgId} AND device_id = ${input.deviceId} AND windows_name = ${input.windowsName}`);
    return { success: true };
  }),
  removeDevice: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    await db.execute(sql`DELETE FROM print_devices WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`);
    return { success: true };
  }),

  jobs: protectedProcedure.query(async ({ ctx }) => {
    await tidyJobs(ctx.user.orgId);
    const { rows } = await db.execute(sql`SELECT j.id, j.name, j.printer_name, j.copies, j.status, j.error, d.name AS device, u.name AS by, to_char(j.created_at AT TIME ZONE 'Asia/Riyadh', 'YYYY-MM-DD HH24:MI') AS at, j.printer_id IS NOT NULL AND (j.html IS NOT NULL OR j.pdf IS NOT NULL) AS again
      FROM print_jobs j LEFT JOIN print_devices d ON d.id = j.device_id LEFT JOIN users u ON u.id = j.created_by WHERE j.org_id = ${ctx.user.orgId} ORDER BY j.id DESC LIMIT 200`);
    return rows.map((j) => ({ id: Number(j.id), name: String(j.name), printer: String(j.printer_name), copies: Number(j.copies), status: String(j.status), error: String(j.error), device: String(j.device ?? ''), by: String(j.by ?? ''), at: String(j.at), again: Boolean(j.again) }));
  }),
  reprint: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    const { rows } = await db.execute(sql`INSERT INTO print_jobs (org_id, uuid, printer_id, device_id, printer_name, name, html, pdf, copies, created_by)
      SELECT j.org_id, gen_random_uuid(), p.id, p.device_id, p.windows_name, j.name, j.html, j.pdf, j.copies, ${ctx.user.id} FROM print_jobs j JOIN print_printers p ON p.id = j.printer_id WHERE j.id = ${input.id} AND j.org_id = ${ctx.user.orgId} AND (j.html IS NOT NULL OR j.pdf IS NOT NULL) RETURNING id`);
    if (!rows.length) throw missing('لم تعد نسخة المستند متاحة لإعادة الطباعة. اطبعه من شاشته.');
    return { success: true };
  }),
  cancel: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    const { rows } = await db.execute(sql`UPDATE print_jobs SET status = 'cancelled', updated_at = now() WHERE id = ${input.id} AND org_id = ${ctx.user.orgId} AND status = 'queued' RETURNING id`);
    if (!rows.length) throw new TRPCError({ code: 'CONFLICT', message: 'استلمت الطابعة المستند بالفعل' });
    return { success: true };
  }),

  // ── For whoever prints ──
  /** Where this goes: what is set for this computer first, then for the branch, then for the kind of document. null: the usual print dialog. */
  route: protectedProcedure.input(z.object({ kind, branchId: id.nullable().default(null), /** In place of the branch. */ saleId: id.optional(), key: key.optional(), deviceId: id.optional() })).query(async ({ ctx, input }) => {
    const { orgId } = ctx.user; const general = input.kind === 'receipt' || input.kind === 'kitchen' ? input.kind : 'document';
    const me = input.key ? sql`(SELECT id FROM print_devices WHERE key_hash = ${desktopHash(orgId, input.key)})` : sql`${input.deviceId ?? null}::int`;
    const branch = input.saleId ? sql`(SELECT warehouse_id FROM sales_invoices WHERE id = ${input.saleId} AND org_id = ${orgId})` : sql`${input.branchId}::int`;
    const { rows: [r] } = await db.execute(sql`SELECT p.id, p.windows_name, d.name AS device, r.copies, r.preview, ${ONLINE} AS online FROM print_rules r JOIN print_printers p ON p.id = r.printer_id JOIN print_devices d ON d.id = p.device_id
      WHERE r.org_id = ${orgId} AND r.kind IN (${input.kind}, ${general}) AND (r.device_id IS NULL OR r.device_id = ${me}) AND (r.branch_id IS NULL OR r.branch_id = ${branch})
      ORDER BY r.device_id IS NULL, r.branch_id IS NULL, r.kind <> ${input.kind}, r.id LIMIT 1`);
    return r ? { printerId: Number(r.id), printer: String(r.windows_name), device: String(r.device), copies: Number(r.copies), preview: Boolean(r.preview), online: Boolean(r.online) } : null;
  }),
  /** With `html` back, the printer is on the desktop that asks: it prints now and reports. */
  submit: protectedProcedure.input(z.object({ uuid: z.string().uuid(), printerId: id, html: z.string().min(1).max(9_000_000, 'حجم المستند أكبر من الحد المسموح للطباعة'), name: z.string().trim().max(200).default(''), copies: z.number().int().min(1).max(20).default(1), key: key.optional(), /** Printed already by the desktop that tells it: only its record. */ done: z.object({ error: z.string().max(500).default('') }).optional() })).mutation(async ({ ctx, input }) => {
    const { orgId } = ctx.user;
    const { rows: [p] } = await db.execute(sql`SELECT p.id, p.windows_name, d.id AS device_id, d.kind, d.key_hash FROM print_printers p JOIN print_devices d ON d.id = p.device_id WHERE p.org_id = ${orgId} AND p.id = ${input.printerId}`);
    if (!p) throw missing('الطابعة غير مضافة في مركز الطباعة');
    if (p.kind === 'hub' && input.html.includes('<!--onesoft:drawer-->')) throw bad('فتح الدرج متاح من طابعات أجهزة برنامج سطح المكتب');
    await tidyJobs(orgId);
    const here = p.kind === 'desktop' && !!input.key && p.key_hash === desktopHash(orgId, input.key);
    const pdf = p.kind === 'hub' ? await pdfOf(withFonts(input.html)) : null;
    // The same request again, after a lost answer, is the same job.
    const { rows } = await db.execute(sql`INSERT INTO print_jobs (org_id, uuid, printer_id, device_id, printer_name, name, html, pdf, copies, status, authorized, created_by)
      VALUES (${orgId}, ${input.uuid}, ${p.id}, ${p.device_id}, ${p.windows_name}, ${input.name || 'مستند'}, ${pdf ? null : input.html}, ${pdf}, ${input.copies}, ${input.done && here ? (input.done.error ? 'failed' : 'sent') : here ? 'sending' : 'queued'}, ${here}, ${ctx.user.id}) ON CONFLICT (uuid) DO NOTHING RETURNING id`);
    if (input.done && here) { if (input.done.error) await db.execute(sql`UPDATE print_jobs SET error = ${input.done.error} WHERE uuid = ${input.uuid} AND org_id = ${orgId}`); return { html: null, printer: String(p.windows_name) }; }
    return { html: here && rows.length ? withFonts(input.html) : null, printer: String(p.windows_name) };
  }),

  // ── The desktop program, on its computer ──
  hello: protectedProcedure.input(z.object({ key, name: z.string().trim().min(1).max(200), printers: z.array(z.string().max(300)).max(200) })).mutation(async ({ ctx, input }) => {
    const { rows: [d] } = await db.execute(sql`INSERT INTO print_devices (org_id, kind, name, key_hash, windows_printers) VALUES (${ctx.user.orgId}, 'desktop', ${input.name}, ${desktopHash(ctx.user.orgId, input.key)}, ${JSON.stringify(input.printers)}::jsonb)
      ON CONFLICT (key_hash) DO UPDATE SET name = EXCLUDED.name, windows_printers = EXCLUDED.windows_printers, last_seen = now() RETURNING id, EXISTS (SELECT 1 FROM print_printers p WHERE p.device_id = print_devices.id) AS prints`);
    return { deviceId: Number(d.id), prints: Boolean(d.prints) };
  }),
  /** Jobs sent from other computers to this one's printers. */
  claim: protectedProcedure.input(z.object({ key })).mutation(async ({ ctx, input }) => {
    const ids = await takeJobs(db, sql`device_id = (SELECT id FROM print_devices WHERE key_hash = ${desktopHash(ctx.user.orgId, input.key)}) AND html IS NOT NULL`, 5, 'sending');
    if (!ids.length) return [];
    const { rows } = await db.execute(sql`SELECT uuid, printer_name, html, copies, name FROM print_jobs WHERE id = ANY(${`{${ids.join(',')}}`}::int[]) ORDER BY id`);
    return rows.map((j) => ({ uuid: String(j.uuid), printer: String(j.printer_name), html: withFonts(String(j.html)), copies: Number(j.copies), name: String(j.name) }));
  }),
  report: protectedProcedure.input(z.object({ key, uuid: z.string().uuid(), error: z.string().max(500).default('') })).mutation(async ({ ctx, input }) => {
    await db.execute(sql`UPDATE print_jobs SET status = ${input.error ? 'failed' : 'sent'}, error = ${input.error}, updated_at = now() WHERE uuid = ${input.uuid} AND status = 'sending' AND device_id = (SELECT id FROM print_devices WHERE key_hash = ${desktopHash(ctx.user.orgId, input.key)})`);
    return { success: true };
  }),
});
