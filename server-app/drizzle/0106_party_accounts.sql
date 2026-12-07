-- Customer and supplier statements.
--
-- * Vouchers name the customer or supplier they settle, not only a typed name.
--   Existing vouchers keep their typed name and stay out of the statements.
-- * opening_balance: what was owed before the first document here. For a
--   customer positive = they owe us; for a supplier positive = we owe them.

ALTER TABLE "receipt_vouchers"
  ADD COLUMN IF NOT EXISTS "customer_id" integer REFERENCES "customers"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "supplier_id" integer REFERENCES "suppliers"("id") ON DELETE SET NULL;
ALTER TABLE "payment_vouchers"
  ADD COLUMN IF NOT EXISTS "customer_id" integer REFERENCES "customers"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "supplier_id" integer REFERENCES "suppliers"("id") ON DELETE SET NULL;

ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "opening_balance" numeric(18, 4) NOT NULL DEFAULT 0;
ALTER TABLE "suppliers" ADD COLUMN IF NOT EXISTS "opening_balance" numeric(18, 4) NOT NULL DEFAULT 0;

-- Columns the server reads that no migration created: on a newly installed
-- database the customers list and the ZATCA log could not be read at all.
ALTER TABLE "customers"
  ADD COLUMN IF NOT EXISTS "customer_type" varchar(20) NOT NULL DEFAULT 'individual',
  ADD COLUMN IF NOT EXISTS "registration_number" varchar(100),
  ADD COLUMN IF NOT EXISTS "short_address" varchar(200),
  ADD COLUMN IF NOT EXISTS "building_number" varchar(20),
  ADD COLUMN IF NOT EXISTS "additional_number" varchar(20),
  ADD COLUMN IF NOT EXISTS "postal_code" varchar(20),
  ADD COLUMN IF NOT EXISTS "city" varchar(100),
  ADD COLUMN IF NOT EXISTS "price_level" integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "max_discount_pct" numeric(5, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "can_sell_on_credit" boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "deal_start_date" timestamp,
  ADD COLUMN IF NOT EXISTS "deal_end_date" timestamp,
  ADD COLUMN IF NOT EXISTS "whatsapp_phone" varchar(50),
  ADD COLUMN IF NOT EXISTS "telegram_id" varchar(100),
  ADD COLUMN IF NOT EXISTS "default_send_method" varchar(20);
ALTER TABLE "zatca_logs"
  ADD COLUMN IF NOT EXISTS "user_id" integer,
  ADD COLUMN IF NOT EXISTS "user_name" varchar(200);
