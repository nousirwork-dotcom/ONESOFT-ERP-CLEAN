import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { db } from '../db.js';
import { insertJournalEntry, reserveDocumentNumber, validateAccounts, type DbClient, type PostingLine } from './PostingEngine.js';
import { assertCenter, assertOpenDays } from './postingPipeline.js';
import { cents, refuse, rowsOf } from './fixedAssets.js';

/**
 * Human resources.
 *
 * Pay is by a month of `month_days` (30): an employee who joins or leaves in a
 * month is paid for the days in it, and unpaid leave takes a day's pay a day.
 * Rewards and penalties belong to a month and go into its payroll. An advance
 * is paid back by its instalment from each payroll from its own month until
 * nothing is left. Social insurance is a percent of basic and housing, up to
 * a ceiling. End of service follows the Saudi labour law (articles 84 and 85).
 * A document is a draft until it is posted; advances, payrolls and ends of
 * service write their entries then.
 */

export const SOURCE = 'hr';
export type Kind = 'advance' | 'plan' | 'reward' | 'penalty' | 'leave' | 'payroll' | 'termination';
export const KIND_NAMES: Record<Kind, string> = { advance: 'سند سلفة', plan: 'سند خصائص سلفة', reward: 'سند مكافأة', penalty: 'سند جزاء', leave: 'سند إجازة', payroll: 'سند راتب', termination: 'سند إنهاء خدمة' };
const PREFIX: Record<Kind, string> = { advance: 'HRA-', plan: 'HRS-', reward: 'HRR-', penalty: 'HRP-', leave: 'HRL-', payroll: 'PAY-', termination: 'HRT-' };
export const REASONS = { employer: 'إنهاء من صاحب العمل', contract_end: 'انتهاء العقد', resignation: 'استقالة', article80: 'فصل وفق المادة 80' } as const;
export type Reason = keyof typeof REASONS;
const n = (value: unknown) => Number(value ?? 0);

// ── Days ──
const DAY = 86_400_000;
const time = (day: string) => Date.parse(`${day}T00:00:00Z`);
export const daysBetween = (from: string, to: string) => Math.round((time(to) - time(from)) / DAY) + 1;
export const monthStart = (month: string) => `${month}-01`;
export const monthEnd = (month: string) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };
const max = (a: string, b: string) => (a > b ? a : b); const min = (a: string, b: string) => (a < b ? a : b);
/** Days of [from, to] inside [start, end]. */
export const overlap = (from: string, to: string, start: string, end: string) => { const a = max(from, start); const b = min(to, end); return a > b ? 0 : daysBetween(a, b); };

export type Settings = { salaryExpense: number | null; salaryPayable: number | null; advance: number | null; gosiExpense: number | null; gosiPayable: number | null; eosExpense: number | null; eosPayable: number | null; deduction: number | null; employeeParent: number | null; gosiSaudiEmployee: number; gosiSaudiEmployer: number; gosiForeignEmployer: number; gosiCeiling: number; monthDays: number };
export async function settingsOf(client: DbClient, orgId: number): Promise<Settings> {
  const [s] = await rowsOf(client, sql`SELECT * FROM hr_settings WHERE org_id = ${orgId}`);
  const id = (value: unknown) => (value ? n(value) : null);
  return { salaryExpense: id(s?.salary_expense_account_id), salaryPayable: id(s?.salary_payable_account_id), advance: id(s?.advance_account_id), gosiExpense: id(s?.gosi_expense_account_id), gosiPayable: id(s?.gosi_payable_account_id), eosExpense: id(s?.eos_expense_account_id), eosPayable: id(s?.eos_payable_account_id), deduction: id(s?.deduction_account_id), employeeParent: id(s?.employee_parent_account_id),
    gosiSaudiEmployee: s ? n(s.gosi_saudi_employee) : 9.75, gosiSaudiEmployer: s ? n(s.gosi_saudi_employer) : 11.75, gosiForeignEmployer: s ? n(s.gosi_foreign_employer) : 2, gosiCeiling: s ? n(s.gosi_ceiling) : 45000, monthDays: s ? n(s.month_days) : 30 };
}
const need = (id: number | null, label: string) => { if (!id) throw refuse(`حدد ${label} في إعدادات الموارد البشرية`); return id; };

