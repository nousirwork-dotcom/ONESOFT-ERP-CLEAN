import { TRPCError } from '@trpc/server';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { protectedProcedure, router } from '../trpc.js';
import { db } from '../db.js';
import { isAdmin } from '../lib/permissions.js';
// Its changes are open to anyone in lib/permissions.ts: each screen's right is checked here (allow).

/**
 * Help & services screens that keep their own records: rental contracts and their dues,
 * the follow-up log of customers, and internal notes. Nothing here touches the accounts or the stock.
 */

type HsUser = { id: number; orgId: number; role: string; extraPermissions?: Record<string, boolean> | null };
type HsScreen = 'hs_rentals' | 'hs_customers' | 'hs_notes';
const TITLES: Record<HsScreen, string> = { hs_rentals: 'الإيجارات والعقود', hs_customers: 'متابعة العملاء', hs_notes: 'الملاحظات' };

/** The screen's right, as the login gives it (auth.ts answers extraPermissions from the user's rights). */
export const mayUse = (user: HsUser, screen: HsScreen) => isAdmin(user) || user.extraPermissions?.[screen] === true;
function allow(user: HsUser, screen: HsScreen) {
  if (!mayUse(user, screen)) throw new TRPCError({ code: 'FORBIDDEN', message: `ليس لديك صلاحية شاشة ${TITLES[screen]}` });
}
const refuse = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message });
const id = z.number().int().positive();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'أدخل التاريخ').refine((value) => !Number.isNaN(Date.parse(value)), 'التاريخ غير صحيح');
const rows = async (query: ReturnType<typeof sql>) => (await db.execute(query)).rows as Array<Record<string, any>>;
const today = () => new Date().toLocaleDateString('en-CA');
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

// ─── Rentals ──────────────────────────────────────────────────────────────────

export const EVERY = { month: 1, quarter: 3, half: 6, year: 12 } as const;
type Every = keyof typeof EVERY;

/** The day `months` after `start`, kept on the start's day of month (the 31st falls back to the month's last day). */
function addMonths(start: string, months: number) {
  const [y, m, d] = start.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last))).toISOString().slice(0, 10);
}

/** The contract's dues: one at its start and one each period after, while before its end. */
export function duesOf(startOn: string, endOn: string, every: Every) {
  const dues: string[] = [];
  for (let n = 0; n < 1200; n++) {
    const due = addMonths(startOn, n * EVERY[every]);
    if (due > endOn || (n > 0 && due === endOn)) break;
    dues.push(due);
  }
  return dues;
}

type Contract = Record<string, any>;
/** A contract with its schedule and where it stands today. */
function standing(contract: Contract, payments: Array<{ dueOn: string; amount: number }>, now = today()) {
  const amount = Number(contract.amount);
  const schedule = duesOf(contract.start_on, contract.end_on, contract.every as Every).map((dueOn) => {
    const paid = payments.filter((p) => p.dueOn === dueOn).reduce((sum, p) => sum + p.amount, 0);
    return { dueOn, amount, paid, left: Math.max(0, Math.round((amount - paid) * 100) / 100) };
  });
  const open = schedule.filter((due) => due.left > 0.004);
  const late = open.filter((due) => due.dueOn < now);
  const next = open.find((due) => due.dueOn >= now) ?? null;
  const ended = contract.ended_at !== null || contract.end_on < now;
  const daysToEnd = daysBetween(now, contract.end_on);
  const status = contract.ended_at !== null ? 'ended' : late.length ? 'late' : contract.end_on < now ? 'expired'
    : daysToEnd <= Math.max(30, Number(contract.days_before)) ? 'ending' : next && daysBetween(now, next.dueOn) <= Number(contract.days_before) ? 'due' : 'running';
  return {
    schedule,
    summary: {
      total: schedule.reduce((sum, due) => sum + due.amount, 0),
      paid: schedule.reduce((sum, due) => sum + due.paid, 0),
      lateCount: late.length,
      lateAmount: late.reduce((sum, due) => sum + due.left, 0),
      nextDue: next?.dueOn ?? null,
      nextAmount: next?.left ?? null,
      daysToNext: next ? daysBetween(now, next.dueOn) : null,
      daysToEnd,
      ended,
      status: status as 'ended' | 'late' | 'expired' | 'ending' | 'due' | 'running',
    },
  };
}

