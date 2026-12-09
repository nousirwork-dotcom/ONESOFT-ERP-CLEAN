-- Advances are paid and repaid by the usual vouchers and entries on each employee's own account;
-- an advance properties document only schedules what the payroll takes back, and has its book.
ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "hr_settings" ADD COLUMN IF NOT EXISTS "employee_parent_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "hr_documents" DROP CONSTRAINT IF EXISTS "hr_documents_kind_check";
--> statement-breakpoint
ALTER TABLE "hr_documents" ADD CONSTRAINT "hr_documents_kind_check" CHECK ("kind" IN ('advance', 'plan', 'reward', 'penalty', 'leave', 'payroll', 'termination'));
--> statement-breakpoint
ALTER TABLE "hr_documents" ADD COLUMN IF NOT EXISTS "journal_id" integer REFERENCES "document_journals"("id") ON DELETE SET NULL;
--> statement-breakpoint
-- The account a plan takes back from; the employee's own unless another is chosen.
ALTER TABLE "hr_documents" ADD COLUMN IF NOT EXISTS "account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL;
--> statement-breakpoint
-- A plan made again: from its own first month, the one it replaces takes no more.
ALTER TABLE "hr_documents" ADD COLUMN IF NOT EXISTS "replaces_id" integer REFERENCES "hr_documents"("id") ON DELETE SET NULL;
