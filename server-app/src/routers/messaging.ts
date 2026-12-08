import { TRPCError } from '@trpc/server';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { protectedProcedure, router } from '../trpc.js';
import { db } from '../db.js';
import { salesScreen, worksIn } from '../lib/permissions.js';
import { addressOf, channelKey, channelOf, channelsOf, channelSettings, checkChannel, saveChannel, type ChannelKey } from '../services/messageChannels.js';
import { dueTurn, newInvoices, renderReport, reportSettings } from '../services/messageReports.js';
import { audienceOf, campaignSettings, enqueue, pullSubscribers, runReport, sendNext } from '../services/messaging.js';
import { customerLink } from '../services/customerPortal.js';
import { withFonts } from '../print/library.js';
import { pdfOf } from '../services/pdf.js';

const id = z.number().int().positive();
const name = z.string().trim().min(1, 'اكتب الاسم').max(150);
const refuse = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message });
/** A refusal in words, not a server error. */
const told = <T>(work: Promise<T>): Promise<T> => work.catch((error) => { throw error instanceof TRPCError ? error : refuse(error instanceof Error ? error.message : String(error)); });
const WRONG: Record<ChannelKey, string> = {
  email: 'الإيميل مش صحيح', whatsapp: 'رقم الواتساب مش صحيح. اكتبه زي 05XXXXXXXX أو دولي',
  telegram: 'تليجرام محتاج رقم المحادثة: العميل يدوس Start في البوت، وبعدها اربطه بكارته من «المستلمون» في مركز الرسائل',
};

/** What goes with each kind of document. */
const DOCUMENTS = { sale: 'فاتورة مبيعات', return: 'مردود مبيعات', credit_note: 'إشعار دائن', debit_note: 'إشعار مدين', quote: 'عرض سعر', order: 'أمر بيع' } as const;
type DocumentKey = keyof typeof DOCUMENTS;
const DOCUMENT_KEYS = Object.keys(DOCUMENTS) as DocumentKey[];
const standardText = (key: DocumentKey) => (key === 'quote'
  ? 'عزيزي {customer}،\nيسعدنا تقديم {document} رقم {number} بمبلغ {amount} {currency}.\n\n{company}'
  : 'عزيزي {customer}،\n{document} رقم {number} بمبلغ {amount} {currency}.\nشكراً لتعاملكم معنا.\n\n{company}');
const TEMPLATES_KEY = 'message_templates';
async function templatesOf(orgId: number): Promise<Partial<Record<DocumentKey, string>>> {
  const { rows: [row] } = await db.execute(sql`SELECT value FROM app_settings WHERE org_id = ${orgId} AND key = ${TEMPLATES_KEY}`);
  return row ? JSON.parse(String(row.value)) : {};
}

const secret = z.string().trim().max(1000).optional();

