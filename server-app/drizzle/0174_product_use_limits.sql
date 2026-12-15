-- «توقيف وإخفاء الأصناف»: whom a product is stopped for (seen, not sold or bought)
-- or hidden from (not seen at all): everyone, a user, or a branch. Kept on the
-- product, so that it reaches the branches with it. Takes the place of 0172's two
-- columns, which stopped a product for everyone only.
-- [{ kind: 'stop'|'hide', userId: n|null, warehouseId: n|null, reason, by, at }]

ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "use_limits" jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint
UPDATE "products" SET "use_limits" = jsonb_build_array(jsonb_build_object('kind', 'stop', 'userId', NULL, 'warehouseId', NULL, 'reason', COALESCE("stop_reason", ''), 'by', '', 'at', "stopped_at"))
  WHERE "stopped_at" IS NOT NULL AND "use_limits" = '[]'::jsonb;
--> statement-breakpoint
ALTER TABLE "products" DROP COLUMN IF EXISTS "stopped_at";
--> statement-breakpoint
ALTER TABLE "products" DROP COLUMN IF EXISTS "stop_reason";
