import nodemailer from 'nodemailer';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db.js';
import { decrypt, encrypt, isEncrypted } from '../config-crypto.js';

/**
 * The ways out: Telegram (Bot API), WhatsApp (Meta Cloud API) and email (SMTP
 * or Resend). Each knows how to check itself and to send a text, with a file or
 * without. Keys stay on the server, encrypted; nothing here returns one.
 */

export const CHANNELS = ['telegram', 'whatsapp', 'email'] as const;
export type ChannelKey = typeof CHANNELS[number];
export const channelKey = z.enum(CHANNELS);

const text = (max: number) => z.string().trim().max(max).default('');
export const channelSettings = {
  telegram: z.object({ botUsername: text(100), welcome: z.string().trim().max(1000).default('أهلًا بيك! هتوصلك رسائلنا هنا. 🌟') }),
  whatsapp: z.object({
    phoneNumberId: text(50).refine((id) => /^\d*$/.test(id), 'Phone number ID أرقام بس'),
    /** Meta lets a plain text through only within a day of the customer's last message. */
    sendMode: z.enum(['template', 'text']).default('template'), template: text(200), documentTemplate: text(200), language: text(10),
  }),
  email: z.object({
    provider: z.enum(['smtp', 'resend']).default('smtp'), host: text(255), port: z.number().int().min(1).max(65535).default(587), user: text(255),
    fromName: text(255), fromEmail: z.union([z.literal(''), z.email('إيميل المرسل مش صحيح')]).default(''),
  }),
};
type Settings = { [K in ChannelKey]: z.infer<(typeof channelSettings)[K]> };
export type Channel<K extends ChannelKey = ChannelKey> = { id: number; orgId: number; channel: K; name: string; enabled: boolean; settings: Settings[K]; secret: string; hasSecret: boolean; lastUpdateId: number };
type AnyChannel = { [K in ChannelKey]: Channel<K> }[ChannelKey];

function fromRow(row: Record<string, unknown>): AnyChannel {
  const channel = row.channel as ChannelKey;
  const parsed = channelSettings[channel].safeParse(row.settings ?? {});
  const secret = row.secret ? decrypt(String(row.secret)) : '';
  return {
    id: Number(row.id), orgId: Number(row.org_id), channel, name: String(row.name), enabled: !!row.enabled, settings: parsed.success ? parsed.data : channelSettings[channel].parse({}),
    secret, hasSecret: !!secret, lastUpdateId: Number(row.last_update_id),
  } as AnyChannel;
}
/** In the order they were added. */
export async function channelsOf(orgId: number): Promise<AnyChannel[]> {
  return (await db.execute(sql`SELECT * FROM message_channels WHERE org_id = ${orgId} ORDER BY id`)).rows.map(fromRow);
}
export async function channelOf(orgId: number, id: number): Promise<AnyChannel> {
  const { rows: [row] } = await db.execute(sql`SELECT * FROM message_channels WHERE org_id = ${orgId} AND id = ${id}`);
  if (!row) throw new SendError('القناة اتحذفت. اختار قناة تانية.');
  return fromRow(row);
}

type ChannelInput = { id?: number; channel: ChannelKey; name: string; enabled: boolean; settings: object; secret?: string };
/** A key left out of `secret` keeps the one that is there. */
export async function saveChannel(orgId: number, input: ChannelInput): Promise<number> {
  const others = (await channelsOf(orgId)).filter((one) => one.id !== input.id);
  if (others.some((one) => one.name === input.name)) throw new SendError('فيه قناة بنفس الاسم');
  // One bot read by two channels would hand each new subscriber to only one of them.
  if (input.channel === 'telegram' && input.secret) { const same = others.find((one) => one.channel === 'telegram' && one.secret === input.secret); if (same) throw new SendError(`البوت ده مضاف قبل كده باسم «${same.name}»`); }
  const kept = input.secret ? encrypt(input.secret) : null;
  const settings = JSON.stringify(input.secret ? { ...input.settings, botUsername: undefined } : input.settings);
  const { rows: [row] } = await db.execute(input.id
    ? sql`UPDATE message_channels SET name = ${input.name}, enabled = ${input.enabled}, settings = ${settings}::jsonb, secret = COALESCE(${kept}, secret), last_update_id = CASE WHEN ${kept}::text IS NULL THEN last_update_id ELSE 0 END
        WHERE id = ${input.id} AND org_id = ${orgId} AND channel = ${input.channel} RETURNING id`
    : sql`INSERT INTO message_channels (org_id, channel, name, enabled, settings, secret) VALUES (${orgId}, ${input.channel}, ${input.name}, ${input.enabled}, ${settings}::jsonb, ${kept}) RETURNING id`);
  if (!row) throw new SendError('القناة غير موجودة');
  return Number(row.id);
}

