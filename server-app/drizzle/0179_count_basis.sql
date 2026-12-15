-- What a count is counted against: the live book balance (every document, posted
-- or not; it waits for those up to its date to be posted), or the posted one.
ALTER TABLE "inventory_counts" ADD COLUMN IF NOT EXISTS "basis" varchar(10) NOT NULL DEFAULT 'live';