async function contractsOf(orgId: number, onlyId?: number) {
  const contracts = await rows(sql`
    SELECT r.*, to_char(r.start_on, 'YYYY-MM-DD') AS start_on, to_char(r.end_on, 'YYYY-MM-DD') AS end_on, u.name AS created_by_name
    FROM hs_rentals r LEFT JOIN users u ON u.id = r.created_by
    WHERE r.org_id = ${orgId} ${onlyId ? sql`AND r.id = ${onlyId}` : sql``} ORDER BY r.ended_at IS NOT NULL, r.end_on, r.id`);
  const ids = contracts.map((c) => Number(c.id));
  const payments = ids.length ? await rows(sql`
    SELECT p.id, p.rental_id, to_char(p.due_on, 'YYYY-MM-DD') AS due_on, to_char(p.paid_on, 'YYYY-MM-DD') AS paid_on, p.amount, p.note, u.name AS by_name
    FROM hs_rental_payments p LEFT JOIN users u ON u.id = p.created_by WHERE p.rental_id = ANY(${`{${ids.join(',')}}`}::int[]) ORDER BY p.paid_on, p.id`) : [];
  return contracts.map((c) => {
    const own = payments.filter((p) => Number(p.rental_id) === Number(c.id))
      .map((p) => ({ id: Number(p.id), dueOn: String(p.due_on), paidOn: String(p.paid_on), amount: Number(p.amount), note: String(p.note), by: p.by_name as string | null }));
    const { schedule, summary } = standing(c, own);
    return {
      id: Number(c.id), side: c.side as 'out' | 'in', contractNo: String(c.contract_no), partyName: String(c.party_name), partyPhone: String(c.party_phone),
      property: String(c.property), startOn: String(c.start_on), endOn: String(c.end_on), amount: Number(c.amount), every: c.every as Every,
      daysBefore: Number(c.days_before), notes: String(c.notes), endedAt: c.ended_at as Date | null, createdBy: c.created_by_name as string | null,
      ...summary, schedule, payments: own,
    };
  });
}

/** What the bell shows: dues within their notice, late dues, and contracts near their end. */
export async function rentalAlerts(user: HsUser) {
  if (!mayUse(user, 'hs_rentals')) return [];
  const contracts = (await contractsOf(user.orgId)).filter((c) => !c.endedAt);
  return contracts.flatMap((c) => {
    const who = `${c.side === 'out' ? 'المستأجر' : 'المؤجر'} ${c.partyName}${c.property ? ` — ${c.property}` : ''}`;
    const out: Array<{ id: string; urgent: boolean; title: string; detail: string }> = [];
    if (c.lateCount) out.push({ id: `rental:${c.id}:late:${c.lateCount}`, urgent: true, title: `إيجار متأخر: ${who}`, detail: `${c.lateCount === 1 ? "دفعة واحدة متأخرة" : c.lateCount === 2 ? "دفعتان متأخرتان" : `${c.lateCount} دفعات متأخرة`} بمبلغ ${c.lateAmount.toLocaleString('en-US')}` });
    else if (c.nextDue && c.daysToNext !== null && c.daysToNext <= c.daysBefore) out.push({ id: `rental:${c.id}:due:${c.nextDue}`, urgent: c.daysToNext <= 0, title: `${c.side === 'out' ? 'تحصيل' : 'سداد'} إيجار: ${who}`, detail: `الدفعة ${c.nextDue} بمبلغ ${(c.nextAmount ?? 0).toLocaleString('en-US')}${c.daysToNext === 0 ? '، اليوم' : `، بعد ${c.daysToNext} يوم`}` });
    if (c.daysToEnd >= 0 && c.daysToEnd <= Math.max(30, c.daysBefore)) out.push({ id: `rental:${c.id}:end:${c.endOn}`, urgent: c.daysToEnd <= 7, title: `عقد ينتهي: ${who}`, detail: `ينتهي ${c.endOn}، بعد ${c.daysToEnd} يوم` });
    else if (c.daysToEnd < 0 && c.daysToEnd >= -30) out.push({ id: `rental:${c.id}:expired:${c.endOn}`, urgent: true, title: `عقد منتهٍ: ${who}`, detail: `انتهى ${c.endOn}؛ جدّده أو أنهِه` });
    return out;
  });
}

