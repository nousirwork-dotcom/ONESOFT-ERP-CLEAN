-- A sales book may require its invoices to name a customer (none: «عميل نقدي»). On by default; the point of
-- sale's books, which sell to walk-in customers, start with it off.
ALTER TABLE "document_journals" ADD COLUMN IF NOT EXISTS "require_customer" boolean NOT NULL DEFAULT true;
--> statement-breakpoint
UPDATE "document_journals" SET "require_customer" = false
WHERE "id" IN (SELECT "journal_id" FROM "pos_registers" WHERE "journal_id" IS NOT NULL
               UNION SELECT "return_journal_id" FROM "pos_registers" WHERE "return_journal_id" IS NOT NULL);
