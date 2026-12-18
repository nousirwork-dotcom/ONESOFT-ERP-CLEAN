import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, forEachDatabase } from '../db.js';
import type { PermissionUser } from '../lib/permissions.js';
import { addressOf, channelOf, deliver, encryptOldKeys, SendError, telegram, type ChannelKey } from './messageChannels.js';
import { dueTurn, newInvoices, renderReport, reportSettings, type ReportSettings } from './messageReports.js';

/**
 * Every message is a row of document_send_logs: queued, sending, then sent or
 * failed. The worker takes one at a time, so a restart loses nothing and sends
 * nothing twice. `doc_type` is the document's type, or report, campaign, test.
 */

const MAX_ATTEMPTS = 4;
export type Outgoing = {
  orgId: number; channel: ChannelKey; channelId: number | null; to: string; name: string; subject: string; body: string; file?: { name: string; content: Buffer } | null;
  docType: string; docId?: number | null; docNumber?: string | null; refId?: number | null; userId?: number | null;
  /** 'opened': kept for the log only, the user sends it themself. */
  status?: 'queued' | 'opened';
};

export async function enqueue(message: Outgoing): Promise<number> {
  const { rows: [row] } = await db.execute(sql`
    INSERT INTO document_send_logs (org_id, doc_type, doc_id, doc_number, ref_id, method, channel_id, status, recipient_name, recipient_contact, subject, message_sent, file_name, file, sent_by_user_id, next_at)
    VALUES (${message.orgId}, ${message.docType}, ${message.docId ?? null}, ${message.docNumber ?? null}, ${message.refId ?? null}, ${message.channel}, ${message.channelId}, ${message.status ?? 'queued'}, ${message.name.slice(0, 255)}, ${message.to}, ${message.subject.slice(0, 500)},
      ${message.body}, ${message.file?.name ?? null}, ${message.file?.content ?? null}, ${message.userId ?? null}, now()) RETURNING id`);
  return Number(row.id);
}

