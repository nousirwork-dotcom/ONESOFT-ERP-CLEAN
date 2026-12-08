-- A fiscal year runs between any two dates: the first one, or one that changes
-- the year, can be shorter than 12 months. Two may then start in one calendar
-- year, so a closed year is known by its last day.

ALTER TABLE "fiscal_year_closings" ADD COLUMN "starts_on" date;
ALTER TABLE "fiscal_year_closings" ADD COLUMN "ends_on" date;
UPDATE "fiscal_year_closings" c SET
  "starts_on" = make_date(c."year", COALESCE(s."fiscal_start_month", 1), 1),
  "ends_on" = (make_date(c."year" + 1, COALESCE(s."fiscal_start_month", 1), 1) - 1)
FROM "fiscal_year_closings" k LEFT JOIN "posting_settings" s ON s."org_id" = k."org_id"
WHERE k."org_id" = c."org_id" AND k."year" = c."year";
ALTER TABLE "fiscal_year_closings" ALTER COLUMN "starts_on" SET NOT NULL;
ALTER TABLE "fiscal_year_closings" DROP CONSTRAINT "fiscal_year_closings_pkey";
ALTER TABLE "fiscal_year_closings" DROP COLUMN "year";
ALTER TABLE "fiscal_year_closings" ADD PRIMARY KEY ("org_id", "ends_on");

-- The dates chosen for the year that is open. Empty: 12 months.
ALTER TABLE "posting_settings" ADD COLUMN "fiscal_from" date;
ALTER TABLE "posting_settings" ADD COLUMN "fiscal_to" date;
ALTER TABLE "posting_settings" DROP COLUMN "fiscal_start_month";
