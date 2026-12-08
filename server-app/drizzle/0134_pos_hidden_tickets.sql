-- When an order is split, what the kitchen already has goes with it: counted, but not shown there again.
ALTER TABLE "pos_tickets" ADD COLUMN IF NOT EXISTS "hidden" boolean NOT NULL DEFAULT false;
