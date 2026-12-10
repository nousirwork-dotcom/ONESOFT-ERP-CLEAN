-- A cost centre's three categories (فئات), as Aswaq's card has them, to group and filter centres.
ALTER TABLE "cost_centers" ADD COLUMN IF NOT EXISTS "category1" varchar(100);
--> statement-breakpoint
ALTER TABLE "cost_centers" ADD COLUMN IF NOT EXISTS "category2" varchar(100);
--> statement-breakpoint
ALTER TABLE "cost_centers" ADD COLUMN IF NOT EXISTS "category3" varchar(100);
