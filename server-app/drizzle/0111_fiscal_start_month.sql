-- The month a fiscal year starts in: 7 means 1 July to 30 June.
-- A year is known by the calendar year it starts in.

ALTER TABLE "posting_settings" ADD COLUMN IF NOT EXISTS "fiscal_start_month" smallint NOT NULL DEFAULT 1
  CHECK ("fiscal_start_month" BETWEEN 1 AND 12);
