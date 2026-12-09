import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { router, protectedProcedure } from '../trpc.js';
import { db } from '../db.js';
import type { DbClient } from '../services/PostingEngine.js';
import { cents, refuse, rowsOf } from '../services/fixedAssets.js';
import {
  accountStanding, advancesOf, daysBetween, dueOf, employeesOf, endOfService, KIND_NAMES, leaveBalance, lockDocument, monthlyWage, nextNumber, payrollLines,
  postDocument, REASONS, settingsOf, unpostDocument, type Kind, type Reason,
} from '../services/hr.js';

/** Human resources: settings, groups, jobs, employees, their documents, payroll, end of service and reports. */
const id = z.number().int().positive();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'التاريخ غير صحيح');
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'الشهر غير صحيح');
const money = z.number().min(0).max(1e11);
const account = id.nullable();
const text = (max: number) => z.string().trim().max(max).default('');
const n = (value: unknown) => Number(value ?? 0);
const near = (a: number, b: number) => Math.abs(a - b) < 0.005;
const optionalDay = day.nullable().default(null);

async function own(client: DbClient, orgId: number, table: 'hr_groups' | 'hr_jobs' | 'employees' | 'warehouses' | 'chart_of_accounts', ids: Array<number | null | undefined>) {
  const asked = [...new Set(ids.filter((one): one is number => !!one))]; if (!asked.length) return;
  const rows = await rowsOf(client, sql`SELECT id FROM ${sql.identifier(table)} WHERE org_id = ${orgId} AND id = ANY(${`{${asked.join(',')}}`}::int[])`);
  if (rows.length !== asked.length) throw refuse('بيانات غير موجودة، حدّث الصفحة', 'NOT_FOUND');
}

const employeeInput = z.object({
  id: id.optional(), code: text(30), name: z.string().trim().min(1, 'أدخل اسم الموظف').max(200), nameEn: text(200), groupId: id, jobId: id.nullable(), warehouseId: id.nullable(),
  nationality: text(80), isSaudi: z.boolean(), idNumber: text(30), idExpiry: optionalDay, passport: text(30), passportExpiry: optionalDay, phone: text(30), email: text(150), birthDate: optionalDay,
  hireDate: day, contractEnd: optionalDay, basic: money, housing: money, transport: money, otherAllowance: money, gosi: z.boolean(), bank: text(100), iban: z.string().trim().max(40).regex(/^$|^[A-Z]{2}[0-9A-Z]{10,32}$/i, 'رقم الآيبان غير صحيح').default(''),
  annualLeaveDays: z.number().int().min(0).max(90), notes: text(1000), accountId: account.default(null),
});
const documentInput = z.object({
  id: id.optional(), kind: z.enum(['advance', 'plan', 'reward', 'penalty', 'leave', 'termination']), date: day, employeeId: id, month: month.nullable().default(null), amount: money.default(0), installment: money.default(0),
  leaveType: z.enum(['annual', 'sick', 'unpaid', 'other']).nullable().default(null), fromDate: optionalDay, toDate: optionalDay, counterAccountId: account.default(null), reason: z.enum(['employer', 'contract_end', 'resignation', 'article80']).nullable().default(null),
  description: text(500), opening: z.boolean().default(false),
  // An advance properties document: its book, the account it takes back from, the plan it makes again, and a month by month schedule.
  journalId: id.nullable().default(null), accountId: account.default(null), replacesId: id.nullable().default(null),
  schedule: z.array(z.object({ month, amount: z.number().min(0).max(1e11) })).max(600).default([]),
});

