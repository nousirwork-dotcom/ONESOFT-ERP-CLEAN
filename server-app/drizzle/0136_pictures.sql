-- Pictures of products and of the till's categories, apart from their rows so that lists stay light.
CREATE TABLE IF NOT EXISTS "pictures" (
  "kind" varchar(20) NOT NULL CHECK ("kind" IN ('product', 'category')),
  "ref_id" integer NOT NULL,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "type" varchar(20) NOT NULL,
  "data" bytea NOT NULL,
  PRIMARY KEY ("kind", "ref_id")
);
-- When it was last changed; null is no picture.
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "picture_at" timestamptz;
ALTER TABLE "pos_categories" ADD COLUMN IF NOT EXISTS "picture_at" timestamptz;