export type Employee = { id: number; code: string; name: string; groupId: number; warehouseId: number | null; isSaudi: boolean; gosi: boolean; hireDate: string; endDate: string | null; status: string; basic: number; housing: number; transport: number; other: number; annualLeaveDays: number; openingLeaveDays: number; openingLeaveDate: string | null };
export async function employeesOf(client: DbClient, orgId: number, ids?: number[]): Promise<Employee[]> {
  const only = ids ? sql`AND id = ANY(${`{${ids.join(',') || 0}}`}::int[])` : sql``;
  return (await rowsOf(client, sql`SELECT id, code, name, group_id, warehouse_id, is_saudi, gosi, to_char(hire_date, 'YYYY-MM-DD') AS hire, to_char(end_date, 'YYYY-MM-DD') AS ended, status, basic, housing, transport, other_allowance, annual_leave_days, opening_leave_days, to_char(opening_leave_date, 'YYYY-MM-DD') AS opening_day FROM employees WHERE org_id = ${orgId} ${only} ORDER BY code`)).map((e) => ({
    id: n(e.id), code: String(e.code), name: String(e.name), groupId: n(e.group_id), warehouseId: e.warehouse_id ? n(e.warehouse_id) : null, isSaudi: e.is_saudi === true, gosi: e.gosi === true, hireDate: String(e.hire), endDate: e.ended ? String(e.ended) : null, status: String(e.status),
    basic: n(e.basic), housing: n(e.housing), transport: n(e.transport), other: n(e.other_allowance), annualLeaveDays: n(e.annual_leave_days), openingLeaveDays: n(e.opening_leave_days), openingLeaveDate: e.opening_day ? String(e.opening_day) : null,
  }));
}
export const monthlyWage = (e: Employee) => e.basic + e.housing + e.transport + e.other;

/** Annual leave due on `asOf`: what accrued since joining (or the opening balance), less annual leave taken. */
export async function leaveBalance(client: DbClient, e: Employee, asOf: string, exceptDocument = 0) {
  // From the day after the opening balance, or from joining.
  const opening = e.openingLeaveDate && e.openingLeaveDate >= e.hireDate ? e.openingLeaveDate : null;
  const until = e.endDate && e.endDate < asOf ? e.endDate : asOf;
  const days = opening ? daysBetween(opening, until) - 1 : daysBetween(e.hireDate, until);
  const accrued = days > 0 ? (e.annualLeaveDays * days) / 365 : 0;
  const [taken] = await rowsOf(client, sql`SELECT COALESCE(sum(days), 0) AS days FROM hr_documents WHERE employee_id = ${e.id} AND kind = 'leave' AND leave_type = 'annual' AND status = 'posted' AND id <> ${exceptDocument} AND from_date > ${opening ?? '0001-01-01'}::date`);
  return Math.round(((opening ? e.openingLeaveDays : 0) + accrued - Number(taken.days)) * 100) / 100;
}

/**
 * The schedules that take an employee's debt back from pay: advance properties
 * documents (and the older advance documents). A plan made again ends the one it
 * replaces from its own first month. What is left is the plan's amount less what
 * the other payrolls took.
 */