const rentalInput = z.object({
  id: id.optional(),
  side: z.enum(['out', 'in']),
  contractNo: z.string().trim().max(60).default(''),
  partyName: z.string().trim().min(1, 'أدخل اسم الطرف الآخر').max(200),
  partyPhone: z.string().trim().max(40).default(''),
  property: z.string().trim().max(300).default(''),
  startOn: day,
  endOn: day,
  amount: z.number().min(0, 'المبلغ لا يكون سالبًا').max(1e12),
  every: z.enum(['month', 'quarter', 'half', 'year']),
  daysBefore: z.number().int().min(0).max(90).default(7),
  notes: z.string().max(4000).default(''),
});

const rentalsRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    allow(ctx.user, 'hs_rentals');
    return (await contractsOf(ctx.user.orgId)).map(({ schedule: _s, payments: _p, ...c }) => c);
  }),
  get: protectedProcedure.input(z.object({ id })).query(async ({ ctx, input }) => {
    allow(ctx.user, 'hs_rentals');
    const [contract] = await contractsOf(ctx.user.orgId, input.id);
    if (!contract) throw refuse('العقد غير موجود');
    return contract;
  }),
  save: protectedProcedure.input(rentalInput).mutation(async ({ ctx, input }) => {
    allow(ctx.user, 'hs_rentals');
    if (input.endOn <= input.startOn) throw refuse('تاريخ نهاية العقد يجب أن يكون بعد بدايته');
    if (input.id) {
      const [found] = await rows(sql`SELECT id FROM hs_rentals WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`);
      if (!found) throw refuse('العقد غير موجود');
      // A due already paid must stay a due of the contract.
      const dues = new Set(duesOf(input.startOn, input.endOn, input.every));
      const paid = await rows(sql`SELECT DISTINCT to_char(due_on, 'YYYY-MM-DD') AS due_on FROM hs_rental_payments WHERE rental_id = ${input.id}`);
      const lost = paid.map((p) => String(p.due_on)).filter((due) => !dues.has(due));
      if (lost.length) throw refuse(`لا يمكن تغيير مواعيد العقد: توجد دفعات مسددة عن ${lost.join('، ')} لا تقع في الجدول الجديد؛ احذف سدادها أولًا`);
      await db.execute(sql`UPDATE hs_rentals SET side = ${input.side}, contract_no = ${input.contractNo}, party_name = ${input.partyName}, party_phone = ${input.partyPhone},
        property = ${input.property}, start_on = ${input.startOn}, end_on = ${input.endOn}, amount = ${input.amount}, every = ${input.every}, days_before = ${input.daysBefore}, notes = ${input.notes}
        WHERE id = ${input.id}`);
      return { id: input.id };
    }
    const [saved] = await rows(sql`INSERT INTO hs_rentals (org_id, side, contract_no, party_name, party_phone, property, start_on, end_on, amount, every, days_before, notes, created_by)
      VALUES (${ctx.user.orgId}, ${input.side}, ${input.contractNo}, ${input.partyName}, ${input.partyPhone}, ${input.property}, ${input.startOn}, ${input.endOn}, ${input.amount}, ${input.every}, ${input.daysBefore}, ${input.notes}, ${ctx.user.id}) RETURNING id`);
    return { id: Number(saved.id) };
  }),
  /** Records a payment against one of the contract's dues; more than what is left of it is refused. */
  pay: protectedProcedure.input(z.object({ rentalId: id, dueOn: day, paidOn: day, amount: z.number().positive('أدخل المبلغ'), note: z.string().trim().max(300).default('') })).mutation(async ({ ctx, input }) => {
    allow(ctx.user, 'hs_rentals');
    const [contract] = await contractsOf(ctx.user.orgId, input.rentalId);
    if (!contract) throw refuse('العقد غير موجود');
    if (contract.endedAt) throw refuse('العقد منتهٍ؛ أعد فتحه أولًا');
    const due = contract.schedule.find((d) => d.dueOn === input.dueOn);
    if (!due) throw refuse('الدفعة ليست من جدول العقد');
    if (input.amount > due.left + 0.004) throw refuse(`المتبقي من هذه الدفعة ${due.left.toLocaleString('en-US')} فقط`);
    await db.execute(sql`INSERT INTO hs_rental_payments (rental_id, due_on, paid_on, amount, note, created_by) VALUES (${input.rentalId}, ${input.dueOn}, ${input.paidOn}, ${input.amount}, ${input.note}, ${ctx.user.id})`);
    return { success: true };
  }),
  removePayment: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    allow(ctx.user, 'hs_rentals');
    const [found] = await rows(sql`SELECT p.id FROM hs_rental_payments p JOIN hs_rentals r ON r.id = p.rental_id WHERE p.id = ${input.id} AND r.org_id = ${ctx.user.orgId}`);
    if (!found) throw refuse('السداد غير موجود');
    await db.execute(sql`DELETE FROM hs_rental_payments WHERE id = ${input.id}`);
    return { success: true };
  }),
  setEnded: protectedProcedure.input(z.object({ id, ended: z.boolean() })).mutation(async ({ ctx, input }) => {
    allow(ctx.user, 'hs_rentals');
    await db.execute(sql`UPDATE hs_rentals SET ended_at = ${input.ended ? sql`now()` : sql`NULL`} WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`);
    return { success: true };
  }),
  remove: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    allow(ctx.user, 'hs_rentals');
    const [found] = await rows(sql`SELECT r.created_by, (SELECT count(*) FROM hs_rental_payments p WHERE p.rental_id = r.id) AS payments FROM hs_rentals r WHERE r.id = ${input.id} AND r.org_id = ${ctx.user.orgId}`);
    if (!found) throw refuse('العقد غير موجود');
    if (Number(found.payments) > 0 && !isAdmin(ctx.user)) throw refuse('العقد عليه دفعات مسددة؛ حذفه للمدير فقط، أو أنهِ العقد بدلًا من حذفه');
    await db.execute(sql`DELETE FROM hs_rentals WHERE id = ${input.id}`);
    return { success: true };
  }),
});

