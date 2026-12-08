-- The till's own categories. One may stand for a group of products, and a product may be put in another, or kept off the till.
CREATE TABLE IF NOT EXISTS "pos_categories" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" varchar(100) NOT NULL,
  "color" varchar(30) NOT NULL DEFAULT '',
  "group_id" integer REFERENCES "product_groups"("id") ON DELETE SET NULL,
  "sort" integer NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS "pos_categories_group_uidx" ON "pos_categories" ("org_id", "group_id");
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "pos_visible" boolean NOT NULL DEFAULT true;
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "pos_category_id" integer REFERENCES "pos_categories"("id") ON DELETE SET NULL;
-- Tills go on showing the groups they showed.
INSERT INTO "pos_categories" ("org_id", "name", "color", "group_id", "sort")
  SELECT g.org_id, left(g.name, 100), COALESCE(g.color, ''), g.id, row_number() OVER (PARTITION BY g.org_id ORDER BY g.name) FROM "product_groups" g
  WHERE COALESCE(g.is_active, true) AND EXISTS (SELECT 1 FROM "products" p WHERE p.group_id = g.id AND p.is_active) ON CONFLICT DO NOTHING;
UPDATE "pos_registers" r SET "settings" = r.settings
  || jsonb_build_object('category', (SELECT c.id FROM "pos_categories" c WHERE c.org_id = r.org_id AND c.group_id::text = r.settings ->> 'category'))
  || jsonb_build_object('kitchenGroups', COALESCE((SELECT jsonb_agg(c.id) FROM "pos_categories" c WHERE c.org_id = r.org_id AND r.settings -> 'kitchenGroups' @> to_jsonb(c.group_id)), '[]'::jsonb));