export type Plan = { id: number; employeeId: number; number: string; month: string; amount: number; installment: number; schedule: Record<string, number>; ends: string | null; accountId: number | null; remaining: number; repaid: number };
export async function advancesOf(client: DbClient, employeeIds: number[], exceptPayroll = 0): Promise<Plan[]> {
  return (await rowsOf(client, sql`SELECT d.id, d.employee_id, d.number, d.month, d.amount, d.installment, d.details, d.account_id,
      (SELECT min(r.month) FROM hr_documents r WHERE r.replaces_id = d.id AND r.status = 'posted') AS ends,
      COALESCE((SELECT sum(r.amount) FROM hr_advance_repayments r WHERE r.advance_id = d.id AND r.payroll_id <> ${exceptPayroll}), 0) AS repaid
    FROM hr_documents d WHERE d.kind IN ('advance', 'plan') AND d.status = 'posted' AND d.employee_id = ANY(${`{${employeeIds.join(',') || 0}}`}::int[]) ORDER BY d.month, d.id`))
    .map((a) => { const schedule = Object.fromEntries((((a.details as { schedule?: Array<{ month: string; amount: number }> })?.schedule) ?? []).map((x) => [x.month, n(x.amount)]));
      return { id: n(a.id), employeeId: n(a.employee_id), number: String(a.number), month: String(a.month ?? ''), amount: n(a.amount), installment: n(a.installment), schedule, ends: a.ends ? String(a.ends) : null, accountId: a.account_id ? n(a.account_id) : null, repaid: cents(n(a.repaid)), remaining: cents(n(a.amount) - n(a.repaid)) }; });
}
/** What a plan asks of a month's pay, before what is left and the pay itself limit it. */
export function dueOf(plan: Plan, month: string) {
  if (month < plan.month || (plan.ends && month >= plan.ends) || plan.remaining <= 0) return 0;
  if (Object.keys(plan.schedule).length) return plan.schedule[month] ?? 0;
  return plan.installment || plan.remaining;
}

/** An account's balance and movements: posted entries and what saved documents will post. */
export async function accountStanding(client: DbClient, orgId: number, accountId: number) {
  const rows = await rowsOf(client, sql`SELECT * FROM (
      SELECT to_char(e.entry_date, 'YYYY-MM-DD') AS day, e.entry_number AS number, COALESCE(NULLIF(l.description, ''), e.description) AS description, l.debit, l.credit, true AS posted, e.id
      FROM journal_entry_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE l.org_id = ${orgId} AND l.account_id = ${accountId} AND e.status = 'posted'
      UNION ALL
      SELECT to_char(m.movement_date, 'YYYY-MM-DD'), m.source_doc_number, m.description, m.debit, m.credit, false, m.id
      FROM pending_account_movements m WHERE m.org_id = ${orgId} AND m.account_id = ${accountId} AND m.status = 'unposted') x ORDER BY day, id`);
  const movements = rows.map((r) => ({ date: String(r.day), number: String(r.number ?? ''), description: String(r.description ?? ''), debit: n(r.debit), credit: n(r.credit), posted: r.posted === true }));
  return { balance: cents(movements.reduce((sum, m) => sum + m.debit - m.credit, 0)), debit: cents(movements.reduce((sum, m) => sum + m.debit, 0)), credit: cents(movements.reduce((sum, m) => sum + m.credit, 0)), movements };
}

export type PayLine = { employeeId: number; code: string; name: string; groupId: number; days: number; basic: number; allowances: number; rewards: number; unpaidDays: number; absence: number; penalties: number; advance: number; gosiEmployee: number; gosiEmployer: number; net: number; repayments: Array<{ advanceId: number; amount: number }> };

