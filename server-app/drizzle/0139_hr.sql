-- Human resources: employees, their groups and jobs, the documents that move their pay, and payroll.
CREATE TABLE IF NOT EXISTS "hr_settings" (
  "org_id" integer PRIMARY KEY REFERENCES "organizations"("id") ON DELETE CASCADE,
  "salary_expense_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL,
  "salary_payable_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL,
  "advance_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL,
  "gosi_expense_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL,
  "gosi_payable_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL,
  "eos_expense_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL,
  "eos_payable_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL,
  -- Penalties and other deductions kept from pay.
  "deduction_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL,
  -- Social insurance, percent of basic and housing up to the ceiling.
  "gosi_saudi_employee" numeric(6,3) NOT NULL DEFAULT 9.75,
  "gosi_saudi_employer" numeric(6,3) NOT NULL DEFAULT 11.75,
  "gosi_foreign_employer" numeric(6,3) NOT NULL DEFAULT 2,
  "gosi_ceiling" numeric(18,2) NOT NULL DEFAULT 45000,
  "month_days" integer NOT NULL DEFAULT 30 CHECK ("month_days" BETWEEN 28 AND 31)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "hr_groups" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "code" varchar(20) NOT NULL,
  "name" varchar(150) NOT NULL,
  -- Where the group's salaries are spent; empty: the general salaries account.
  "expense_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL,
  "is_active" boolean NOT NULL DEFAULT true
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "hr_groups_code_uidx" ON "hr_groups" ("org_id", "code");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "hr_jobs" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" varchar(150) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "hr_jobs_name_uidx" ON "hr_jobs" ("org_id", "name");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "employees" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "code" varchar(30) NOT NULL,
  "name" varchar(200) NOT NULL,
  "name_en" varchar(200) NOT NULL DEFAULT '',
  "group_id" integer NOT NULL REFERENCES "hr_groups"("id"),
  "job_id" integer REFERENCES "hr_jobs"("id") ON DELETE SET NULL,
  "warehouse_id" integer REFERENCES "warehouses"("id") ON DELETE SET NULL,
  "nationality" varchar(80) NOT NULL DEFAULT '',
  "is_saudi" boolean NOT NULL DEFAULT false,
  "id_number" varchar(30) NOT NULL DEFAULT '',
  "id_expiry" date,
  "passport" varchar(30) NOT NULL DEFAULT '',
  "passport_expiry" date,
  "phone" varchar(30) NOT NULL DEFAULT '',
  "email" varchar(150) NOT NULL DEFAULT '',
  "birth_date" date,
  "hire_date" date NOT NULL,
  "contract_end" date,
  "basic" numeric(18,2) NOT NULL DEFAULT 0 CHECK ("basic" >= 0),
  "housing" numeric(18,2) NOT NULL DEFAULT 0 CHECK ("housing" >= 0),
  "transport" numeric(18,2) NOT NULL DEFAULT 0 CHECK ("transport" >= 0),
  "other_allowance" numeric(18,2) NOT NULL DEFAULT 0 CHECK ("other_allowance" >= 0),
  "gosi" boolean NOT NULL DEFAULT true,
  "bank" varchar(100) NOT NULL DEFAULT '',
  "iban" varchar(40) NOT NULL DEFAULT '',
  -- Annual leave days a year, and what was due before the program.
  "annual_leave_days" integer NOT NULL DEFAULT 21 CHECK ("annual_leave_days" BETWEEN 0 AND 90),
  "opening_leave_days" numeric(8,2) NOT NULL DEFAULT 0,
  "opening_leave_date" date,
  "status" varchar(12) NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'terminated')),
  "end_date" date,
  "notes" varchar(1000) NOT NULL DEFAULT '',
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "employees_code_uidx" ON "employees" ("org_id", "code");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "hr_documents" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "number" varchar(30) NOT NULL,
  "kind" varchar(12) NOT NULL CHECK ("kind" IN ('advance', 'reward', 'penalty', 'leave', 'payroll', 'termination')),
  "doc_date" date NOT NULL,
  "employee_id" integer REFERENCES "employees"("id"),
  -- The month a reward, penalty or payroll belongs to, as YYYY-MM.
  "month" varchar(7),
  "amount" numeric(18,2) NOT NULL DEFAULT 0 CHECK ("amount" >= 0),
  -- An advance: paid back by this much a month from this month.
  "installment" numeric(18,2) NOT NULL DEFAULT 0 CHECK ("installment" >= 0),
  "leave_type" varchar(10) CHECK ("leave_type" IN ('annual', 'sick', 'unpaid', 'other')),
  "from_date" date,
  "to_date" date,
  "days" numeric(8,2) NOT NULL DEFAULT 0,
  -- What paid an advance out.
  "counter_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL,
  "warehouse_id" integer REFERENCES "warehouses"("id") ON DELETE SET NULL,
  "group_id" integer REFERENCES "hr_groups"("id") ON DELETE SET NULL,
  "reason" varchar(20),
  "description" varchar(500) NOT NULL DEFAULT '',
  -- How an end of service was worked out.
  "details" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "status" varchar(10) NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft', 'posted')),
  "journal_entry_id" integer REFERENCES "journal_entries"("id") ON DELETE SET NULL,
  "user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "posted_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "hr_documents_number_uidx" ON "hr_documents" ("org_id", "kind", "number");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "hr_documents_employee_idx" ON "hr_documents" ("employee_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "hr_payroll_lines" (
  "id" serial PRIMARY KEY,
  "document_id" integer NOT NULL REFERENCES "hr_documents"("id") ON DELETE CASCADE,
  "employee_id" integer NOT NULL REFERENCES "employees"("id"),
  "days" numeric(6,2) NOT NULL,
  "basic" numeric(18,2) NOT NULL DEFAULT 0,
  "allowances" numeric(18,2) NOT NULL DEFAULT 0,
  "rewards" numeric(18,2) NOT NULL DEFAULT 0,
  "unpaid_days" numeric(6,2) NOT NULL DEFAULT 0,
  "absence" numeric(18,2) NOT NULL DEFAULT 0,
  "penalties" numeric(18,2) NOT NULL DEFAULT 0,
  "advance" numeric(18,2) NOT NULL DEFAULT 0,
  "gosi_employee" numeric(18,2) NOT NULL DEFAULT 0,
  "gosi_employer" numeric(18,2) NOT NULL DEFAULT 0,
  "net" numeric(18,2) NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "hr_payroll_lines_uidx" ON "hr_payroll_lines" ("document_id", "employee_id");
--> statement-breakpoint
-- What each payroll took back of each advance.
CREATE TABLE IF NOT EXISTS "hr_advance_repayments" (
  "id" serial PRIMARY KEY,
  "advance_id" integer NOT NULL REFERENCES "hr_documents"("id") ON DELETE CASCADE,
  "payroll_id" integer NOT NULL REFERENCES "hr_documents"("id") ON DELETE CASCADE,
  "amount" numeric(18,2) NOT NULL CHECK ("amount" > 0)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "hr_advance_repayments_advance_idx" ON "hr_advance_repayments" ("advance_id");
