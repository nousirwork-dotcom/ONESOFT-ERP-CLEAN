import { TRPCError } from '@trpc/server';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { protectedProcedure, router } from '../trpc.js';
import { db } from '../db.js';
import { can, isAdmin, rightsOf, type PermissionUser } from '../lib/permissions.js';
import { addressOf } from '../services/messageChannels.js';

const id = z.number().int().positive();
const refuse = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message });

/** Managers see all; others see what is theirs, and what names no one: work for everyone, promises for who deals with customers' accounts. */
async function visible(user: PermissionUser) {
  if (isAdmin(user)) return sql`true`;
  const rights = await rightsOf(user);
  const accounts = !rights.branches.length && (can(rights, 'customers', 'view') || can(rights, 'reports', 'view'));
  return sql`(r.created_by = ${user.id} OR r.for_user_id = ${user.id} OR (r.for_user_id IS NULL AND (r.kind = 'task' OR ${accounts})))`;
}

export type Reminder = {
  id: number; kind: 'promise' | 'task'; title: string; customerId: number | null; customer: string | null; phone: string; amount: number | null; paid: number; kept: boolean;
  dueOn: string; days: number; daysBefore: number; repeat: 'none' | 'week' | 'month' | 'year'; forUserId: number | null; forUser: string | null; done: boolean;
};
export async function remindersOf(user: PermissionUser, dueOnly = false): Promise<Reminder[]> {
  const { rows } = await db.execute(sql`
    SELECT r.*, to_char(r.due_on, 'YYYY-MM-DD') AS day, r.due_on - current_date AS days, c.name AS customer, COALESCE(NULLIF(c.whatsapp_phone, ''), c.phone, '') AS phone, u.name AS for_user, COALESCE(p.paid, 0) AS paid
    FROM reminders r LEFT JOIN customers c ON c.id = r.customer_id LEFT JOIN users u ON u.id = r.for_user_id
    LEFT JOIN LATERAL (SELECT sum(COALESCE(v.party_amount, v.amount * v.base_rate)) AS paid FROM receipt_vouchers v
      WHERE r.kind = 'promise' AND v.org_id = r.org_id AND v.customer_id = r.customer_id AND v.created_at >= r.created_at AND (v.is_posted OR NOT onesoft_is_held('receipt', v.id))) p ON true
    WHERE r.org_id = ${user.orgId} AND ${await visible(user)} AND ${dueOnly ? sql`r.done_at IS NULL AND r.due_on - r.days_before <= current_date` : sql`(r.done_at IS NULL OR r.done_at > now() - interval '60 days')`}
    ORDER BY r.done_at IS NOT NULL, r.due_on, r.id LIMIT 500`);
  return rows.map((row) => {
    const amount = row.amount === null ? null : Number(row.amount); const paid = Number(row.paid);
    return {
      id: Number(row.id), kind: row.kind as Reminder['kind'], title: String(row.title), customerId: row.customer_id as number | null, customer: row.customer as string | null, phone: String(row.phone), amount, paid,
      kept: row.kind === 'promise' && paid > 0 && paid >= (amount ?? 0) - 0.005, dueOn: String(row.day), days: Number(row.days), daysBefore: Number(row.days_before), repeat: row.repeat as Reminder['repeat'],
      forUserId: row.for_user_id as number | null, forUser: row.for_user as string | null, done: row.done_at !== null,
    };
  });
}

/** A row the user may change: their own, or any for a manager. */
async function mine(user: PermissionUser, reminderId: number) {
  const { rows: [row] } = await db.execute(sql`SELECT r.* FROM reminders r WHERE r.id = ${reminderId} AND r.org_id = ${user.orgId} AND ${await visible(user)}`);
  if (!row) throw refuse('التذكير غير موجود');
  return row;
}