/** A month's pay for these employees, as it stands on the documents. */
export async function payrollLines(client: DbClient, orgId: number, month: string, filter: { groupId?: number | null; warehouseId?: number | null; employeeIds?: number[] }, exceptPayroll = 0): Promise<PayLine[]> {
  const s = await settingsOf(client, orgId); const start = monthStart(month); const end = monthEnd(month);
  const all = (await employeesOf(client, orgId, filter.employeeIds)).filter((e) => e.hireDate <= end && (!e.endDate || e.endDate >= start) && (!filter.groupId || e.groupId === filter.groupId) && (!filter.warehouseId || e.warehouseId === filter.warehouseId));
  // An employee is paid once a month.
  const paid = new Set((await rowsOf(client, sql`SELECT l.employee_id FROM hr_payroll_lines l JOIN hr_documents d ON d.id = l.document_id WHERE d.org_id = ${orgId} AND d.month = ${month} AND d.id <> ${exceptPayroll}`)).map((r) => n(r.employee_id)));
  const staff = all.filter((e) => !paid.has(e.id)); if (!staff.length) return [];
  const ids = staff.map((e) => e.id); const list = sql`${`{${ids.join(',')}}`}::int[]`;
  const docs = await rowsOf(client, sql`SELECT employee_id, kind, amount, leave_type, to_char(from_date, 'YYYY-MM-DD') AS from_day, to_char(to_date, 'YYYY-MM-DD') AS to_day FROM hr_documents WHERE org_id = ${orgId} AND status = 'posted' AND employee_id = ANY(${list}) AND ((kind IN ('reward', 'penalty') AND month = ${month}) OR (kind = 'leave' AND leave_type = 'unpaid' AND from_date <= ${end}::date AND to_date >= ${start}::date))`);
  const advances = await advancesOf(client, ids, exceptPayroll);
  return staff.map((e) => {
    const from = max(e.hireDate, start); const to = e.endDate ? min(e.endDate, end) : end;
    const days = from === start && to === end ? s.monthDays : Math.min(s.monthDays, daysBetween(from, to));
    const share = days / s.monthDays; const day = monthlyWage(e) / s.monthDays;
    const mine = docs.filter((d) => n(d.employee_id) === e.id);
    const rewards = cents(mine.filter((d) => d.kind === 'reward').reduce((sum, d) => sum + n(d.amount), 0));
    const penalties = cents(mine.filter((d) => d.kind === 'penalty').reduce((sum, d) => sum + n(d.amount), 0));
    const unpaidDays = Math.min(days, mine.filter((d) => d.kind === 'leave').reduce((sum, d) => sum + overlap(String(d.from_day), String(d.to_day), from, to), 0));
    const basic = cents(e.basic * share); const allowances = cents((e.housing + e.transport + e.other) * share); const absence = cents(day * unpaidDays);
    const insured = Math.min(e.basic + e.housing, s.gosiCeiling) * share;
    const gosiEmployee = e.gosi && e.isSaudi ? cents((insured * s.gosiSaudiEmployee) / 100) : 0;
    const gosiEmployer = e.gosi ? cents((insured * (e.isSaudi ? s.gosiSaudiEmployer : s.gosiForeignEmployer)) / 100) : 0;
    // Advances last: they never take the pay below nothing.
    let room = cents(basic + allowances + rewards - absence - penalties - gosiEmployee); const repayments: PayLine['repayments'] = [];
    for (const a of advances.filter((x) => x.employeeId === e.id)) { const take = cents(Math.min(dueOf(a, month), a.remaining, Math.max(0, room))); if (take > 0) { repayments.push({ advanceId: a.id, amount: take }); room = cents(room - take); } }
    const advance = cents(repayments.reduce((sum, r) => sum + r.amount, 0));
    return { employeeId: e.id, code: e.code, name: e.name, groupId: e.groupId, days, basic, allowances, rewards, unpaidDays, absence, penalties, advance, gosiEmployee, gosiEmployer, net: room, repayments };
  });
}

/** End of service by the Saudi labour law: half a month's wage a year for the first five years, a month after; less on resignation. */
export function endOfService(wage: number, hire: string, end: string, reason: Reason) {
  const years = Math.max(0, daysBetween(hire, end) / 365);
  const full = Math.min(years, 5) * (wage / 2) + Math.max(0, years - 5) * wage;
  const part = reason === 'article80' ? 0 : reason !== 'resignation' ? 1 : years < 2 ? 0 : years < 5 ? 1 / 3 : years < 10 ? 2 / 3 : 1;
  return { years: Math.round(years * 1000) / 1000, wage: cents(wage), full: cents(full), part, amount: cents(full * part) };
}

