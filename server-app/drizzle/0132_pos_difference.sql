-- The journal entry of a till's shortage or surplus, or why there is none yet.
ALTER TABLE "pos_sessions" ADD COLUMN IF NOT EXISTS "entry_id" integer REFERENCES "journal_entries"("id") ON DELETE SET NULL;
ALTER TABLE "pos_sessions" ADD COLUMN IF NOT EXISTS "entry_error" varchar(500) NOT NULL DEFAULT '';
