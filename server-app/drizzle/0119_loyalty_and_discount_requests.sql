-- Loyalty points, gift cards and wallets, and requests to go over a seller's
-- discount limit. A balance is always the sum of its moves: deleting an invoice
-- or a receipt takes its moves with it.

CREATE TABLE IF NOT EXISTS "loyalty_settings" (
  "org_id" integer PRIMARY KEY REFERENCES "organizations"("id") ON DELETE CASCADE,
  "settings" jsonb NOT NULL,
  -- What is owed on cards: charging credits it, paying with a card debits it.
  "card_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS "loyalty_cards" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "kind" varchar(10) NOT NULL CHECK ("kind" IN ('gift', 'wallet')),
  "code" varchar(40) NOT NULL,
  "customer_id" integer REFERENCES "customers"("id") ON DELETE RESTRICT,
  "expires_on" date,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CHECK ("kind" = 'gift' OR "customer_id" IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS "loyalty_cards_code_uidx" ON "loyalty_cards" ("org_id", upper("code"));
CREATE UNIQUE INDEX IF NOT EXISTS "loyalty_cards_wallet_uidx" ON "loyalty_cards" ("customer_id") WHERE "kind" = 'wallet';

-- A move is of a customer's points or of a card's money.
CREATE TABLE IF NOT EXISTS "loyalty_moves" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "customer_id" integer REFERENCES "customers"("id") ON DELETE CASCADE,
  "card_id" integer REFERENCES "loyalty_cards"("id") ON DELETE RESTRICT,
  "amount" numeric(18, 4) NOT NULL,
  "reason" varchar(200) NOT NULL,
  "invoice_id" integer REFERENCES "sales_invoices"("id") ON DELETE CASCADE,
  "receipt_id" integer REFERENCES "receipt_vouchers"("id") ON DELETE CASCADE,
  "user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CHECK (("customer_id" IS NULL) <> ("card_id" IS NULL))
);
CREATE INDEX IF NOT EXISTS "loyalty_moves_customer_idx" ON "loyalty_moves" ("customer_id");
CREATE INDEX IF NOT EXISTS "loyalty_moves_card_idx" ON "loyalty_moves" ("card_id");
CREATE INDEX IF NOT EXISTS "loyalty_moves_invoice_idx" ON "loyalty_moves" ("invoice_id");
CREATE INDEX IF NOT EXISTS "loyalty_moves_receipt_idx" ON "loyalty_moves" ("receipt_id");

CREATE TABLE IF NOT EXISTS "discount_requests" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "customer_id" integer REFERENCES "customers"("id") ON DELETE CASCADE,
  -- In percent, above what the rules give.
  "line_pct" numeric(9, 6) NOT NULL,
  "doc_pct" numeric(9, 6) NOT NULL,
  "amount" numeric(18, 4) NOT NULL,
  "reason" varchar(500) NOT NULL,
  "status" varchar(10) NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'approved', 'rejected')),
  "requested_by" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "requested_name" varchar(255) NOT NULL DEFAULT '',
  "requested_at" timestamptz NOT NULL DEFAULT now(),
  "decided_by" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "decided_name" varchar(255),
  "decided_at" timestamptz,
  "note" varchar(500),
  "valid_until" timestamptz,
  "used_invoice_id" integer REFERENCES "sales_invoices"("id") ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS "discount_requests_open_idx" ON "discount_requests" ("org_id", "status");
CREATE INDEX IF NOT EXISTS "discount_requests_user_idx" ON "discount_requests" ("requested_by", "status");

-- The free goods of an offer: their own line, without a price.
ALTER TABLE "sales_invoice_items" ADD COLUMN IF NOT EXISTS "is_free" boolean NOT NULL DEFAULT false;