/** Each kind's book type; the old advance documents have none. */
export const BOOK_TYPE: Partial<Record<Kind, string>> = { plan: 'hr_advance_plan', leave: 'hr_leave', reward: 'hr_reward', penalty: 'hr_penalty', termination: 'hr_termination', payroll: 'hr_payroll' };
export async function nextNumber(client: DbClient, orgId: number, kind: Kind, journalId?: number | null) {
  const type = BOOK_TYPE[kind]; const [b] = !journalId && type ? await rowsOf(client, sql`SELECT id FROM document_journals WHERE org_id = ${orgId} AND doc_type = ${type} AND is_active ORDER BY sort_order, id LIMIT 1`) : [];
  const book = journalId ?? (b ? n(b.id) : null);
  if (book) return (await reserveDocumentNumber(book, orgId, client)).number;
  await client.execute(sql`SELECT pg_advisory_xact_lock(7150, ${orgId})`);
  const [row] = await rowsOf(client, sql`SELECT COALESCE(max(substring(number FROM ${`^${PREFIX[kind]}([0-9]{1,9})$`})::bigint), 0) + 1 AS next FROM hr_documents WHERE org_id = ${orgId} AND kind = ${kind}`);
  return `${PREFIX[kind]}${String(n(row.next)).padStart(5, '0')}`;
}

type Doc = { id: number; orgId: number; number: string; kind: Kind; date: string; status: string; employeeId: number | null; month: string | null; amount: number; counter: number | null; entry: number | null; details: Record<string, unknown>; toDate: string | null; leaveType: string | null; fromDate: string | null };
export async function lockDocument(client: DbClient, orgId: number, id: number): Promise<Doc> {
  const [d] = await rowsOf(client, sql`SELECT id, org_id, number, kind, to_char(doc_date, 'YYYY-MM-DD') AS day, status, employee_id, month, amount, counter_account_id, journal_entry_id, details, to_char(from_date, 'YYYY-MM-DD') AS from_day, to_char(to_date, 'YYYY-MM-DD') AS to_day, leave_type FROM hr_documents WHERE id = ${id} AND org_id = ${orgId} FOR UPDATE`);
  if (!d) throw refuse('السند غير موجود', 'NOT_FOUND');
  return { id: n(d.id), orgId: n(d.org_id), number: String(d.number), kind: d.kind as Kind, date: String(d.day), status: String(d.status), employeeId: d.employee_id ? n(d.employee_id) : null, month: d.month ? String(d.month) : null, amount: n(d.amount), counter: d.counter_account_id ? n(d.counter_account_id) : null, entry: d.journal_entry_id ? n(d.journal_entry_id) : null, details: (d.details ?? {}) as Record<string, unknown>, fromDate: d.from_day ? String(d.from_day) : null, toDate: d.to_day ? String(d.to_day) : null, leaveType: d.leave_type ? String(d.leave_type) : null };
}

const line = (accountId: number, debit: number, credit: number, description: string): PostingLine => ({ accountId, accountCode: '', accountName: '', debit: debit.toFixed(4), credit: credit.toFixed(4), description });

