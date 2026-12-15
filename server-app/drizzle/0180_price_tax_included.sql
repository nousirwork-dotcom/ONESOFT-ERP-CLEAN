-- A product whose sale price already holds its tax (the card's "includes tax" on the main price).
-- It was kept only in the card's notes, where the till did not read it.
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "price_tax_included" boolean NOT NULL DEFAULT false;
UPDATE "products" SET "price_tax_included" = true WHERE "notes" ~ '"price1Tax"\s*:\s*true';
