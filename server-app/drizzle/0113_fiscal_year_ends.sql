-- Every year not closed yet can have its own length: the last days chosen for
-- them, in order. Years after the last one chosen are 12 months.

ALTER TABLE "posting_settings" ADD COLUMN "fiscal_ends" date[] NOT NULL DEFAULT '{}';
UPDATE "posting_settings" SET "fiscal_ends" = ARRAY["fiscal_to"] WHERE "fiscal_to" IS NOT NULL;
ALTER TABLE "posting_settings" DROP COLUMN "fiscal_to";