async function entryLines(client: DbClient, doc: Doc): Promise<PostingLine[]> {
  const s = await settingsOf(client, doc.orgId); const text = `${KIND_NAMES[doc.kind]} ${doc.number}`;
  if (doc.kind === 'advance') {
    if (doc.details.opening) return [];
    if (!doc.counter) throw refuse('حدد الحساب الذي صُرفت منه السلفة');
    return [line(need(s.advance, 'حساب سلف الموظفين'), doc.amount, 0, text), line(doc.counter, 0, doc.amount, text)];
  }
  if (doc.kind === 'termination') {
    const amount = n(doc.details.amount); if (amount <= 0) return [];
    return [line(need(s.eosExpense, 'حساب مصروف نهاية الخدمة'), amount, 0, text), line(need(s.eosPayable, 'حساب مستحقات نهاية الخدمة'), 0, amount, text)];
  }
  if (doc.kind !== 'payroll') return [];
  const lines = await rowsOf(client, sql`SELECT l.*, g.expense_account_id, g.name AS group_name FROM hr_payroll_lines l JOIN employees e ON e.id = l.employee_id JOIN hr_groups g ON g.id = e.group_id WHERE l.document_id = ${doc.id}`);
  if (!lines.length) throw refuse('السند بدون موظفين');
  const out: PostingLine[] = []; const byAccount = new Map<number, number>(); let employer = 0; let employee = 0; let advance = 0; let penalties = 0; let net = 0;
  for (const l of lines) {
    const earned = n(l.basic) + n(l.allowances) + n(l.rewards) - n(l.absence); const account = l.expense_account_id ? n(l.expense_account_id) : need(s.salaryExpense, 'حساب مصروف الرواتب');
    byAccount.set(account, (byAccount.get(account) ?? 0) + earned); employer += n(l.gosi_employer); employee += n(l.gosi_employee); advance += n(l.advance); penalties += n(l.penalties); net += n(l.net);
  }
  for (const [account, amount] of byAccount) if (cents(amount) > 0) out.push(line(account, cents(amount), 0, `${text} - الرواتب المستحقة`));
  if (cents(employer) > 0) out.push(line(need(s.gosiExpense, 'حساب مصروف التأمينات'), cents(employer), 0, `${text} - حصة المنشأة في التأمينات`));
  if (cents(employer + employee) > 0) out.push(line(need(s.gosiPayable, 'حساب التأمينات المستحقة'), 0, cents(employer + employee), `${text} - التأمينات الاجتماعية`));
  const back = await rowsOf(client, sql`SELECT COALESCE(p.account_id, e.account_id) AS account, e.name, sum(r.amount) AS amount FROM hr_advance_repayments r JOIN hr_documents p ON p.id = r.advance_id JOIN employees e ON e.id = p.employee_id WHERE r.payroll_id = ${doc.id} GROUP BY 1, 2`);
  for (const b of back) if (cents(n(b.amount)) > 0) out.push(line(b.account ? n(b.account) : need(s.advance, 'حساب سلف الموظفين'), 0, cents(n(b.amount)), `${text} - قسط ${String(b.name)}`));
  if (cents(advance - back.reduce((sum, b) => sum + n(b.amount), 0)) !== 0) throw refuse('أقساط السلف في السند لا تطابق جداولها');
  if (cents(penalties) > 0) out.push(line(need(s.deduction, 'حساب الجزاءات والخصومات'), 0, cents(penalties), `${text} - الجزاءات`));
  if (cents(net) > 0) out.push(line(need(s.salaryPayable, 'حساب الرواتب المستحقة'), 0, cents(net), `${text} - صافي الرواتب`));
  return out;
}

/** A document's own checks before it takes effect. */
async function assertPostable(client: DbClient, doc: Doc) {
  if (!doc.employeeId) return;
  const [e] = await employeesOf(client, doc.orgId, [doc.employeeId]);
  if (doc.kind !== 'termination' && e.status === 'terminated' && e.endDate && (doc.fromDate ?? doc.date) > e.endDate) throw refuse(`انتهت خدمة الموظف ${e.name} في ${e.endDate}`);
  if (doc.kind === 'leave' && doc.leaveType === 'annual') {
    const balance = await leaveBalance(client, e, doc.toDate ?? doc.date, doc.id); const days = n((await rowsOf(client, sql`SELECT days FROM hr_documents WHERE id = ${doc.id}`))[0].days);
    if (days > balance + 0.005) throw refuse(`رصيد الإجازات السنوية للموظف ${e.name} ${balance} يوم، والإجازة ${days} يوم`);
  }
  if (doc.kind === 'termination' && e.status === 'terminated') throw refuse(`خدمة الموظف ${e.name} منتهية بالفعل`);
}

