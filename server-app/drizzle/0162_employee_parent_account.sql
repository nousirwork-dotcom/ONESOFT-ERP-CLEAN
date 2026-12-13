-- The gathering account an employee's own account opens under, chosen on the employee's card.
-- Empty: the one the HR settings name.
ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "parent_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL;
