-- Invoices keep the rate that turns their amounts into the base currency.
--
-- The typed exchange rate was never applied before, so every stored invoice
-- keeps 1: its entries and statements stay exactly as they were posted.

ALTER TABLE "sales_invoices" ADD COLUMN IF NOT EXISTS "base_rate" numeric(18, 6) NOT NULL DEFAULT 1;
ALTER TABLE "purchase_invoices" ADD COLUMN IF NOT EXISTS "base_rate" numeric(18, 6) NOT NULL DEFAULT 1;