// ─── Customer follow-up ───────────────────────────────────────────────────────

const KINDS = ['call', 'visit', 'whatsapp', 'email', 'meeting', 'other'] as const;

async function followupsOf(orgId: number, where: ReturnType<typeof sql>, limit = 500) {
  return (await rows(sql`
    SELECT f.id, f.customer_id, c.name AS customer, COALESCE(NULLIF(c.whatsapp_phone, ''), c.phone, '') AS phone, to_char(f.contact_on, 'YYYY-MM-DD') AS contact_on, f.kind, f.note,
      to_char(f.next_on, 'YYYY-MM-DD') AS next_on, f.next_done_at, f.next_on - current_date AS days, f.created_by, u.name AS by_name
    FROM hs_followups f JOIN customers c ON c.id = f.customer_id LEFT JOIN users u ON u.id = f.created_by
    WHERE f.org_id = ${orgId} AND ${where} ORDER BY f.contact_on DESC, f.id DESC LIMIT ${limit}`)).map((r) => ({
    id: Number(r.id), customerId: Number(r.customer_id), customer: String(r.customer), phone: String(r.phone), contactOn: String(r.contact_on), kind: r.kind as (typeof KINDS)[number],
    note: String(r.note), nextOn: r.next_on as string | null, nextDone: r.next_done_at !== null, days: r.days === null ? null : Number(r.days), createdBy: r.created_by as number | null, by: r.by_name as string | null,
  }));
}