/** A payroll of the month already posted for the employee: what changes the month's pay waits for it. */
async function assertNoPostedPayroll(client: DbClient, doc: Doc) {
  if (!doc.employeeId || !['reward', 'penalty', 'leave'].includes(doc.kind)) return;
  const months = doc.kind === 'leave' ? [doc.fromDate!.slice(0, 7), doc.toDate!.slice(0, 7)] : [doc.month!];
  const [paid] = await rowsOf(client, sql`SELECT d.number FROM hr_payroll_lines l JOIN hr_documents d ON d.id = l.document_id WHERE l.employee_id = ${doc.employeeId} AND d.status = 'posted' AND d.month = ANY(${`{${months.join(',')}}`}::text[]) LIMIT 1`);
  if (paid && (doc.kind !== 'leave' || doc.leaveType === 'unpaid')) throw refuse(`راتب الشهر مرحّل في ${String(paid.number)}. فك ترحيله أولًا`, 'CONFLICT');
}

export async function postDocument(user: { id: number; orgId: number }, id: number) {
  return db.transaction(async (tx) => {
    const client = tx as unknown as DbClient; await assertCenter(client);
    const doc = await lockDocument(client, user.orgId, id);
    if (doc.status === 'posted') throw refuse('السند مرحّل بالفعل', 'CONFLICT');
    await assertOpenDays(client, user.orgId, doc.date); await assertPostable(client, doc); await assertNoPostedPayroll(client, doc);
    const lines = await entryLines(client, doc);
    let entry: { id: number; entryNumber: string } | null = null;
    if (lines.length) {
      await validateAccounts(lines.map((l) => l.accountId), client);
      entry = await insertJournalEntry({ orgId: user.orgId, userId: user.id, date: new Date(`${doc.date}T12:00:00`), description: `${KIND_NAMES[doc.kind]} ${doc.number}`, reference: doc.number, sourceDocType: SOURCE, sourceDocId: doc.id, sourceDocNumber: doc.number, lines, tx: client });
    }
    await client.execute(sql`UPDATE hr_documents SET status = 'posted', posted_at = now(), journal_entry_id = ${entry?.id ?? null} WHERE id = ${doc.id}`);
    if (doc.kind === 'termination') await client.execute(sql`UPDATE employees SET status = 'terminated', end_date = ${doc.toDate}::date WHERE id = ${doc.employeeId}`);
    return { entryNumber: entry?.entryNumber ?? null };
  });
}

export async function unpostDocument(user: { id: number; orgId: number }, id: number, reason = '') {
  return db.transaction(async (tx) => {
    const client = tx as unknown as DbClient; await assertCenter(client);
    const doc = await lockDocument(client, user.orgId, id);
    if (doc.status !== 'posted') throw refuse('السند غير مرحّل', 'CONFLICT');
    await assertOpenDays(client, user.orgId, doc.date); await assertNoPostedPayroll(client, doc);
    if (doc.kind === 'advance' || doc.kind === 'plan') { const [repaid] = await rowsOf(client, sql`SELECT d.number FROM hr_advance_repayments r JOIN hr_documents d ON d.id = r.payroll_id WHERE r.advance_id = ${doc.id} LIMIT 1`); if (repaid) throw refuse(`سُدد من السلفة في ${String(repaid.number)}. احذف السداد أولًا`, 'CONFLICT'); }
    const deleted = doc.entry ? await rowsOf(client, sql`DELETE FROM journal_entries WHERE id = ${doc.entry} AND org_id = ${user.orgId} RETURNING id, entry_number, journal_id`) : [];
    await client.execute(sql`UPDATE hr_documents SET status = 'draft', posted_at = NULL, journal_entry_id = NULL WHERE id = ${doc.id}`);
    if (doc.kind === 'termination') await client.execute(sql`UPDATE employees SET status = 'active', end_date = NULL WHERE id = ${doc.employeeId}`);
    await client.execute(sql`INSERT INTO unpost_audit (org_id, posting_batch_id, source_document_type, source_document_id, source_document_number, user_id, reason, deleted_documents)
      VALUES (${user.orgId}, ${randomUUID()}, ${SOURCE}, ${doc.id}, ${doc.number}, ${user.id}, ${reason || null}, ${JSON.stringify(deleted.map((e) => ({ documentType: 'journal_entry', documentId: n(e.id), documentNumber: String(e.entry_number), journalId: e.journal_id ?? null })))}::jsonb)`);
    return { success: true };
  });
}
