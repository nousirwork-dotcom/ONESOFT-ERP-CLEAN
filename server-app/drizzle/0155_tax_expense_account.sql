-- Input tax has two accounts: on purchases (account_id: the purchases group, inventory, assets) and on
-- expenses (expense_account_id: every other expense account); output tax stays on output_account_id.
ALTER TABLE "tax_definitions" ADD COLUMN IF NOT EXISTS "expense_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL;