export const messagingRouter = router({
  // ── Channels ──
  /** Keys never leave the server: only whether there is one. */
  channels: protectedProcedure.query(async ({ ctx }) => {
    const [channels, { rows }] = await Promise.all([channelsOf(ctx.user.orgId), db.execute(sql`SELECT channel_id, count(*) AS n FROM message_recipients WHERE org_id = ${ctx.user.orgId} AND is_active GROUP BY channel_id`)]);
    return channels.map(({ secret: _key, lastUpdateId: _last, orgId: _org, ...channel }) => ({ ...channel, recipients: Number(rows.find((row) => Number(row.channel_id) === channel.id)?.n ?? 0) }));
  }),
  saveChannel: protectedProcedure.input(z.discriminatedUnion('channel', [
    z.object({ id: id.optional(), name, channel: z.literal('telegram'), enabled: z.boolean(), settings: channelSettings.telegram, secret }),
    z.object({ id: id.optional(), name, channel: z.literal('whatsapp'), enabled: z.boolean(), settings: channelSettings.whatsapp, secret }),
    z.object({ id: id.optional(), name, channel: z.literal('email'), enabled: z.boolean(), settings: channelSettings.email, secret }),
  ])).mutation(({ ctx, input }) => told((async () => {
    const old = input.id ? await channelOf(ctx.user.orgId, input.id) : null;
    if (input.channel !== 'email') { if (input.enabled && !input.secret && !old?.hasSecret) throw refuse('حط التوكن قبل تشغيل القناة'); }
    // A kept password must not follow the settings to another server.
    else if (old?.channel === 'email' && old.hasSecret && !input.secret && (old.settings.host !== input.settings.host || old.settings.provider !== input.settings.provider)) throw refuse('سيرفر الإيميل اتغير، فاكتب كلمة المرور من جديد');
    return { id: await saveChannel(ctx.user.orgId, { ...input, secret: input.secret || undefined }) };
  })())),
  checkChannel: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => ({ message: await told(checkChannel(ctx.user.orgId, input.id)) })),
  /** Its recipients go with it. */
  removeChannel: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    const { rows: [used] } = await db.execute(sql`SELECT name FROM message_reports WHERE org_id = ${ctx.user.orgId} AND (settings ->> 'channelId')::int = ${input.id} LIMIT 1`);
    if (used) throw refuse(`القناة مستخدمة في التقرير المجدول «${used.name}». غيّر قناته أو احذفه الأول.`);
    await db.execute(sql`DELETE FROM message_channels WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`);
    return { success: true };
  }),

  // ── Recipients ──
  recipients: protectedProcedure.query(async ({ ctx }) => {
    const { rows } = await db.execute(sql`
      SELECT r.id, r.channel_id AS "channelId", r.channel, r.address, r.name, r.kind, r.customer_id AS "customerId", c.name AS customer, r.is_internal AS "isInternal", r.is_active AS "isActive"
      FROM message_recipients r LEFT JOIN customers c ON c.id = r.customer_id WHERE r.org_id = ${ctx.user.orgId} ORDER BY r.is_active DESC, r.channel, r.name`);
    return rows as Array<{ id: number; channelId: number; channel: ChannelKey; address: string; name: string; kind: 'person' | 'group' | 'channel'; customerId: number | null; customer: string | null; isInternal: boolean; isActive: boolean }>;
  }),
  saveRecipient: protectedProcedure.input(z.object({ id: id.optional(), channelId: id, address: z.string().max(255), name, customerId: id.nullable(), isInternal: z.boolean(), isActive: z.boolean() })).mutation(async ({ ctx, input }) => {
    const { orgId } = ctx.user;
    const { channel } = await told(channelOf(orgId, input.channelId));
    const address = addressOf(channel, input.address);
    if (!address) throw refuse(WRONG[channel]);
    if (input.customerId && !(await db.execute(sql`SELECT 1 FROM customers WHERE id = ${input.customerId} AND org_id = ${orgId}`)).rows.length) throw refuse('العميل غير موجود');
    const { rows: [same] } = await db.execute(sql`SELECT name FROM message_recipients WHERE channel_id = ${input.channelId} AND address = ${address} AND id <> ${input.id ?? 0}`);
    if (same) throw refuse(`متسجل قبل كده باسم «${same.name}»`);
    const { rows: [saved] } = await db.execute(input.id
      ? sql`UPDATE message_recipients SET address = ${address}, name = ${input.name}, customer_id = ${input.customerId}, is_internal = ${input.isInternal}, is_active = ${input.isActive} WHERE id = ${input.id} AND org_id = ${orgId} AND channel_id = ${input.channelId} RETURNING id`
      : sql`INSERT INTO message_recipients (org_id, channel_id, channel, address, name, customer_id, is_internal, is_active) VALUES (${orgId}, ${input.channelId}, ${channel}, ${address}, ${input.name}, ${input.customerId}, ${input.isInternal}, ${input.isActive}) RETURNING id`);
    if (!saved) throw refuse('المستلم غير موجود');
    // So that the customer's invoices find them too.
    if (input.customerId && channel === 'telegram') await db.execute(sql`UPDATE customers SET telegram_id = ${address} WHERE id = ${input.customerId} AND org_id = ${orgId}`);
    return { id: Number(saved.id) };
  }),
  deleteRecipient: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    await db.execute(sql`DELETE FROM message_recipients WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`);
    return { success: true };
  }),
  /** From every bot that is on. */
  refreshSubscribers: protectedProcedure.mutation(async ({ ctx }) => {
    const bots = (await channelsOf(ctx.user.orgId)).filter((one) => one.channel === 'telegram' && one.enabled);
    if (!bots.length) throw refuse('مفيش بوت تليجرام شغال. ضيفه من «الإعدادات».');
    let added = 0;
    for (const bot of bots) added += await told(pullSubscribers(ctx.user.orgId, bot.id));
    return { added };
  }),
  testRecipient: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    const { rows: [to] } = await db.execute(sql`SELECT r.channel, r.channel_id, r.address, r.name, o.name AS company FROM message_recipients r JOIN organizations o ON o.id = r.org_id WHERE r.id = ${input.id} AND r.org_id = ${ctx.user.orgId}`);
    if (!to) throw refuse('المستلم غير موجود');
    const queued = await enqueue({ orgId: ctx.user.orgId, channel: to.channel as ChannelKey, channelId: Number(to.channel_id), to: String(to.address), name: String(to.name), subject: 'رسالة تجربة', body: `رسالة تجربة من ${to.company} ✅`, docType: 'test', userId: ctx.user.id });
    return await sendNext(queued) ?? { status: 'queued' as const, error: null };
  }),

  // ── Scheduled reports ──
  reports: protectedProcedure.query(async ({ ctx }) => {
    const { rows } = await db.execute(sql`
      SELECT r.id, r.name, r.is_active AS "isActive", r.settings, r.last_result AS error, to_char(r.last_sent_at, 'YYYY-MM-DD HH24:MI') AS "lastSentAt", u.name AS owner
      FROM message_reports r LEFT JOIN users u ON u.id = r.run_as_user_id WHERE r.org_id = ${ctx.user.orgId} ORDER BY r.id`);
    return rows.map((row) => ({ id: Number(row.id), name: String(row.name), isActive: !!row.isActive, settings: reportSettings.parse(row.settings), error: row.error as string | null, lastSentAt: row.lastSentAt as string | null, owner: row.owner as string | null }));
  }),
  /** The report runs with the rights of whoever saved it last. */
  saveReport: protectedProcedure.input(z.object({ id: id.optional(), name, isActive: z.boolean(), settings: reportSettings })).mutation(async ({ ctx, input }) => {
    const { orgId } = ctx.user; const s = input.settings;
    await told<unknown>(s.kind === 'invoice' ? newInvoices(ctx.user, 0, '2999-01-01', s) : renderReport(ctx.user, input.name, s));
    // A time that has already passed today is not sent at once: it waits for the next turn.
    const turn = dueTurn(s, new Date());
    const { rows: [saved] } = await db.execute(input.id
      ? sql`UPDATE message_reports SET name = ${input.name}, is_active = ${input.isActive}, settings = ${JSON.stringify(s)}::jsonb, run_as_user_id = ${ctx.user.id}, last_turn = ${turn}, started_at = now(), last_result = NULL WHERE id = ${input.id} AND org_id = ${orgId} RETURNING id`
      : sql`INSERT INTO message_reports (org_id, run_as_user_id, name, is_active, settings, last_turn) VALUES (${orgId}, ${ctx.user.id}, ${input.name}, ${input.isActive}, ${JSON.stringify(s)}::jsonb, ${turn}) RETURNING id`);
    if (!saved) throw refuse('التقرير غير موجود');
    return { id: Number(saved.id) };
  }),
  previewReport: protectedProcedure.input(z.object({ name: z.string().max(150), settings: reportSettings })).mutation(async ({ ctx, input }) => {
    const { body, file } = await told(renderReport(ctx.user, input.name || 'تقرير', input.settings));
    return { body, file: file?.name ?? null };
  }),
  /** Sends what another user's rights show, so only to the recipients they chose. */
  sendReport: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => ({ count: await told(runReport(ctx.user.orgId, input.id)) })),
  deleteReport: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    await db.execute(sql`DELETE FROM message_reports WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`);
    return { success: true };
  }),

  // ── Campaigns ──
  campaigns: protectedProcedure.query(async ({ ctx }) => {
    const { rows } = await db.execute(sql`
      SELECT c.id, c.name, c.settings, to_char(c.sent_at, 'YYYY-MM-DD HH24:MI') AS "sentAt", l.sent, l.failed, l.waiting FROM message_campaigns c
      LEFT JOIN LATERAL (SELECT count(*) FILTER (WHERE status = 'sent') AS sent, count(*) FILTER (WHERE status = 'failed') AS failed, count(*) FILTER (WHERE status IN ('queued', 'sending')) AS waiting
        FROM document_send_logs WHERE org_id = c.org_id AND doc_type = 'campaign' AND doc_id = c.id) l ON true
      WHERE c.org_id = ${ctx.user.orgId} ORDER BY c.id DESC LIMIT 200`);
    return rows.map((row) => ({ id: Number(row.id), name: String(row.name), settings: campaignSettings.parse(row.settings), sentAt: row.sentAt as string | null, sent: Number(row.sent), failed: Number(row.failed), waiting: Number(row.waiting) }));
  }),
  saveCampaign: protectedProcedure.input(z.object({ id: id.optional(), name, settings: campaignSettings })).mutation(async ({ ctx, input }) => {
    const settings = JSON.stringify(input.settings);
    const { rows: [saved] } = await db.execute(input.id
      ? sql`UPDATE message_campaigns SET name = ${input.name}, settings = ${settings}::jsonb WHERE id = ${input.id} AND org_id = ${ctx.user.orgId} AND sent_at IS NULL RETURNING id`
      : sql`INSERT INTO message_campaigns (org_id, created_by, name, settings) VALUES (${ctx.user.orgId}, ${ctx.user.id}, ${input.name}, ${settings}::jsonb) RETURNING id`);
    if (!saved) throw refuse('الحملة اتبعتت خلاص. اعمل نسخة منها.');
    return { id: Number(saved.id) };
  }),
  audience: protectedProcedure.input(z.object({ id })).query(async ({ ctx, input }) => {
    const { rows: [row] } = await db.execute(sql`SELECT settings FROM message_campaigns WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`);
    if (!row) throw refuse('الحملة غير موجودة');
    const people = await audienceOf(ctx.user.orgId, campaignSettings.parse(row.settings));
    return { count: people.length, names: people.slice(0, 8).map((one) => one.name) };
  }),
  /** To everyone, once. `test`: only to the company's own people on that channel. */
  launchCampaign: protectedProcedure.input(z.object({ id, test: z.boolean() })).mutation(async ({ ctx, input }) => {
    const { orgId } = ctx.user;
    const { rows: [row] } = await db.execute(sql`SELECT name, settings FROM message_campaigns WHERE id = ${input.id} AND org_id = ${orgId}`);
    if (!row) throw refuse('الحملة غير موجودة');
    const s = campaignSettings.parse(row.settings);
    const { channel, enabled } = await told(channelOf(orgId, s.channelId));
    if (!enabled) throw refuse('القناة دي مقفولة. شغّلها من «الإعدادات».');
    const people = input.test
      ? (await db.execute(sql`SELECT name, address FROM message_recipients WHERE org_id = ${orgId} AND channel_id = ${s.channelId} AND is_internal AND is_active`)).rows as Array<{ name: string; address: string }>
      : await audienceOf(orgId, s);
    if (!people.length) throw refuse(input.test ? 'علّم مستلم واحد على الأقل إنه «من الإدارة» في القناة دي عشان التجربة توصله' : 'مفيش حد هتوصله الحملة');
    const messages = JSON.stringify(people.map((one) => ({ name: one.name.slice(0, 255), address: one.address, body: s.body.replaceAll('{name}', () => one.name) })));
    await db.transaction(async (tx) => {
      if (!input.test) {
        const { rows: [mine] } = await tx.execute(sql`UPDATE message_campaigns SET sent_at = now() WHERE id = ${input.id} AND org_id = ${orgId} AND sent_at IS NULL RETURNING id`);
        if (!mine) throw refuse('الحملة اتبعتت خلاص. اعمل نسخة منها.');
      }
      await tx.execute(sql`
        INSERT INTO document_send_logs (org_id, doc_type, doc_id, doc_number, method, channel_id, status, recipient_name, recipient_contact, subject, message_sent, sent_by_user_id, next_at)
        SELECT ${orgId}::int, ${input.test ? 'test' : 'campaign'}, ${input.id}::int, ${String(row.name).slice(0, 100)}, ${channel}, ${s.channelId}::int, 'queued', p ->> 'name', p ->> 'address', ${s.subject || String(row.name)}, p ->> 'body', ${ctx.user.id}::int, now()
        FROM jsonb_array_elements(${messages}::jsonb) p`);
    });
    return { count: people.length };
  }),
  cancelCampaign: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    const { rows } = await db.execute(sql`UPDATE document_send_logs SET status = 'failed', error_message = 'الحملة اتوقفت قبلها' WHERE org_id = ${ctx.user.orgId} AND doc_type = 'campaign' AND doc_id = ${input.id} AND status = 'queued' RETURNING id`);
    return { count: rows.length };
  }),
  deleteCampaign: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    const { rows } = await db.execute(sql`DELETE FROM message_campaigns WHERE id = ${input.id} AND org_id = ${ctx.user.orgId} AND sent_at IS NULL RETURNING id`);
    if (!rows.length) throw refuse('الحملة اللي اتبعتت بتفضل في السجل');
    return { success: true };
  }),

  // ── Saved messages ──
  templates: protectedProcedure.query(async ({ ctx }) => {
    const saved = await templatesOf(ctx.user.orgId);
    return DOCUMENT_KEYS.map((key) => ({ key, label: DOCUMENTS[key], text: saved[key] ?? standardText(key), standard: standardText(key) }));
  }),
  saveTemplates: protectedProcedure.input(z.partialRecord(z.enum(DOCUMENT_KEYS as [DocumentKey, ...DocumentKey[]]), z.string().trim().min(1, 'النص فاضي').max(2000))).mutation(async ({ ctx, input }) => {
    const value = JSON.stringify({ ...(await templatesOf(ctx.user.orgId)), ...input });
    await db.execute(sql`INSERT INTO app_settings (org_id, key, value) VALUES (${ctx.user.orgId}, ${TEMPLATES_KEY}, ${value}) ON CONFLICT (org_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`);
    return { success: true };
  }),

  // ── Log ──
  log: protectedProcedure.input(z.object({ channel: channelKey.optional(), origin: z.enum(['document', 'report', 'campaign', 'test']).optional(), status: z.enum(['sent', 'failed', 'queued', 'opened']).optional(), search: z.string().trim().max(100).default('') })).query(async ({ ctx, input }) => {
    const { rows } = await db.execute(sql`
      SELECT l.id, l.doc_type AS "docType", l.doc_number AS "docNumber", l.method AS channel, mc.name AS "channelName", l.status, l.recipient_name AS name, l.recipient_contact AS contact, l.message_sent AS body, l.file_name AS file, l.error_message AS error,
        to_char(l.sent_at, 'YYYY-MM-DD HH24:MI') AS at, u.name AS "user"
      FROM document_send_logs l LEFT JOIN message_channels mc ON mc.id = l.channel_id LEFT JOIN users u ON u.id = l.sent_by_user_id
      WHERE l.org_id = ${ctx.user.orgId} AND ${input.channel ? sql`l.method = ${input.channel}` : sql`true`}
        AND ${!input.origin ? sql`true` : input.origin === 'document' ? sql`l.doc_type NOT IN ('report', 'campaign', 'test')` : sql`l.doc_type = ${input.origin}`}
        AND ${!input.status ? sql`true` : input.status === 'queued' ? sql`l.status IN ('queued', 'sending')` : sql`l.status = ${input.status}`}
        AND strpos(lower(concat_ws(' ', l.recipient_name, l.recipient_contact, l.doc_number)), lower(${input.search})) > 0
      ORDER BY l.id DESC LIMIT 200`);
    return rows as Array<{ id: number; docType: string; docNumber: string | null; channel: ChannelKey; channelName: string | null; status: string; name: string | null; contact: string | null; body: string | null; file: string | null; error: string | null; at: string; user: string | null }>;
  }),

  // ── A document to its customer ──
  forDocument: protectedProcedure.input(z.object({ invoiceId: id })).query(async ({ ctx, input }) => {
    const { orgId } = ctx.user;
    const { rows: [doc] } = await db.execute(sql`
      SELECT d.invoice_type AS type, d.invoice_number AS number, d.warehouse_id AS branch, d.customer_id, d.total, d.currency, COALESCE(NULLIF(d.customer_name, ''), c.name) AS customer, o.name AS company,
        COALESCE(NULLIF(c.whatsapp_phone, ''), c.phone) AS whatsapp, c.telegram_id AS telegram, c.email, c.default_send_method AS preferred
      FROM sales_invoices d JOIN organizations o ON o.id = d.org_id LEFT JOIN customers c ON c.id = d.customer_id WHERE d.id = ${input.invoiceId} AND d.org_id = ${orgId}`);
    if (!doc || (doc.branch && !await worksIn(ctx.user, Number(doc.branch)))) throw new TRPCError({ code: 'NOT_FOUND', message: 'المستند غير موجود' });
    const key = doc.type as DocumentKey;
    const words: Record<string, string> = {
      customer: String(doc.customer ?? 'العميل'), document: DOCUMENTS[key], number: String(doc.number), company: String(doc.company), currency: String(doc.currency ?? 'SAR'),
      portal: doc.customer_id ? await customerLink(orgId, Number(doc.customer_id)) ?? '' : '',
      amount: Number(doc.total).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
    };
    const [templates, channels, { rows: bots }, { rows: log }] = await Promise.all([templatesOf(orgId), channelsOf(orgId), db.execute(sql`SELECT channel_id FROM message_recipients WHERE org_id = ${orgId} AND channel = 'telegram' AND address = ${doc.telegram} AND is_active`),
      db.execute(sql`SELECT id, method AS channel, status, recipient_contact AS contact, error_message AS error, to_char(sent_at, 'YYYY-MM-DD HH24:MI') AS at FROM document_send_logs
        WHERE org_id = ${orgId} AND doc_type = ${salesScreen(key)} AND doc_id = ${input.invoiceId} ORDER BY id DESC LIMIT 20`)]);
    return {
      title: `${words.document} رقم ${words.number}`, customer: words.customer, body: (templates[key] ?? standardText(key)).replace(/\{(\w+)\}/g, (all, word) => words[word] ?? all),
      to: { whatsapp: String(doc.whatsapp ?? ''), telegram: String(doc.telegram ?? ''), email: String(doc.email ?? '') },
      /** The bot the customer started comes first. */
      channels: channels.filter((one) => one.enabled).map((one) => ({ id: one.id, name: one.name, channel: one.channel })).sort((a, b) => Number(bots.some((bot) => Number(bot.channel_id) === b.id)) - Number(bots.some((bot) => Number(bot.channel_id) === a.id))),
      preferred: channelKey.safeParse(doc.preferred).data ?? 'whatsapp' as ChannelKey,
      log: log as Array<{ id: number; channel: ChannelKey; status: string; contact: string; error: string | null; at: string }>,
    };
  }),
  /** `html` is the printed document; it goes as a PDF. Without the WhatsApp API the user's own WhatsApp is opened instead, and the log says so. */
  sendDocument: protectedProcedure.input(z.object({ invoiceId: id, channel: channelKey, channelId: id.nullable(), to: z.string().max(255), subject: z.string().trim().max(200).default(''), body: z.string().trim().min(1, 'اكتب الرسالة').max(3500), html: z.string().max(8_000_000).optional() })).mutation(async ({ ctx, input }) => {
    const { orgId } = ctx.user;
    const { rows: [doc] } = await db.execute(sql`SELECT invoice_type, invoice_number, customer_name FROM sales_invoices WHERE id = ${input.invoiceId} AND org_id = ${orgId}`);
    if (!doc) throw refuse('المستند غير موجود');
    const to = addressOf(input.channel, input.to);
    if (!to) throw refuse(WRONG[input.channel]);
    const using = input.channelId ? await told(channelOf(orgId, input.channelId)) : null;
    if (using && using.channel !== input.channel) throw refuse('القناة غير موجودة');
    const number = String(doc.invoice_number);
    const message = { orgId, channel: input.channel, channelId: using?.id ?? null, to, name: String(doc.customer_name ?? ''), subject: input.subject || number, body: input.body, docType: salesScreen(doc.invoice_type), docId: input.invoiceId, docNumber: number, userId: ctx.user.id };
    if (!using && input.channel === 'whatsapp') {
      await enqueue({ ...message, status: 'opened' });
      return { status: 'opened' as const, error: null, url: `https://wa.me/${to}?text=${encodeURIComponent(input.body)}` };
    }
    if (!using?.enabled) throw refuse('القناة دي مقفولة. شغّلها من مركز الرسائل.');
    const file = input.html ? { name: `${number.replace(/[^\w.-]+/g, '-')}.pdf`, content: await told(pdfOf(withFonts(input.html))) } : null;
    return { ...(await sendNext(await enqueue({ ...message, file })) ?? { status: 'queued' as const, error: null }), url: null };
  }),
});
