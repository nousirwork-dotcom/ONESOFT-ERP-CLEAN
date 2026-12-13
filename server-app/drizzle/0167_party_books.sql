-- Customers' and suppliers' books (docs/BRANCH_SITES_AND_OWNERSHIP_DESIGN.md §7, phase 6).
--
-- * A customers' or suppliers' book names the gathering account («حساب الأستاذ»)
--   its parties' own accounts open under.
-- * Each customer and supplier remembers the book it was added from: its code
--   is numbered from that book, and its account opens under the book's account.
-- * The gathering accounts set in «حسابات الملفات» move to every customers' and
--   suppliers' book that has none, so nothing stops when that screen goes.

ALTER TABLE "document_journals" ADD COLUMN IF NOT EXISTS "party_parent_account_id" integer
  REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "journal_id" integer REFERENCES "document_journals"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN IF NOT EXISTS "journal_id" integer REFERENCES "document_journals"("id") ON DELETE SET NULL;
--> statement-breakpoint
UPDATE "document_journals" j SET "party_parent_account_id" = s."customer_parent_account_id"
FROM "own_account_settings" s
WHERE s."org_id" = j."org_id" AND j."doc_type" = 'customers_journal'
  AND j."party_parent_account_id" IS NULL AND s."customer_parent_account_id" IS NOT NULL;
--> statement-breakpoint
UPDATE "document_journals" j SET "party_parent_account_id" = s."supplier_parent_account_id"
FROM "own_account_settings" s
WHERE s."org_id" = j."org_id" AND j."doc_type" = 'suppliers_journal'
  AND j."party_parent_account_id" IS NULL AND s."supplier_parent_account_id" IS NOT NULL;