/** Keys moved over by the migration are still readable; encrypt them once. */
export async function encryptOldKeys() {
  const { rows } = await db.execute(sql`SELECT id, secret FROM message_channels WHERE secret IS NOT NULL`);
  for (const row of rows.filter((one) => !isEncrypted(String(one.secret)))) {
    await db.execute(sql`UPDATE message_channels SET secret = ${encrypt(String(row.secret))} WHERE id = ${row.id} AND secret = ${row.secret}`);
  }
}

/** Trying again may help only when `retry` is set. */
export class SendError extends Error {
  constructor(message: string, readonly retry = false, readonly waitSeconds = 0, /** The other side no longer wants messages. */ readonly gone = false) { super(message); }
}

type Json = Record<string, any>;
async function call(name: string, secret: string, url: string, init: RequestInit): Promise<{ response: Response; body: Json }> {
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(60_000) });
    return { response, body: await response.json().catch(() => ({})) as Json };
  } catch (error) {
    // The address of a Telegram call holds the key, and an error may quote it.
    throw new SendError(`تعذر الاتصال بـ${name}: ${(error instanceof Error ? error.message : String(error)).replaceAll(secret, '***')}`, true);
  }
}
const post = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

export async function telegram(channel: Channel<'telegram'>, method: string, data: Json | FormData = {}): Promise<any> {
  if (!channel.secret) throw new SendError('حط توكن بوت تليجرام في القنوات الأول');
  const { response, body } = await call('تليجرام', channel.secret, `https://api.telegram.org/bot${channel.secret}/${method}`, data instanceof FormData ? { method: 'POST', body: data } : post(data));
  if (body.ok) return body.result;
  const why = response.status === 401 || response.status === 404 ? 'التوكن غلط' : response.status === 403 ? 'المستلم وقف البوت أو لسه ما داسش Start'
    : /chat not found/i.test(body.description ?? '') ? 'المستلم لازم يدوس Start في البوت الأول' : body.description ?? `HTTP ${response.status}`;
  throw new SendError(`تليجرام رفض: ${why}`, response.status === 429 || response.status >= 500, Number(body.parameters?.retry_after) || 0, response.status === 403);
}

async function whatsapp(channel: Channel<'whatsapp'>, path: string, init: RequestInit = {}): Promise<Json> {
  if (!channel.secret || !channel.settings.phoneNumberId) throw new SendError('حط Phone number ID والتوكن في قناة واتساب الأول');
  const { response, body } = await call('واتساب', channel.secret, `https://graph.facebook.com/v21.0/${path}`, { ...init, headers: { ...init.headers, Authorization: `Bearer ${channel.secret}` } });
  if (response.ok && !body.error) return body;
  const why = body.error?.code === 190 ? 'التوكن منتهي أو غلط' : body.error?.error_user_msg ?? body.error?.message ?? `HTTP ${response.status}`;
  throw new SendError(`واتساب رفض: ${why}`, response.status === 429 || response.status >= 500);
}

