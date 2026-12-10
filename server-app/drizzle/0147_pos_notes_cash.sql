-- The till's ready notes, picked with a press instead of typed, and the banknotes and coins a cashier
-- counts the drawer by. One row an organization; a list still null shows the usual one.
CREATE TABLE IF NOT EXISTS "pos_lists" (
  "org_id" integer PRIMARY KEY,
  "notes" jsonb,
  "denominations" jsonb,
  "updated_at" timestamp NOT NULL DEFAULT now()
);