/** Planned contacts that are due, for the bell. */
export async function followupAlerts(user: HsUser) {
  if (!mayUse(user, 'hs_customers')) return [];
  return (await followupsOf(user.orgId, sql`f.next_on IS NOT NULL AND f.next_done_at IS NULL AND f.next_on <= current_date + 1`, 100)).map((f) => ({
    id: `followup:${f.id}:${f.nextOn}:${(f.days ?? 0) < 0 ? 'late' : 'due'}`, urgent: (f.days ?? 0) <= 0,
    title: `متابعة العميل ${f.customer}`, detail: `موعد التواصل ${f.nextOn}${(f.days ?? 0) < 0 ? `، متأخر ${-(f.days ?? 0)} يوم` : f.days === 0 ? '، اليوم' : '، غدًا'}${f.note ? `. ${f.note.slice(0, 80)}` : ''}`,
  }));
}

const followupsRouter = router({
  list: protectedProcedure.input(z.object({ customerId: id.optional() }).optional()).query(async ({ ctx, input }) => {
    allow(ctx.user, 'hs_customers');
    return followupsOf(ctx.user.orgId, input?.customerId ? sql`f.customer_id = ${input.customerId}` : sql`true`);
  }),
  /** The contacts planned and not yet done, the earliest first. */
  planned: protectedProcedure.query(async ({ ctx }) => {
    allow(ctx.user, 'hs_customers');
    return (await followupsOf(ctx.user.orgId, sql`f.next_on IS NOT NULL AND f.next_done_at IS NULL`)).sort((a, b) => (a.nextOn ?? '').localeCompare(b.nextOn ?? ''));
  }),
  save: protectedProcedure.input(z.object({
    id: id.optional(), customerId: id, contactOn: day, kind: z.enum(KINDS), note: z.string().trim().min(1, 'اكتب ما تم مع العميل').max(4000), nextOn: day.nullable().default(null),
  })).mutation(async ({ ctx, input }) => {
    allow(ctx.user, 'hs_customers');
    const [customer] = await rows(sql`SELECT id FROM customers WHERE id = ${input.customerId} AND org_id = ${ctx.user.orgId}`);
    if (!customer) throw refuse('العميل غير موجود');
    if (input.nextOn && input.nextOn < input.contactOn) throw refuse('موعد المتابعة التالية لا يسبق تاريخ التواصل');
    if (input.id) {
      const [found] = await rows(sql`SELECT created_by FROM hs_followups WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`);
      if (!found) throw refuse('المتابعة غير موجودة');
      if (!isAdmin(ctx.user) && Number(found.created_by) !== ctx.user.id) throw refuse('تعديل المتابعة لمن سجّلها أو للمدير');
      await db.execute(sql`UPDATE hs_followups SET customer_id = ${input.customerId}, contact_on = ${input.contactOn}, kind = ${input.kind}, note = ${input.note}, next_on = ${input.nextOn} WHERE id = ${input.id}`);
      return { id: input.id };
    }
    const [saved] = await rows(sql`INSERT INTO hs_followups (org_id, customer_id, contact_on, kind, note, next_on, created_by)
      VALUES (${ctx.user.orgId}, ${input.customerId}, ${input.contactOn}, ${input.kind}, ${input.note}, ${input.nextOn}, ${ctx.user.id}) RETURNING id`);
    return { id: Number(saved.id) };
  }),
  setDone: protectedProcedure.input(z.object({ id, done: z.boolean() })).mutation(async ({ ctx, input }) => {
    allow(ctx.user, 'hs_customers');
    await db.execute(sql`UPDATE hs_followups SET next_done_at = ${input.done ? sql`now()` : sql`NULL`} WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`);
    return { success: true };
  }),
  remove: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    allow(ctx.user, 'hs_customers');
    const [found] = await rows(sql`SELECT created_by FROM hs_followups WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`);
    if (!found) throw refuse('المتابعة غير موجودة');
    if (!isAdmin(ctx.user) && Number(found.created_by) !== ctx.user.id) throw refuse('حذف المتابعة لمن سجّلها أو للمدير');
    await db.execute(sql`DELETE FROM hs_followups WHERE id = ${input.id}`);
    return { success: true };
  }),
});

