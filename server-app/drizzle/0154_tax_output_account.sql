-- A tax's two accounts in journal entries: account_id takes it on purchases (a debit line: input tax),
-- output_account_id on sales (a credit line: output tax).
ALTER TABLE "tax_definitions" ADD COLUMN IF NOT EXISTS "output_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL;
