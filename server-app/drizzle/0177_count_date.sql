-- «تاريخ الجرد»: the day a count is of. Its book balance is the stock at the
-- end of that day, and its entry and vouchers are dated by it. Counts before
-- it are of the day they started. Each line may carry a note («ملحوظة»).
ALTER TABLE "inventory_counts" ADD COLUMN IF NOT EXISTS "count_date" date;
--> statement-breakpoint
UPDATE "inventory_counts" SET "count_date" = "created_at"::date WHERE "count_date" IS NULL;
--> statement-breakpoint
ALTER TABLE "inventory_count_items" ADD COLUMN IF NOT EXISTS "note" varchar(500);
