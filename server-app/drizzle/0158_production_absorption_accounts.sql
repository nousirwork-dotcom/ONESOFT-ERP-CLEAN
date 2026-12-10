-- Absorbing a factory's wages and overheads into its closing stock: the finished goods stock account (debited)
-- and the account the absorbed costs are credited to («تكاليف صناعية محمّلة على المخزون»).
ALTER TABLE "production_cost_setups" ADD COLUMN IF NOT EXISTS "finished_goods_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "production_cost_setups" ADD COLUMN IF NOT EXISTS "absorption_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL;
