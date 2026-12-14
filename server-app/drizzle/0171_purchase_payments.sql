-- A purchase or its return may be paid more than one way: part in cash, part by
-- the bank, the rest on the supplier's account. NULL: paid one way, by payment_method.

ALTER TABLE "purchase_invoices" ADD COLUMN IF NOT EXISTS "payment_breakdown" jsonb;
