-- The count sheet: where an item is kept in each branch and its turn in the
-- count ({"<warehouse id>": {"shelf": "رف 3", "order": 12}}). Products are master
-- data, so every branch has them.
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "count_places" jsonb NOT NULL DEFAULT '{}'::jsonb;
--> statement-breakpoint
-- The sale price a counted difference was valued at when posted («تقييم بسعر البيع»).
ALTER TABLE "inventory_count_items" ADD COLUMN IF NOT EXISTS "sale_price" numeric(18,4);