export const remindersRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    const [rows, { rows: [org] }] = await Promise.all([remindersOf(ctx.user), db.execute(sql`SELECT name FROM organizations WHERE id = ${ctx.user.orgId}`)]);
    const money = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 2 });
    return rows.map(({ phone, ...row }) => {
      const to = row.kind === 'promise' && !row.kept && !row.done ? addressOf('whatsapp', phone) : '';
      const text = `عزيزي ${row.customer}،\nتذكير ودي بموعد السداد المتفق عليه ${row.dueOn}${row.amount ? `، والمتبقي منه ${money(row.amount - row.paid)}` : ''}.\nشكراً لتعاونكم.\n\n${org?.name ?? ''}`;
      return { ...row, whatsappUrl: to && `https://wa.me/${to}?text=${encodeURIComponent(text)}` };
    });
  }),
  /** Who can be reminded. */
  people: protectedProcedure.query(async ({ ctx }) => (await db.execute(sql`SELECT id, name FROM users WHERE org_id = ${ctx.user.orgId} AND is_active ORDER BY name`)).rows as Array<{ id: number; name: string }>),
  save: protectedProcedure.input(z.object({
    id: id.optional(), kind: z.enum(['promise', 'task']), title: z.string().trim().max(300).default(''), customerId: id.nullable().default(null), amount: z.number().positive('المبلغ يجب أن يكون أكبر من صفر').nullable().default(null),
    dueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'اختر التاريخ').refine((day) => !Number.isNaN(Date.parse(day)), 'التاريخ غير صحيح'), daysBefore: z.number().int().min(0).max(60).default(0), repeat: z.enum(['none', 'week', 'month', 'year']).default('none'), forUserId: id.nullable().default(null),
  })).mutation(async ({ ctx, input }) => {
    const { orgId } = ctx.user;
    if (input.kind === 'task' && !input.title) throw refuse('اكتب نص التذكير');
    if (input.kind === 'promise' && !input.customerId) throw refuse('اختر العميل');
    const { rows: [found] } = await db.execute(sql`SELECT (${input.customerId}::int IS NULL OR EXISTS (SELECT 1 FROM customers WHERE id = ${input.customerId} AND org_id = ${orgId})) AND (${input.forUserId}::int IS NULL OR EXISTS (SELECT 1 FROM users WHERE id = ${input.forUserId} AND org_id = ${orgId})) AS ok`);
    if (!found.ok) throw refuse('العميل أو المستخدم غير موجود');
    if (input.id) await mine(ctx.user, input.id);
    const repeat = input.kind === 'promise' ? 'none' : input.repeat;
    const { rows: [saved] } = await db.execute(input.id
      ? sql`UPDATE reminders SET kind = ${input.kind}, title = ${input.title}, customer_id = ${input.customerId}, amount = ${input.amount}, due_on = ${input.dueOn}, days_before = ${input.daysBefore}, repeat = ${repeat}, for_user_id = ${input.forUserId} WHERE id = ${input.id} RETURNING id`
      : sql`INSERT INTO reminders (org_id, kind, title, customer_id, amount, due_on, days_before, repeat, for_user_id, created_by) VALUES (${orgId}, ${input.kind}, ${input.title}, ${input.customerId}, ${input.amount}, ${input.dueOn}, ${input.daysBefore}, ${repeat}, ${input.forUserId}, ${ctx.user.id}) RETURNING id`);
    return { id: Number(saved.id) };
  }),
  /** A repeated one moves to its next day instead of closing. */
  setDone: protectedProcedure.input(z.object({ id, done: z.boolean() })).mutation(async ({ ctx, input }) => {
    const row = await mine(ctx.user, input.id);
    if (input.done && row.repeat !== 'none') {
      const step = `1 ${row.repeat}`;
      await db.execute(sql`UPDATE reminders SET due_on = (SELECT d::date FROM generate_series(1, 2000) n, LATERAL (SELECT reminders.due_on + n * ${step}::interval AS d) x WHERE d > current_date ORDER BY n LIMIT 1) WHERE id = ${input.id}`);
    } else await db.execute(sql`UPDATE reminders SET done_at = ${input.done ? sql`now()` : sql`NULL`} WHERE id = ${input.id}`);
    return { success: true };
  }),
  remove: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    const row = await mine(ctx.user, input.id);
    if (!isAdmin(ctx.user) && Number(row.created_by) !== ctx.user.id) throw refuse('الحذف لمن أنشأ التذكير أو للمدير');
    await db.execute(sql`DELETE FROM reminders WHERE id = ${input.id}`);
    return { success: true };
  }),
});