const from = (channel: Channel<'email'>, company: string) => ({ name: channel.settings.fromName || company, address: channel.settings.fromEmail || channel.settings.user });
function smtp({ settings, secret }: Channel<'email'>) {
  if (!settings.host) throw new SendError('حط سيرفر الإيميل (SMTP) في القنوات الأول');
  return nodemailer.createTransport({
    host: settings.host, port: settings.port, secure: settings.port === 465, requireTLS: settings.port !== 465 && !!secret, auth: settings.user ? { user: settings.user, pass: secret } : undefined,
    connectionTimeout: 20_000, greetingTimeout: 20_000, socketTimeout: 60_000,
  });
}
const smtpError = (error: any) => new SendError(`سيرفر الإيميل رفض: ${error?.code === 'EAUTH' ? 'اسم المستخدم أو كلمة المرور غلط' : error?.message ?? error}`, !error?.responseCode || (error.responseCode >= 400 && error.responseCode < 500) ? error?.code !== 'EAUTH' : false);

/** Says who the channel is when it works. */
export async function checkChannel(orgId: number, id: number): Promise<string> {
  const channel = await channelOf(orgId, id);
  if (channel.channel === 'telegram') {
    const me = await telegram(channel, 'getMe');
    await db.execute(sql`UPDATE message_channels SET settings = settings || ${JSON.stringify({ botUsername: me.username ?? '' })}::jsonb WHERE id = ${id}`);
    return `البوت شغال: @${me.username}`;
  }
  if (channel.channel === 'whatsapp') {
    const info = await whatsapp(channel, `${channel.settings.phoneNumberId}?fields=display_phone_number,verified_name`);
    return `واتساب شغال: ${info.verified_name ?? ''} ${info.display_phone_number ?? ''}`;
  }
  if (channel.settings.provider === 'resend') {
    if (!channel.secret || !channel.settings.fromEmail) throw new SendError('حط مفتاح Resend وإيميل المرسل الأول');
    return 'الإعدادات كاملة. ابعت رسالة تجربة لمستلم عشان تتأكد من المفتاح.';
  }
  await smtp(channel).verify().catch((error) => { throw smtpError(error); });
  return `سيرفر الإيميل شغال: ${channel.settings.host}`;
}

/** What the channel sends to, from how people write it. Empty when it cannot be one. */
export function addressOf(channel: ChannelKey, raw: string | null | undefined): string {
  const value = (raw ?? '').trim().replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));
  if (channel === 'email') return z.email().safeParse(value).success ? value.toLowerCase() : '';
  // A bot can write to a person by number only; a name works for public channels.
  if (channel === 'telegram') return /^(-?\d{4,20}|@\w{4,40})$/.test(value) ? value : '';
  let phone = value.replace(/\D/g, '').replace(/^00/, '');
  if (/^05\d{8}$/.test(phone)) phone = `966${phone.slice(1)}`;
  else if (/^5\d{8}$/.test(phone)) phone = `966${phone}`;
  else if (/^01[0125]\d{8}$/.test(phone)) phone = `2${phone}`;
  return /^[1-9]\d{8,14}$/.test(phone) ? phone : '';
}

const escape = (value: string) => value.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
/** Lines whole, in pieces Telegram accepts. */
function pieces(body: string, size = 4000): string[] {
  const out = [''];
  for (const line of body.split('\n').flatMap((one) => one.match(new RegExp(`.{1,${size}}`, 'gsu')) ?? [''])) {
    if (out[out.length - 1].length + line.length + 1 > size) out.push(line);
    else out[out.length - 1] += (out[out.length - 1] ? '\n' : '') + line;
  }
  return out.filter((piece) => piece.trim());
}

