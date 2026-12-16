-- A product shown on the till under more categories than its main one (as Odoo's several POS categories).
-- The main category (pos_category_id, else its group's) stays the one reports go by.
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "pos_more_categories" integer[] NOT NULL DEFAULT '{}';
