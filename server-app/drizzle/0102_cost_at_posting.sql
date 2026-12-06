-- Average cost at posting (decision 2026-12-06: branches save, the center posts).
--
-- The weighted average cost per warehouse moves from purchase SAVE to purchase
-- POST, and the cost of goods sold is taken at sales POST, not at save.
--
-- * inventory.unposted_quantity: the part of inventory.quantity that comes
--   from saved-but-unposted sales and purchase documents. It is maintained by
--   a trigger on pending_stock_movements, so every save / delete / post /
--   unpost path keeps it right without touching each code path.
--   Posted quantity = quantity - unposted_quantity. Every other stock change
--   (opening balances, counts, manual vouchers) is posted by definition.
-- * stock_voucher_items.avg_cost_before / avg_cost_after / posted_qty_before:
--   what a purchase posting did to the warehouse average, so unposting can
--   restore it exactly, and refuse when a later posting changed it since.

ALTER TABLE "inventory"
  ADD COLUMN IF NOT EXISTS "unposted_quantity" numeric(18, 4) NOT NULL DEFAULT 0;

UPDATE "inventory" AS i
SET "unposted_quantity" = COALESCE(p.total, 0)
FROM (
  SELECT "org_id", "product_id", "warehouse_id", SUM("quantity") AS total
  FROM "pending_stock_movements"
  WHERE "status" = 'unposted'
  GROUP BY "org_id", "product_id", "warehouse_id"
) AS p
WHERE i."org_id" = p."org_id"
  AND i."product_id" = p."product_id"
  AND i."warehouse_id" IS NOT DISTINCT FROM p."warehouse_id";

ALTER TABLE "stock_voucher_items"
  ADD COLUMN IF NOT EXISTS "avg_cost_before" numeric(18, 4),
  ADD COLUMN IF NOT EXISTS "avg_cost_after" numeric(18, 4),
  ADD COLUMN IF NOT EXISTS "posted_qty_before" numeric(18, 4);

-- Keeps inventory.unposted_quantity equal to the sum of unposted pending
-- stock movements for the same organization, product and warehouse.
CREATE OR REPLACE FUNCTION "onesoft_track_unposted_quantity"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD."status" = 'unposted' THEN
    UPDATE "inventory"
    SET "unposted_quantity" = "unposted_quantity" - OLD."quantity"
    WHERE "org_id" = OLD."org_id"
      AND "product_id" = OLD."product_id"
      AND "warehouse_id" IS NOT DISTINCT FROM OLD."warehouse_id";
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW."status" = 'unposted' THEN
    UPDATE "inventory"
    SET "unposted_quantity" = "unposted_quantity" + NEW."quantity"
    WHERE "org_id" = NEW."org_id"
      AND "product_id" = NEW."product_id"
      AND "warehouse_id" IS NOT DISTINCT FROM NEW."warehouse_id";
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS "onesoft_track_unposted_quantity_trg" ON "pending_stock_movements";
CREATE TRIGGER "onesoft_track_unposted_quantity_trg"
  AFTER INSERT OR UPDATE OR DELETE ON "pending_stock_movements"
  FOR EACH ROW EXECUTE FUNCTION "onesoft_track_unposted_quantity"();