export type Message = { to: string; subject: string; body: string; html?: string; file?: { name: string; content: Buffer } | null };
const TYPES: Record<string, string> = { pdf: 'application/pdf', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
const blob = (file: NonNullable<Message['file']>) => new Blob([new Uint8Array(file.content)], { type: TYPES[file.name.split('.').pop() ?? ''] ?? 'application/octet-stream' });

/** Sends now, or throws SendError. Answers the provider's number for the message. */
export async function deliver(orgId: number, channelId: number, message: Message): Promise<string | null> {
  const channel = await channelOf(orgId, channelId); const key = channel.channel;
  if (!channel.enabled) throw new SendError(`القناة «${channel.name}» مقفولة`);
  const to = addressOf(key, message.to);
  if (!to) throw new SendError(key === 'email' ? 'الإيميل مش صحيح' : key === 'whatsapp' ? 'رقم الواتساب مش صحيح. اكتبه زي 05XXXXXXXX أو دولي' : 'رقم محادثة تليجرام مش صحيح');
  if (channel.channel === 'telegram') {
    if (!message.file) {
      let id: string | null = null;
      for (const piece of pieces(message.body)) id = String((await telegram(channel, 'sendMessage', { chat_id: to, text: piece, link_preview_options: { is_disabled: true } })).message_id);
      return id;
    }
    const form = new FormData(); const fits = message.body.length <= 1000;
    form.set('chat_id', to); form.set('document', blob(message.file), message.file.name);
    if (fits) form.set('caption', message.body);
    else for (const piece of pieces(message.body)) await telegram(channel, 'sendMessage', { chat_id: to, text: piece });
    return String((await telegram(channel, 'sendDocument', form)).message_id);
  }
  if (channel.channel === 'whatsapp') {
    const { settings } = channel;
    const template = message.file ? settings.documentTemplate : settings.template;
    if (settings.sendMode === 'template' && !template) throw new SendError(message.file ? 'حط اسم قالب المستندات المعتمد في قناة واتساب' : 'حط اسم القالب المعتمد في قناة واتساب');
    let document: Json | null = null;
    if (message.file) {
      const form = new FormData(); form.set('messaging_product', 'whatsapp'); form.set('file', blob(message.file), message.file.name);
      document = { id: (await whatsapp(channel, `${settings.phoneNumberId}/media`, { method: 'POST', body: form })).id, filename: message.file.name };
    }
    // A template's blank takes no new lines.
    const blank = message.body.trim().replace(/\s*\n\s*/g, ' | ').replace(/\s{2,}/g, ' ').slice(0, 1000);
    const content = settings.sendMode === 'template'
      ? { type: 'template', template: { name: template, language: { code: settings.language || 'ar' }, components: [
        ...(document ? [{ type: 'header', parameters: [{ type: 'document', document }] }] : []), { type: 'body', parameters: [{ type: 'text', text: blank }] }] } }
      : document ? { type: 'document', document: { ...document, caption: message.body.slice(0, 1024) } } : { type: 'text', text: { body: message.body.slice(0, 4096), preview_url: false } };
    return (await whatsapp(channel, `${settings.phoneNumberId}/messages`, post({ messaging_product: 'whatsapp', to, ...content }))).messages?.[0]?.id ?? null;
  }
  const { rows: [org] } = await db.execute(sql`SELECT name FROM organizations WHERE id = ${orgId}`);
  const sender = from(channel, String(org?.name ?? ''));
  if (!sender.address) throw new SendError('حط إيميل المرسل في القنوات الأول');
  const html = message.html ?? `<div dir="rtl" style="font-family:Tahoma,Arial,sans-serif;font-size:14px;line-height:1.8">${escape(message.body).replace(/\n/g, '<br>')}</div>`;
  if (channel.settings.provider === 'resend') {
    if (!channel.secret) throw new SendError('حط مفتاح Resend في القنوات الأول');
    const { response, body } = await call('Resend', channel.secret, 'https://api.resend.com/emails', post({
      from: `${sender.name.replace(/[<>"\r\n]/g, ' ')} <${sender.address}>`, to, subject: message.subject, html, attachments: message.file ? [{ filename: message.file.name, content: message.file.content.toString('base64') }] : undefined,
    }, { Authorization: `Bearer ${channel.secret}` }));
    if (response.ok) return body.id ?? null;
    throw new SendError(`Resend رفض: ${body.message ?? `HTTP ${response.status}`}`, response.status === 429 || response.status >= 500);
  }
  const sent = await smtp(channel).sendMail({ from: sender, to, subject: message.subject, html, text: message.html ? undefined : message.body, attachments: message.file ? [{ filename: message.file.name, content: message.file.content }] : [] }).catch((error) => { throw smtpError(error); });
  return sent.messageId?.slice(0, 100) ?? null;
}