/** Sends one queued message: the given one, or the first whose time has come. Null when there is none. */
export async function sendNext(only?: number): Promise<{ status: 'sent' | 'failed' | 'queued'; error: string | null } | null> {
  const { rows: [row] } = await db.execute(sql`
    UPDATE document_send_logs SET status = 'sending', attempts = attempts + 1, next_at = now() + interval '10 minutes'
    WHERE id = (SELECT id FROM document_send_logs WHERE status = 'queued' AND ${only ? sql`id = ${only}` : sql`next_at <= now()`} ORDER BY (doc_type = 'campaign'), id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`);
  if (!row) return null;
  const orgId = Number(row.org_id);
  try {
    const providerId = await deliver(orgId, Number(row.channel_id), { to: String(row.recipient_contact), subject: String(row.subject ?? ''), body: String(row.message_sent ?? ''), file: row.file ? { name: String(row.file_name), content: row.file as Buffer } : null });
    await db.execute(sql`UPDATE document_send_logs SET status = 'sent', sent_at = now(), error_message = NULL, meta_message_id = ${providerId?.slice(0, 100) ?? null}, file = NULL WHERE id = ${row.id}`);
    return { status: 'sent', error: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const again = error instanceof SendError && error.retry && Number(row.attempts) < MAX_ATTEMPTS;
    await db.execute(sql`
      UPDATE document_send_logs SET status = ${again ? 'queued' : 'failed'}, sent_at = now(), error_message = ${message}, file = ${again ? sql`file` : sql`NULL`},
        next_at = now() + make_interval(secs => ${error instanceof SendError && error.waitSeconds ? error.waitSeconds + 1 : 60 * Number(row.attempts) ** 2}) WHERE id = ${row.id}`);
    if (error instanceof SendError && error.gone) await db.execute(sql`UPDATE message_recipients SET is_active = false WHERE channel_id = ${row.channel_id} AND address = ${row.recipient_contact}`);
    return { status: again ? 'queued' : 'failed', error: message };
  }
}

// ── Telegram subscribers ──────────────────────────────────────────────────────

/** Whoever pressed Start in the bot, or added it to a group, since last time. */
export async function pullSubscribers(orgId: number, channelId: number): Promise<number> {
  const channel = await channelOf(orgId, channelId);
  if (channel.channel !== 'telegram') return 0;
  let added = 0;
  for (;;) {
    const updates = await telegram(channel, 'getUpdates', { offset: channel.lastUpdateId + 1, timeout: 0, limit: 100, allowed_updates: ['message', 'channel_post', 'my_chat_member'] }) as any[];
    for (const update of updates) {
      const chat = (update.message ?? update.channel_post ?? update.my_chat_member)?.chat;
      if (chat?.id) {
        const address = String(chat.id);
        const stopped = ['kicked', 'left'].includes(update.my_chat_member?.new_chat_member?.status) || /^\/stop\b/.test(update.message?.text ?? '');
        const started = !!update.my_chat_member || /^\/start\b/.test(update.message?.text ?? '');
        const name = (chat.title ?? [chat.first_name, chat.last_name].filter(Boolean).join(' ')) || chat.username || address;
        const kind = chat.type === 'private' ? 'person' : chat.type === 'channel' ? 'channel' : 'group';
        const { rows: [known] } = await db.execute(sql`SELECT id FROM message_recipients WHERE channel_id = ${channelId} AND address = ${address}`);
        if (known) {
          if (stopped || started) await db.execute(sql`UPDATE message_recipients SET is_active = ${!stopped} WHERE id = ${known.id}`);
        } else if (!stopped) {
          await db.execute(sql`INSERT INTO message_recipients (org_id, channel_id, channel, address, name, kind) VALUES (${orgId}, ${channelId}, 'telegram', ${address}, ${String(name).slice(0, 255)}, ${kind}) ON CONFLICT DO NOTHING`);
          added++;
          if (kind === 'person' && channel.settings.welcome) await telegram(channel, 'sendMessage', { chat_id: address, text: channel.settings.welcome }).catch(() => undefined);
        }
      }
      channel.lastUpdateId = Math.max(channel.lastUpdateId, Number(update.update_id));
      await db.execute(sql`UPDATE message_channels SET last_update_id = ${channel.lastUpdateId} WHERE id = ${channelId}`);
    }
    if (updates.length < 100) return added;
  }
}

// ── Campaigns ─────────────────────────────────────────────────────────────────

const ids = z.array(z.number().int().positive()).max(20000);
export const campaignSettings = z.object({
  channelId: z.number().int().positive(),
  target: z.enum(['all', 'groups', 'customers', 'recipients']).default('all'),
  groups: ids.default([]), customers: ids.default([]), recipients: ids.default([]),
  subject: z.string().trim().max(200).default(''),
  body: z.string().trim().min(1, 'اكتب نص الرسالة').max(3500),
});
export type CampaignSettings = z.infer<typeof campaignSettings>;

/** Who a campaign reaches, each once. Never who stopped, and the company's own people only when picked by name. */
export async function audienceOf(orgId: number, s: CampaignSettings): Promise<Array<{ name: string; address: string }>> {
  const { channel } = await channelOf(orgId, s.channelId);
  const [{ rows: all }, { rows: customers }] = await Promise.all([
    db.execute(sql`SELECT r.id, r.channel_id, r.address, COALESCE(c.name, r.name) AS name, r.customer_id, r.is_internal, r.is_active FROM message_recipients r LEFT JOIN customers c ON c.id = r.customer_id WHERE r.org_id = ${orgId} AND r.channel = ${channel}`),
    db.execute(sql`SELECT id, name, group_id, ${channel === 'email' ? sql`email` : channel === 'telegram' ? sql`NULL::text` : sql`COALESCE(NULLIF(whatsapp_phone, ''), phone)`} AS address FROM customers WHERE org_id = ${orgId} AND is_active`),
  ]);
  const recipients = all.filter((r) => Number(r.channel_id) === s.channelId);
  const wanted = customers.filter((c) => s.target === 'all' || (s.target === 'groups' && s.groups.includes(Number(c.group_id))) || (s.target === 'customers' && s.customers.includes(Number(c.id))));
  const wantedIds = new Set(wanted.map((c) => Number(c.id)));
  const found = [
    ...recipients.filter((r) => (s.target === 'recipients' ? s.recipients.includes(Number(r.id)) : !r.is_internal && (s.target === 'all' || wantedIds.has(Number(r.customer_id))))),
    // A bot reaches only who started it, so on Telegram customers come from its recipients.
    ...wanted,
  ].map((one) => ({ name: String(one.name), address: addressOf(channel, one.address as string) }));
  // Stopping one bot leaves the others; a phone or an email that stopped is left alone everywhere.
  const never = new Set((channel === 'telegram' ? recipients : all).filter((r) => !r.is_active || (r.is_internal && s.target !== 'recipients')).map((r) => String(r.address)));
  return [...new Map(found.filter((one) => one.address && !never.has(one.address)).reverse().map((one) => [one.address, one])).values()];
}

// ── Scheduled reports ─────────────────────────────────────────────────────────

async function ownerOf(orgId: number, userId: unknown): Promise<PermissionUser> {
  const { rows: [user] } = await db.execute(sql`SELECT id, org_id, role FROM users WHERE id = ${userId ?? null}::int AND org_id = ${orgId} AND is_active`);
  if (!user) throw new Error('صاحب التقرير اتوقف. افتح التقرير واحفظه تاني عشان يتبعت بصلاحياتك.');
  return { id: Number(user.id), orgId, role: String(user.role) };
}

async function sendTo(report: { id: number; orgId: number; name: string; userId: number }, s: ReportSettings, what: { subject: string; body: string; file: Outgoing['file']; id?: number }): Promise<number> {
  const { channel } = await channelOf(report.orgId, s.channelId);
  const { rows } = await db.execute(sql`SELECT name, address FROM message_recipients WHERE org_id = ${report.orgId} AND channel_id = ${s.channelId} AND is_active AND id = ANY(${`{${s.recipients.join(',')}}`}::int[])`);
  for (const to of rows) await enqueue({ orgId: report.orgId, channel, channelId: s.channelId, to: String(to.address), name: String(to.name), subject: what.subject, body: what.body, file: what.file, docType: 'report', docId: report.id, docNumber: report.name.slice(0, 100), refId: what.id, userId: report.userId });
  return rows.length;
}

/** Queues the report to its recipients now. */
export async function runReport(orgId: number, id: number, now = new Date()): Promise<number> {
  const { rows: [row] } = await db.execute(sql`SELECT * FROM message_reports WHERE id = ${id} AND org_id = ${orgId}`);
  if (!row) throw new Error('التقرير غير موجود');
  const s = reportSettings.parse(row.settings);
  const user = await ownerOf(orgId, row.run_as_user_id); const name = String(row.name);
  const sent = await sendTo({ id, orgId, name, userId: user.id }, s, await renderReport(user, name, s, now));
  if (!sent) throw new Error('مفيش مستلم شغال في التقرير');
  await db.execute(sql`UPDATE message_reports SET last_sent_at = now(), last_result = NULL WHERE id = ${id}`);
  return sent;
}

export async function runDueReports(now = new Date()) {
  const { rows } = await db.execute(sql`SELECT *, to_char(started_at, 'YYYY-MM-DD HH24:MI:SS.US') AS started FROM message_reports WHERE is_active`);
  for (const row of rows) {
    const orgId = Number(row.org_id); const id = Number(row.id);
    const turn = reportSettings.safeParse(row.settings);
    const key = turn.success ? dueTurn(turn.data, now) : null;
    try {
      if (!turn.success) continue;
      if (turn.data.kind === 'invoice') {
        const user = await ownerOf(orgId, row.run_as_user_id);
        for (const invoice of await newInvoices(user, id, String(row.started), turn.data)) {
          const told = await sendTo({ id, orgId, name: String(row.name), userId: user.id }, turn.data, invoice);
          // No one to tell: what passed meanwhile is not sent later in one go.
          if (!told) { await db.execute(sql`UPDATE message_reports SET started_at = now(), last_result = 'مفيش مستلم شغال' WHERE id = ${id}`); break; }
          await db.execute(sql`UPDATE message_reports SET last_sent_at = now(), last_result = NULL WHERE id = ${id}`);
        }
      } else if (key && key !== row.last_turn) {
        // Claimed first, so a failure is told once and waits for its next turn.
        const { rows: [mine] } = await db.execute(sql`UPDATE message_reports SET last_turn = ${key} WHERE id = ${id} AND last_turn IS DISTINCT FROM ${key} RETURNING id`);
        if (mine) await runReport(orgId, id, now);
      }
    } catch (error) {
      await db.execute(sql`UPDATE message_reports SET last_result = ${error instanceof Error ? error.message : String(error)} WHERE id = ${id}`);
    }
  }
}

// ── Worker ────────────────────────────────────────────────────────────────────

const TICK = 15_000;
export async function startMessaging() {
  await forEachDatabase('messaging', encryptOldKeys);
  let running = false; let ticks = 0;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await db.execute(sql`UPDATE document_send_logs SET status = 'failed', file = NULL, error_message = 'السيرفر وقف أثناء الإرسال، فمش مؤكد إنها وصلت' WHERE status = 'sending' AND next_at < now()`);
      await runDueReports();
      // A long campaign gives way to reports and new invoices every tick.
      for (const until = Date.now() + TICK; Date.now() < until && await sendNext();) { /* next */ }
      if (ticks++ % 20 === 0) {
        const { rows } = await db.execute(sql`SELECT id, org_id FROM message_channels WHERE channel = 'telegram' AND enabled AND secret IS NOT NULL`);
        for (const row of rows) await pullSubscribers(Number(row.org_id), Number(row.id)).catch((error) => console.warn('[messaging] telegram subscribers:', error instanceof Error ? error.message : error));
      }
    } catch (error) {
      console.error('[messaging] tick failed:', error instanceof Error ? error.message : error);
    } finally {
      running = false;
    }
  };
  // Every database's queue and reports, one after another.
  setInterval(() => void forEachDatabase('messaging', tick), TICK).unref();
}
