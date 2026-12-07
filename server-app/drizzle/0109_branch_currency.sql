-- A branch (warehouse) can work in its own currency. Its vouchers keep their
-- currency and rate like invoices do; stored ones stay at 1, as they were posted.
-- "party_amount" is what a posted voucher took off the customer's or supplier's
-- balance in the base currency; the rest of it is an exchange difference.

ALTER TABLE "warehouses" ADD COLUMN IF NOT EXISTS "currency" varchar(10);
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "branch_prices" jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE "receipt_vouchers"
  ADD COLUMN IF NOT EXISTS "currency" varchar(10),
  ADD COLUMN IF NOT EXISTS "base_rate" numeric(18, 6) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "party_amount" numeric(18, 4);
ALTER TABLE "payment_vouchers"
  ADD COLUMN IF NOT EXISTS "currency" varchar(10),
  ADD COLUMN IF NOT EXISTS "base_rate" numeric(18, 6) NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "party_amount" numeric(18, 4);
ALTER TABLE "posting_settings" ADD COLUMN IF NOT EXISTS "fx_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL;