export const hrRouter = router({
  // ── Settings ──
  settings: protectedProcedure.query(({ ctx }) => settingsOf(db, ctx.user.orgId)),
  saveSettings: protectedProcedure.input(z.object({ salaryExpense: account, salaryPayable: account, advance: account, gosiExpense: account, gosiPayable: account, eosExpense: account, eosPayable: account, deduction: account, employeeParent: account.default(null), gosiSaudiEmployee: z.number().min(0).max(50), gosiSaudiEmployer: z.number().min(0).max(50), gosiForeignEmployer: z.number().min(0).max(50), gosiCeiling: money, monthDays: z.number().int().min(28).max(31) })).mutation(async ({ ctx, input: s }) => {
    await own(db, ctx.user.orgId, 'chart_of_accounts', [s.salaryExpense, s.salaryPayable, s.advance, s.gosiExpense, s.gosiPayable, s.eosExpense, s.eosPayable, s.deduction, s.employeeParent]);
    await db.execute(sql`INSERT INTO hr_settings (org_id, salary_expense_account_id, salary_payable_account_id, advance_account_id, gosi_expense_account_id, gosi_payable_account_id, eos_expense_account_id, eos_payable_account_id, deduction_account_id, employee_parent_account_id, gosi_saudi_employee, gosi_saudi_employer, gosi_foreign_employer, gosi_ceiling, month_days)
      VALUES (${ctx.user.orgId}, ${s.salaryExpense}, ${s.salaryPayable}, ${s.advance}, ${s.gosiExpense}, ${s.gosiPayable}, ${s.eosExpense}, ${s.eosPayable}, ${s.deduction}, ${s.employeeParent}, ${s.gosiSaudiEmployee}, ${s.gosiSaudiEmployer}, ${s.gosiForeignEmployer}, ${s.gosiCeiling}, ${s.monthDays})
      ON CONFLICT (org_id) DO UPDATE SET salary_expense_account_id = EXCLUDED.salary_expense_account_id, salary_payable_account_id = EXCLUDED.salary_payable_account_id, advance_account_id = EXCLUDED.advance_account_id, gosi_expense_account_id = EXCLUDED.gosi_expense_account_id, gosi_payable_account_id = EXCLUDED.gosi_payable_account_id, eos_expense_account_id = EXCLUDED.eos_expense_account_id, eos_payable_account_id = EXCLUDED.eos_payable_account_id, deduction_account_id = EXCLUDED.deduction_account_id, employee_parent_account_id = EXCLUDED.employee_parent_account_id, gosi_saudi_employee = EXCLUDED.gosi_saudi_employee, gosi_saudi_employer = EXCLUDED.gosi_saudi_employer, gosi_foreign_employer = EXCLUDED.gosi_foreign_employer, gosi_ceiling = EXCLUDED.gosi_ceiling, month_days = EXCLUDED.month_days`);
    return { success: true };
  }),

  // ── Groups and jobs ──
  groups: protectedProcedure.query(async ({ ctx }) => (await rowsOf(db, sql`SELECT g.*, (SELECT count(*) FROM employees e WHERE e.group_id = g.id AND e.status = 'active') AS employees FROM hr_groups g WHERE g.org_id = ${ctx.user.orgId} ORDER BY g.code`)).map((g) => ({ id: n(g.id), code: String(g.code), name: String(g.name), expenseAccountId: g.expense_account_id ? n(g.expense_account_id) : null, isActive: g.is_active === true, employees: n(g.employees) }))),
  saveGroup: protectedProcedure.input(z.object({ id: id.optional(), code: z.string().trim().min(1, 'أدخل الرمز').max(20), name: z.string().trim().min(1, 'أدخل الاسم').max(150), expenseAccountId: account, isActive: z.boolean() })).mutation(async ({ ctx, input }) => {
    const { orgId } = ctx.user; await own(db, orgId, 'chart_of_accounts', [input.expenseAccountId]);
    const [same] = await rowsOf(db, sql`SELECT id FROM hr_groups WHERE org_id = ${orgId} AND code = ${input.code} AND id <> ${input.id ?? 0}`); if (same) throw refuse('الرمز مستخدم', 'CONFLICT');
    if (input.id) { await own(db, orgId, 'hr_groups', [input.id]); await db.execute(sql`UPDATE hr_groups SET code = ${input.code}, name = ${input.name}, expense_account_id = ${input.expenseAccountId}, is_active = ${input.isActive} WHERE id = ${input.id}`); return { id: input.id }; }
    const [made] = await rowsOf(db, sql`INSERT INTO hr_groups (org_id, code, name, expense_account_id, is_active) VALUES (${orgId}, ${input.code}, ${input.name}, ${input.expenseAccountId}, ${input.isActive}) RETURNING id`); return { id: n(made.id) };
  }),
  removeGroup: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    const [used] = await rowsOf(db, sql`SELECT 1 FROM employees WHERE group_id = ${input.id} LIMIT 1`); if (used) throw refuse('في المجموعة موظفون', 'CONFLICT');
    await db.execute(sql`DELETE FROM hr_groups WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`); return { success: true };
  }),
  jobs: protectedProcedure.query(async ({ ctx }) => (await rowsOf(db, sql`SELECT j.id, j.name, (SELECT count(*) FROM employees e WHERE e.job_id = j.id AND e.status = 'active') AS employees FROM hr_jobs j WHERE j.org_id = ${ctx.user.orgId} ORDER BY j.name`)).map((j) => ({ id: n(j.id), name: String(j.name), employees: n(j.employees) }))),
  saveJob: protectedProcedure.input(z.object({ id: id.optional(), name: z.string().trim().min(1, 'أدخل اسم الوظيفة').max(150) })).mutation(async ({ ctx, input }) => {
    const [same] = await rowsOf(db, sql`SELECT id FROM hr_jobs WHERE org_id = ${ctx.user.orgId} AND name = ${input.name} AND id <> ${input.id ?? 0}`); if (same) throw refuse('الوظيفة موجودة', 'CONFLICT');
    if (input.id) { await own(db, ctx.user.orgId, 'hr_jobs', [input.id]); await db.execute(sql`UPDATE hr_jobs SET name = ${input.name} WHERE id = ${input.id}`); return { id: input.id }; }
    const [made] = await rowsOf(db, sql`INSERT INTO hr_jobs (org_id, name) VALUES (${ctx.user.orgId}, ${input.name}) RETURNING id`); return { id: n(made.id) };
  }),
  removeJob: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => { await db.execute(sql`DELETE FROM hr_jobs WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`); return { success: true }; }),

  // ── Employees ──
  /** Every employee, with what is due to and from them on `asOf`. */
  employees: protectedProcedure.input(z.object({ asOf: day.optional() }).default({})).query(async ({ ctx, input }) => {
    const asOf = input.asOf ?? new Date().toLocaleDateString('en-CA'); const list = await employeesOf(db, ctx.user.orgId);
    const extra = new Map((await rowsOf(db, sql`SELECT e.id, e.name_en, e.nationality, e.id_number, to_char(e.id_expiry, 'YYYY-MM-DD') AS id_expiry, to_char(e.passport_expiry, 'YYYY-MM-DD') AS passport_expiry, to_char(e.contract_end, 'YYYY-MM-DD') AS contract_end, e.phone, e.iban, g.name AS group_name, j.name AS job, w.name AS warehouse FROM employees e JOIN hr_groups g ON g.id = e.group_id LEFT JOIN hr_jobs j ON j.id = e.job_id LEFT JOIN warehouses w ON w.id = e.warehouse_id WHERE e.org_id = ${ctx.user.orgId}`)).map((r) => [n(r.id), r]));
    const advances = await advancesOf(db, list.map((e) => e.id));
    return Promise.all(list.map(async (e) => { const r = extra.get(e.id)!; return {
      ...e, wage: monthlyWage(e), nameEn: String(r.name_en), nationality: String(r.nationality), idNumber: String(r.id_number), idExpiry: r.id_expiry ? String(r.id_expiry) : null, passportExpiry: r.passport_expiry ? String(r.passport_expiry) : null, contractEnd: r.contract_end ? String(r.contract_end) : null,
      phone: String(r.phone), iban: String(r.iban), groupName: String(r.group_name), job: String(r.job ?? ''), warehouse: String(r.warehouse ?? ''),
      leaveBalance: await leaveBalance(db, e, asOf), advanceBalance: cents(advances.filter((a) => a.employeeId === e.id).reduce((sum, a) => sum + a.remaining, 0)),
      serviceYears: Math.round((Math.max(0, daysBetween(e.hireDate, e.endDate && e.endDate < asOf ? e.endDate : asOf)) / 365) * 100) / 100,
    }; }));
  }),
  employee: protectedProcedure.input(z.object({ id })).query(async ({ ctx, input }) => {
    const [e] = await rowsOf(db, sql`SELECT *, to_char(hire_date, 'YYYY-MM-DD') AS hire, to_char(contract_end, 'YYYY-MM-DD') AS contract_day, to_char(id_expiry, 'YYYY-MM-DD') AS id_day, to_char(passport_expiry, 'YYYY-MM-DD') AS passport_day, to_char(birth_date, 'YYYY-MM-DD') AS birth_day FROM employees WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`);
    if (!e) throw refuse('الموظف غير موجود', 'NOT_FOUND');
    const history = (await rowsOf(db, sql`SELECT id, number, kind, status, to_char(doc_date, 'YYYY-MM-DD') AS day, month, amount, leave_type, days FROM hr_documents WHERE employee_id = ${input.id} UNION ALL SELECT d.id, d.number, d.kind, d.status, to_char(d.doc_date, 'YYYY-MM-DD'), d.month, l.net, NULL, l.days FROM hr_payroll_lines l JOIN hr_documents d ON d.id = l.document_id WHERE l.employee_id = ${input.id} ORDER BY 5 DESC, 1 DESC LIMIT 200`)).map((h) => ({ id: n(h.id), number: String(h.number), kind: h.kind as Kind, kindName: KIND_NAMES[h.kind as Kind], posted: h.status === 'posted', date: String(h.day), month: h.month ? String(h.month) : null, amount: n(h.amount), leaveType: h.leave_type ? String(h.leave_type) : null, days: n(h.days) }));
    return { id: n(e.id), code: String(e.code), name: String(e.name), nameEn: String(e.name_en), groupId: n(e.group_id), jobId: e.job_id ? n(e.job_id) : null, warehouseId: e.warehouse_id ? n(e.warehouse_id) : null, nationality: String(e.nationality), isSaudi: e.is_saudi === true, idNumber: String(e.id_number), idExpiry: e.id_day ? String(e.id_day) : null, passport: String(e.passport), passportExpiry: e.passport_day ? String(e.passport_day) : null, phone: String(e.phone), email: String(e.email), birthDate: e.birth_day ? String(e.birth_day) : null,
      hireDate: String(e.hire), contractEnd: e.contract_day ? String(e.contract_day) : null, basic: n(e.basic), housing: n(e.housing), transport: n(e.transport), otherAllowance: n(e.other_allowance), gosi: e.gosi === true, bank: String(e.bank), iban: String(e.iban), annualLeaveDays: n(e.annual_leave_days), notes: String(e.notes), status: String(e.status), accountId: e.account_id ? n(e.account_id) : null, history };
  }),
  saveEmployee: protectedProcedure.input(employeeInput).mutation(({ ctx, input }) => db.transaction(async (tx) => {
    const client = tx as unknown as DbClient; const { orgId } = ctx.user;
    await own(client, orgId, 'hr_groups', [input.groupId]); await own(client, orgId, 'hr_jobs', [input.jobId]); await own(client, orgId, 'warehouses', [input.warehouseId]); await own(client, orgId, 'chart_of_accounts', [input.accountId]);
    if (input.contractEnd && input.contractEnd < input.hireDate) throw refuse('نهاية العقد قبل تاريخ التعيين');
    await client.execute(sql`SELECT pg_advisory_xact_lock(7151, ${orgId})`);
    let code = input.code; if (!code) { const [row] = await rowsOf(client, sql`SELECT COALESCE(max(substring(code FROM '^EMP-([0-9]{1,9})$')::bigint), 0) + 1 AS next FROM employees WHERE org_id = ${orgId}`); code = `EMP-${String(n(row.next)).padStart(5, '0')}`; }
    const [same] = await rowsOf(client, sql`SELECT id FROM employees WHERE org_id = ${orgId} AND code = ${code} AND id <> ${input.id ?? 0}`); if (same) throw refuse('رقم الموظف مستخدم', 'CONFLICT');
    const values = sql`${code}, ${input.name}, ${input.nameEn}, ${input.groupId}, ${input.jobId}, ${input.warehouseId}, ${input.nationality}, ${input.isSaudi}, ${input.idNumber}, ${input.idExpiry}::date, ${input.passport}, ${input.passportExpiry}::date, ${input.phone}, ${input.email}, ${input.birthDate}::date, ${input.hireDate}::date, ${input.contractEnd}::date, ${input.basic}, ${input.housing}, ${input.transport}, ${input.otherAllowance}, ${input.gosi}, ${input.bank}, ${input.iban.toUpperCase()}, ${input.annualLeaveDays}, ${input.notes}, ${input.accountId}`;
    const columns = sql`code, name, name_en, group_id, job_id, warehouse_id, nationality, is_saudi, id_number, id_expiry, passport, passport_expiry, phone, email, birth_date, hire_date, contract_end, basic, housing, transport, other_allowance, gosi, bank, iban, annual_leave_days, notes, account_id`;
    if (input.id) {
      const [was] = await rowsOf(client, sql`SELECT to_char(hire_date, 'YYYY-MM-DD') AS hire FROM employees WHERE id = ${input.id} AND org_id = ${orgId} FOR UPDATE`); if (!was) throw refuse('الموظف غير موجود', 'NOT_FOUND');
      if (String(was.hire) !== input.hireDate) { const [paid] = await rowsOf(client, sql`SELECT 1 FROM hr_payroll_lines WHERE employee_id = ${input.id} LIMIT 1`); if (paid) throw refuse('للموظف رواتب صادرة: تاريخ التعيين ثابت', 'CONFLICT'); }
      await client.execute(sql`UPDATE employees SET (${columns}) = (${values}) WHERE id = ${input.id}`); return { id: input.id, code };
    }
    const [made] = await rowsOf(client, sql`INSERT INTO employees (org_id, ${columns}) VALUES (${orgId}, ${values}) RETURNING id`); return { id: n(made.id), code };
  })),
  /** An account of the employee's own, under the parent the settings name. */
  createEmployeeAccount: protectedProcedure.input(z.object({ employeeId: id })).mutation(({ ctx, input }) => db.transaction(async (tx) => {
    const client = tx as unknown as DbClient; const { orgId } = ctx.user; const s = await settingsOf(client, orgId);
    if (!s.employeeParent) throw refuse('حدد في إعدادات الموارد البشرية الحساب الأب لحسابات الموظفين');
    const [e] = await rowsOf(client, sql`SELECT id, code, name, account_id FROM employees WHERE id = ${input.employeeId} AND org_id = ${orgId} FOR UPDATE`); if (!e) throw refuse('الموظف غير موجود', 'NOT_FOUND');
    if (e.account_id) return { accountId: n(e.account_id), created: false };
    const [parent] = await rowsOf(client, sql`SELECT id, code, account_type, nature, level FROM chart_of_accounts WHERE id = ${s.employeeParent} AND org_id = ${orgId} FOR UPDATE`);
    // The next code under the parent: its code and three digits.
    const [last] = await rowsOf(client, sql`SELECT max(substring(code FROM ${`^${String(parent.code)}([0-9]{3})$`})::int) AS seq FROM chart_of_accounts WHERE org_id = ${orgId} AND parent_id = ${parent.id}`);
    const code = `${String(parent.code)}${String(n(last.seq) + 1).padStart(3, '0')}`;
    const [made] = await rowsOf(client, sql`INSERT INTO chart_of_accounts (org_id, code, name, parent_id, level, account_type, nature, is_parent, allow_posting, is_active, record_type) VALUES (${orgId}, ${code}, ${`ذمة الموظف ${String(e.name)}`}, ${parent.id}, ${n(parent.level) + 1}, ${parent.account_type}, ${parent.nature ?? 'debit'}, false, true, true, 'user') RETURNING id`);
    await client.execute(sql`UPDATE chart_of_accounts SET is_parent = true WHERE id = ${parent.id}`);
    await client.execute(sql`UPDATE employees SET account_id = ${made.id} WHERE id = ${e.id}`);
    return { accountId: n(made.id), created: true };
  })),
  /** What the employee's account holds, and the plans that take it back from pay. */
  employeeAccount: protectedProcedure.input(z.object({ employeeId: id, accountId: id.nullable().optional(), except: id.optional() })).query(async ({ ctx, input }) => {
    const [e] = await rowsOf(db, sql`SELECT account_id FROM employees WHERE id = ${input.employeeId} AND org_id = ${ctx.user.orgId}`); if (!e) throw refuse('الموظف غير موجود', 'NOT_FOUND');
    const accountId = input.accountId ?? (e.account_id ? n(e.account_id) : null);
    const standing = accountId ? await accountStanding(db, ctx.user.orgId, accountId) : { balance: 0, debit: 0, credit: 0, movements: [] };
    const plans = (await advancesOf(db, [input.employeeId])).filter((p) => p.id !== input.except);
    // What other plans on the account still have to take: the rest is free to plan.
    const scheduled = cents(plans.filter((p) => (p.accountId ?? accountId) === accountId && !p.ends).reduce((sum, p) => sum + p.remaining, 0));
    return { accountId, ...standing, plans, scheduled, free: cents(Math.max(0, standing.balance - scheduled)) };
  }),
  removeEmployee: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    const [used] = await rowsOf(db, sql`SELECT 1 FROM hr_documents WHERE employee_id = ${input.id} UNION ALL SELECT 1 FROM hr_payroll_lines WHERE employee_id = ${input.id} LIMIT 1`);
    if (used) throw refuse('للموظف سندات أو رواتب. أنهِ خدمته بدل حذفه', 'CONFLICT');
    await db.execute(sql`DELETE FROM employees WHERE id = ${input.id} AND org_id = ${ctx.user.orgId}`); return { success: true };
  }),
  /** Annual leave due before the program, up to `date`. */
  saveOpeningLeave: protectedProcedure.input(z.object({ date: day, rows: z.array(z.object({ employeeId: id, days: z.number().min(-365).max(1000) })).min(1).max(5000) })).mutation(async ({ ctx, input }) => {
    await own(db, ctx.user.orgId, 'employees', input.rows.map((r) => r.employeeId));
    for (const r of input.rows) await db.execute(sql`UPDATE employees SET opening_leave_days = ${r.days}, opening_leave_date = ${input.date}::date WHERE id = ${r.employeeId}`);
    return { success: true };
  }),

  // ── Documents ──
  documents: protectedProcedure.input(z.object({ kind: z.enum(['advance', 'plan', 'reward', 'penalty', 'leave', 'payroll', 'termination']).optional(), from: day.optional(), to: day.optional(), employeeId: id.optional() }).default({})).query(async ({ ctx, input }) => (await rowsOf(db, sql`
    SELECT d.id, d.number, d.kind, d.status, to_char(d.doc_date, 'YYYY-MM-DD') AS day, d.month, d.amount, d.installment, d.leave_type, d.days, to_char(d.from_date, 'YYYY-MM-DD') AS from_day, to_char(d.to_date, 'YYYY-MM-DD') AS to_day, d.reason, d.description, d.details,
      e.code AS employee_code, e.name AS employee, g.name AS group_name, w.name AS warehouse, u.name AS user_name, j.entry_number,
      (SELECT count(*) FROM hr_payroll_lines l WHERE l.document_id = d.id) AS employees, (SELECT COALESCE(sum(l.net), 0) FROM hr_payroll_lines l WHERE l.document_id = d.id) AS net
    FROM hr_documents d LEFT JOIN employees e ON e.id = d.employee_id LEFT JOIN hr_groups g ON g.id = d.group_id LEFT JOIN warehouses w ON w.id = d.warehouse_id LEFT JOIN users u ON u.id = d.user_id LEFT JOIN journal_entries j ON j.id = d.journal_entry_id
    WHERE d.org_id = ${ctx.user.orgId} ${input.kind ? sql`AND d.kind = ${input.kind}` : sql``} ${input.from ? sql`AND d.doc_date >= ${input.from}::date` : sql``} ${input.to ? sql`AND d.doc_date <= ${input.to}::date` : sql``} ${input.employeeId ? sql`AND d.employee_id = ${input.employeeId}` : sql``}
    ORDER BY d.doc_date DESC, d.id DESC LIMIT 2000`)).map((d) => ({ id: n(d.id), number: String(d.number), kind: d.kind as Kind, kindName: KIND_NAMES[d.kind as Kind], posted: d.status === 'posted', date: String(d.day), month: d.month ? String(d.month) : null, amount: n(d.amount), installment: n(d.installment), leaveType: d.leave_type ? String(d.leave_type) : null, days: n(d.days), from: d.from_day ? String(d.from_day) : null, to: d.to_day ? String(d.to_day) : null,
      reason: d.reason ? REASONS[d.reason as Reason] : null, description: String(d.description), opening: (d.details as { opening?: boolean })?.opening === true, employeeCode: String(d.employee_code ?? ''), employee: String(d.employee ?? ''), group: String(d.group_name ?? ''), warehouse: String(d.warehouse ?? ''), user: String(d.user_name ?? ''), entryNumber: d.entry_number ? String(d.entry_number) : null, employees: n(d.employees), net: n(d.net) }))),
  document: protectedProcedure.input(z.object({ id })).query(async ({ ctx, input }) => {
    const [d] = await rowsOf(db, sql`SELECT d.*, to_char(d.doc_date, 'YYYY-MM-DD') AS day, to_char(d.from_date, 'YYYY-MM-DD') AS from_day, to_char(d.to_date, 'YYYY-MM-DD') AS to_day, j.entry_number FROM hr_documents d LEFT JOIN journal_entries j ON j.id = d.journal_entry_id WHERE d.id = ${input.id} AND d.org_id = ${ctx.user.orgId}`);
    if (!d) throw refuse('السند غير موجود', 'NOT_FOUND');
    const lines = (await rowsOf(db, sql`SELECT l.*, e.code, e.name, e.iban, g.name AS group_name FROM hr_payroll_lines l JOIN employees e ON e.id = l.employee_id JOIN hr_groups g ON g.id = e.group_id WHERE l.document_id = ${input.id} ORDER BY e.code`)).map((l) => ({ employeeId: n(l.employee_id), code: String(l.code), name: String(l.name), iban: String(l.iban), group: String(l.group_name), days: n(l.days), basic: n(l.basic), allowances: n(l.allowances), rewards: n(l.rewards), unpaidDays: n(l.unpaid_days), absence: n(l.absence), penalties: n(l.penalties), advance: n(l.advance), gosiEmployee: n(l.gosi_employee), gosiEmployer: n(l.gosi_employer), net: n(l.net) }));
    const details = (d.details ?? {}) as Record<string, unknown>;
    return { id: n(d.id), number: String(d.number), kind: d.kind as Kind, posted: d.status === 'posted', date: String(d.day), employeeId: d.employee_id ? n(d.employee_id) : null, month: d.month ? String(d.month) : null, amount: n(d.amount), installment: n(d.installment), leaveType: d.leave_type ? String(d.leave_type) as 'annual' : null, fromDate: d.from_day ? String(d.from_day) : null, toDate: d.to_day ? String(d.to_day) : null, days: n(d.days), counterAccountId: d.counter_account_id ? n(d.counter_account_id) : null, reason: d.reason ? String(d.reason) as Reason : null, description: String(d.description), opening: details.opening === true, details, journalId: d.journal_id ? n(d.journal_id) : null, accountId: d.account_id ? n(d.account_id) : null, replacesId: d.replaces_id ? n(d.replaces_id) : null, schedule: ((details.schedule ?? []) as Array<{ month: string; amount: number }>), entryNumber: d.entry_number ? String(d.entry_number) : null, groupId: d.group_id ? n(d.group_id) : null, warehouseId: d.warehouse_id ? n(d.warehouse_id) : null, lines };
  }),
  /** What an end of service would pay, before it is saved. */
  endOfService: protectedProcedure.input(z.object({ employeeId: id, date: day, reason: z.enum(['employer', 'contract_end', 'resignation', 'article80']) })).query(async ({ ctx, input }) => {
    const [e] = await employeesOf(db, ctx.user.orgId, [input.employeeId]); if (!e) throw refuse('الموظف غير موجود', 'NOT_FOUND');
    if (input.date < e.hireDate) throw refuse('تاريخ إنهاء الخدمة قبل تاريخ التعيين');
    const eos = endOfService(monthlyWage(e), e.hireDate, input.date, input.reason);
    const advances = await advancesOf(db, [e.id]);
    return { ...eos, leaveDays: await leaveBalance(db, e, input.date), dayWage: cents(monthlyWage(e) / 30), advances: cents(advances.reduce((sum, a) => sum + a.remaining, 0)) };
  }),
  saveDocument: protectedProcedure.input(documentInput).mutation(({ ctx, input }) => db.transaction(async (tx) => {
    const client = tx as unknown as DbClient; const { orgId } = ctx.user;
    await own(client, orgId, 'employees', [input.employeeId]); await own(client, orgId, 'chart_of_accounts', [input.counterAccountId]);
    const [e] = await employeesOf(client, orgId, [input.employeeId]); let days = 0; let amount = input.amount; let details: Record<string, unknown> = {}; let mon = input.month;
    if (input.kind === 'advance') { if (amount <= 0) throw refuse('أدخل مبلغ السلفة'); if (input.installment > amount) throw refuse('القسط أكبر من السلفة'); if (!input.opening && !input.counterAccountId) throw refuse('حدد الحساب الذي صُرفت منه السلفة'); mon = mon ?? input.date.slice(0, 7); details = { opening: input.opening }; }
    let journalId: number | null = null; let accountId: number | null = null; let replacesId: number | null = null; let installment = input.installment;
    if (input.kind === 'plan') {
      if (amount <= 0) throw refuse('أدخل المبلغ المجدول'); mon = mon ?? input.date.slice(0, 7);
      journalId = input.journalId; accountId = input.accountId ?? (n((await rowsOf(client, sql`SELECT account_id FROM employees WHERE id = ${e.id}`))[0].account_id) || null);
      if (!accountId) throw refuse('للموظف حساب ليُخصم منه: أنشئه من ملف الموظف أو اختر حسابًا');
      if (journalId) { const [book] = await rowsOf(client, sql`SELECT 1 FROM document_journals WHERE id = ${journalId} AND org_id = ${orgId} AND doc_type = 'hr_advance_plan'`); if (!book) throw refuse('الدفتر ليس دفتر سندات خصائص سلفة'); }
      if (input.schedule.length) {
        const months = input.schedule.map((x) => x.month); if (new Set(months).size !== months.length) throw refuse('الشهر مكرر في الجدول');
        if (months.some((m) => m < mon!)) throw refuse('شهر في الجدول قبل بداية الخصم');
        if (!near(input.schedule.reduce((sum, x) => sum + x.amount, 0), amount)) throw refuse('مجموع أقساط الجدول لا يساوي المبلغ المجدول');
        installment = 0; details = { schedule: input.schedule.filter((x) => x.amount > 0).sort((a, b) => a.month.localeCompare(b.month)) };
      } else if (installment <= 0) throw refuse('حدد القسط الشهري أو عدد الشهور');
      if (input.replacesId) {
        const [old] = await rowsOf(client, sql`SELECT id, employee_id, status, month, (SELECT 1 FROM hr_documents r WHERE r.replaces_id = d.id AND r.id <> ${input.id ?? 0} LIMIT 1) AS taken FROM hr_documents d WHERE id = ${input.replacesId} AND org_id = ${orgId} AND kind IN ('advance', 'plan')`);
        if (!old || n(old.employee_id) !== e.id) throw refuse('السند المعاد جدولته ليس لهذا الموظف'); if (old.status !== 'posted') throw refuse('السند المعاد جدولته غير مرحّل'); if (old.taken) throw refuse('أُعيدت جدولة هذا السند من قبل', 'CONFLICT');
        if (mon! <= String(old.month)) throw refuse('إعادة الجدولة تبدأ بعد أول شهر في السند القديم');
        replacesId = n(old.id);
      }
      // No more than the account owes, less what other plans still take.
      const standing = await accountStanding(client, orgId, accountId);
      const others = (await advancesOf(client, [e.id])).filter((p) => p.id !== input.id && p.id !== replacesId && !p.ends && (p.accountId ?? accountId) === accountId).reduce((sum, p) => sum + p.remaining, 0);
      if (amount > standing.balance - others + 0.005) throw refuse(`المبلغ أكبر من المتاح للجدولة: رصيد الحساب ${cents(standing.balance)} وفي سندات أخرى ${cents(others)}`);
    }
    if (input.kind === 'reward' || input.kind === 'penalty') { if (amount <= 0) throw refuse('أدخل المبلغ'); mon = mon ?? input.date.slice(0, 7); }
    if (input.kind === 'leave') {
      if (!input.leaveType || !input.fromDate || !input.toDate) throw refuse('حدد نوع الإجازة وتاريخيها'); if (input.toDate < input.fromDate) throw refuse('نهاية الإجازة قبل بدايتها');
      if (input.fromDate < e.hireDate) throw refuse('الإجازة قبل تاريخ التعيين');
      days = daysBetween(input.fromDate, input.toDate); amount = 0;
      const [clash] = await rowsOf(client, sql`SELECT number FROM hr_documents WHERE employee_id = ${e.id} AND kind = 'leave' AND id <> ${input.id ?? 0} AND from_date <= ${input.toDate}::date AND to_date >= ${input.fromDate}::date LIMIT 1`);
      if (clash) throw refuse(`الإجازة تتداخل مع ${String(clash.number)}`, 'CONFLICT');
    }
    if (input.kind === 'termination') {
      if (!input.reason) throw refuse('حدد سبب إنهاء الخدمة'); if (input.date < e.hireDate) throw refuse('تاريخ إنهاء الخدمة قبل تاريخ التعيين');
      const eos = endOfService(monthlyWage(e), e.hireDate, input.date, input.reason); amount = eos.amount; details = { ...eos, reason: REASONS[input.reason] };
    }
    const fromDate = input.kind === 'leave' ? input.fromDate : null; const toDate = input.kind === 'leave' ? input.toDate : input.kind === 'termination' ? input.date : null;
    if (input.id) {
      const doc = await lockDocument(client, orgId, input.id); if (doc.status !== 'draft') throw refuse('السند مرحّل. فك الترحيل قبل التعديل', 'CONFLICT'); if (doc.kind !== input.kind) throw refuse('لا يمكن تغيير نوع السند');
      await client.execute(sql`UPDATE hr_documents SET doc_date = ${input.date}::date, employee_id = ${e.id}, month = ${mon}, amount = ${amount}, installment = ${installment}, journal_id = ${journalId}, account_id = ${accountId}, replaces_id = ${replacesId}, leave_type = ${input.kind === 'leave' ? input.leaveType : null}, from_date = ${fromDate}::date, to_date = ${toDate}::date, days = ${days}, counter_account_id = ${input.counterAccountId}, reason = ${input.reason}, description = ${input.description}, details = ${JSON.stringify(details)}::jsonb WHERE id = ${input.id}`);
      return { id: input.id };
    }
    const number = await nextNumber(client, orgId, input.kind, journalId);
    const [made] = await rowsOf(client, sql`INSERT INTO hr_documents (org_id, number, kind, doc_date, employee_id, month, amount, installment, journal_id, account_id, replaces_id, leave_type, from_date, to_date, days, counter_account_id, reason, description, details, user_id, warehouse_id, group_id)
      VALUES (${orgId}, ${number}, ${input.kind}, ${input.date}::date, ${e.id}, ${mon}, ${amount}, ${installment}, ${journalId}, ${accountId}, ${replacesId}, ${input.kind === 'leave' ? input.leaveType : null}, ${fromDate}::date, ${toDate}::date, ${days}, ${input.counterAccountId}, ${input.reason}, ${input.description}, ${JSON.stringify(details)}::jsonb, ${ctx.user.id}, ${e.warehouseId}, ${e.groupId}) RETURNING id`);
    return { id: n(made.id) };
  })),
  /** A month's pay before it is issued. */
  duePayroll: protectedProcedure.input(z.object({ month, groupId: id.optional(), warehouseId: id.optional(), except: id.optional() })).query(({ ctx, input }) => payrollLines(db, ctx.user.orgId, input.month, { groupId: input.groupId, warehouseId: input.warehouseId }, input.except)),
  /** «إصدار سندات الرواتب»: one payroll for the month's employees not paid yet. */
  issuePayroll: protectedProcedure.input(z.object({ month, groupId: id.optional(), warehouseId: id.optional(), date: day.optional(), post: z.boolean().default(false), description: text(500) })).mutation(async ({ ctx, input }) => {
    const made = await db.transaction(async (tx) => {
      const client = tx as unknown as DbClient; const { orgId } = ctx.user; await client.execute(sql`SELECT pg_advisory_xact_lock(7152, ${orgId})`);
      const lines = await payrollLines(client, orgId, input.month, { groupId: input.groupId, warehouseId: input.warehouseId });
      if (!lines.length) throw refuse('لا يوجد موظفون مستحقون لراتب هذا الشهر');
      const [book] = await rowsOf(client, sql`SELECT id FROM document_journals WHERE org_id = ${orgId} AND doc_type = 'hr_payroll' AND is_active AND (warehouse_id IS NULL OR warehouse_id = ${input.warehouseId ?? 0} OR ${input.warehouseId ?? null}::int IS NULL) ORDER BY (warehouse_id = ${input.warehouseId ?? 0}) DESC NULLS LAST, sort_order, id LIMIT 1`);
      const number = await nextNumber(client, orgId, 'payroll', book ? n(book.id) : null); const date = input.date ?? (await rowsOf(client, sql`SELECT to_char((${`${input.month}-01`}::date + interval '1 month' - interval '1 day'), 'YYYY-MM-DD') AS d`))[0].d;
      const [doc] = await rowsOf(client, sql`INSERT INTO hr_documents (org_id, number, kind, doc_date, month, group_id, warehouse_id, description, user_id) VALUES (${orgId}, ${number}, 'payroll', ${String(date)}::date, ${input.month}, ${input.groupId ?? null}, ${input.warehouseId ?? null}, ${input.description || `رواتب شهر ${input.month}`}, ${ctx.user.id}) RETURNING id`);
      for (const l of lines) {
        await client.execute(sql`INSERT INTO hr_payroll_lines (document_id, employee_id, days, basic, allowances, rewards, unpaid_days, absence, penalties, advance, gosi_employee, gosi_employer, net) VALUES (${doc.id}, ${l.employeeId}, ${l.days}, ${l.basic}, ${l.allowances}, ${l.rewards}, ${l.unpaidDays}, ${l.absence}, ${l.penalties}, ${l.advance}, ${l.gosiEmployee}, ${l.gosiEmployer}, ${l.net})`);
        for (const r of l.repayments) await client.execute(sql`INSERT INTO hr_advance_repayments (advance_id, payroll_id, amount) VALUES (${r.advanceId}, ${doc.id}, ${r.amount})`);
      }
      return { id: n(doc.id), employees: lines.length, net: cents(lines.reduce((sum, l) => sum + l.net, 0)) };
    });
    const posted = input.post ? await postDocument(ctx.user, made.id) : null;
    return { ...made, entryNumber: posted?.entryNumber ?? null };
  }),
  removeDocument: protectedProcedure.input(z.object({ id })).mutation(({ ctx, input }) => db.transaction(async (tx) => {
    const client = tx as unknown as DbClient; const doc = await lockDocument(client, ctx.user.orgId, input.id);
    if (doc.status !== 'draft') throw refuse('السند مرحّل. فك الترحيل قبل الحذف', 'CONFLICT');
    if (doc.kind === 'advance' || doc.kind === 'plan') { const [repaid] = await rowsOf(client, sql`SELECT 1 FROM hr_advance_repayments WHERE advance_id = ${doc.id} LIMIT 1`); if (repaid) throw refuse('سُدد من السلفة في سند راتب', 'CONFLICT'); }
    await client.execute(sql`DELETE FROM hr_documents WHERE id = ${doc.id}`); return { success: true };
  })),
  post: protectedProcedure.input(z.object({ id })).mutation(({ ctx, input }) => postDocument(ctx.user, input.id)),
  unpost: protectedProcedure.input(z.object({ id, reason: text(500) })).mutation(({ ctx, input }) => unpostDocument(ctx.user, input.id, input.reason)),
  /** Every plan: what it schedules, what pay took back, what is left, and what this month asks. */
  advances: protectedProcedure.query(async ({ ctx }) => {
    const list = await rowsOf(db, sql`SELECT d.id, d.number, d.kind, to_char(d.doc_date, 'YYYY-MM-DD') AS day, d.month, d.amount, d.installment, d.status, d.details, d.employee_id, d.replaces_id, e.code, e.name, a.code AS account_code, a.name AS account_name,
        (SELECT min(r.month) FROM hr_documents r WHERE r.replaces_id = d.id AND r.status = 'posted') AS ends,
        COALESCE((SELECT sum(r.amount) FROM hr_advance_repayments r JOIN hr_documents p ON p.id = r.payroll_id WHERE r.advance_id = d.id AND p.status = 'posted'), 0) AS repaid
      FROM hr_documents d JOIN employees e ON e.id = d.employee_id LEFT JOIN chart_of_accounts a ON a.id = COALESCE(d.account_id, e.account_id) WHERE d.org_id = ${ctx.user.orgId} AND d.kind IN ('advance', 'plan') ORDER BY d.doc_date DESC, d.id DESC`);
    const now = new Date().toLocaleDateString('en-CA').slice(0, 7);
    return list.map((p) => { const schedule = (((p.details as { schedule?: Array<{ month: string; amount: number }> })?.schedule) ?? []); const remaining = cents(n(p.amount) - n(p.repaid)); const ends = p.ends ? String(p.ends) : null;
      const plan = { id: n(p.id), employeeId: n(p.employee_id), number: String(p.number), month: String(p.month ?? ''), amount: n(p.amount), installment: n(p.installment), schedule: Object.fromEntries(schedule.map((x) => [x.month, n(x.amount)])), ends, accountId: null, remaining, repaid: n(p.repaid) };
      return { id: n(p.id), number: String(p.number), kind: p.kind as Kind, date: String(p.day), month: String(p.month ?? ''), amount: n(p.amount), installment: n(p.installment), schedule, posted: p.status === 'posted', opening: (p.details as { opening?: boolean })?.opening === true, code: String(p.code), employee: String(p.name), employeeId: n(p.employee_id), account: p.account_code ? `${String(p.account_code)} - ${String(p.account_name)}` : '', repaid: n(p.repaid), remaining, ends, replacesId: p.replaces_id ? n(p.replaces_id) : null, thisMonth: p.status === 'posted' ? cents(Math.min(dueOf(plan, now), remaining)) : 0 }; });
  }),
});
