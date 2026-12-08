-- A private link for a customer to see their own statement and invoices.
-- The link is found by its hash; the encrypted copy is only for showing it again.
CREATE TABLE IF NOT EXISTS "customer_portal_links" (
  "customer_id" integer PRIMARY KEY REFERENCES "customers"("id") ON DELETE CASCADE,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "token_hash" char(64) NOT NULL UNIQUE,
  "token" text NOT NULL,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_by" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp NOT NULL DEFAULT now(),
  "last_seen_at" timestamp,
  "visits" integer NOT NULL DEFAULT 0
);
