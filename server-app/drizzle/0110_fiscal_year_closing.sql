-- Closed fiscal years. Closing a year posts one entry that moves its revenue and
-- expenses to retained earnings, and locks the period (posting_settings.closed_until).
-- Balances carry over by themselves, so there is no opening entry.

CREATE TABLE IF NOT EXISTS "fiscal_year_closings" (
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "year" integer NOT NULL,
  "journal_entry_id" integer REFERENCES "journal_entries"("id") ON DELETE SET NULL,
  "retained_account_id" integer NOT NULL REFERENCES "chart_of_accounts"("id"),
  "net_profit" numeric(18, 4) NOT NULL,
  "closed_by" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "closed_at" timestamp NOT NULL DEFAULT now(),
  PRIMARY KEY ("org_id", "year")
);

-- The account a closed year's profit goes to, chosen by the user.
ALTER TABLE "posting_settings" ADD COLUMN IF NOT EXISTS "retained_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL;