// ─── Notes ────────────────────────────────────────────────────────────────────

/** A user sees their own notes and the shared ones; a manager sees all. */
const notesSeen = (user: HsUser) => (isAdmin(user) ? sql`true` : sql`(n.created_by = ${user.id} OR n.shared)`);

const notesRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    allow(ctx.user, 'hs_notes');
    return (await rows(sql`SELECT n.*, u.name AS by_name FROM hs_notes n LEFT JOIN users u ON u.id = n.created_by
      WHERE n.org_id = ${ctx.user.orgId} AND ${notesSeen(ctx.user)} ORDER BY n.pinned DESC, n.updated_at DESC LIMIT 1000`)).map((n) => ({
      id: Number(n.id), title: String(n.title), body: String(n.body), color: n.color as 'yellow' | 'blue' | 'green' | 'rose' | 'grey', pinned: Boolean(n.pinned), shared: Boolean(n.shared),
      mine: Number(n.created_by) === ctx.user.id, by: n.by_name as string | null, updatedAt: n.updated_at as Date,
    }));
  }),
  save: protectedProcedure.input(z.object({
    id: id.optional(), title: z.string().trim().max(200).default(''), body: z.string().max(20000).default(''), color: z.enum(['yellow', 'blue', 'green', 'rose', 'grey']).default('yellow'),
    pinned: z.boolean().default(false), shared: z.boolean().default(false),
  })).mutation(async ({ ctx, input }) => {
    allow(ctx.user, 'hs_notes');
    if (!input.title && !input.body.trim()) throw refuse('اكتب عنوان الملاحظة أو نصها');
    if (input.id) {
      const [found] = await rows(sql`SELECT created_by FROM hs_notes WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`);
      if (!found) throw refuse('الملاحظة غير موجودة');
      if (!isAdmin(ctx.user) && Number(found.created_by) !== ctx.user.id) throw refuse('تعديل الملاحظة لكاتبها أو للمدير');
      await db.execute(sql`UPDATE hs_notes SET title = ${input.title}, body = ${input.body}, color = ${input.color}, pinned = ${input.pinned}, shared = ${input.shared}, updated_at = now() WHERE id = ${input.id}`);
      return { id: input.id };
    }
    const [saved] = await rows(sql`INSERT INTO hs_notes (org_id, title, body, color, pinned, shared, created_by)
      VALUES (${ctx.user.orgId}, ${input.title}, ${input.body}, ${input.color}, ${input.pinned}, ${input.shared}, ${ctx.user.id}) RETURNING id`);
    return { id: Number(saved.id) };
  }),
  remove: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    allow(ctx.user, 'hs_notes');
    const [found] = await rows(sql`SELECT created_by FROM hs_notes WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`);
    if (!found) throw refuse('الملاحظة غير موجودة');
    if (!isAdmin(ctx.user) && Number(found.created_by) !== ctx.user.id) throw refuse('حذف الملاحظة لكاتبها أو للمدير');
    await db.execute(sql`DELETE FROM hs_notes WHERE id = ${input.id}`);
    return { success: true };
  }),
});

export const helpServicesRouter = router({ rentals: rentalsRouter, followups: followupsRouter, notes: notesRouter });
