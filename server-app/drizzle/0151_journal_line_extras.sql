-- A journal entry line may carry what a supplier's invoice says (its tax number, number and date), and a tax:
-- the line's amount is then before tax, and a tax line of its own (tax_of = that line's sort order) carries it.
-- A tax line is never taxed again. A tax definition may name the account its amount goes to.
ALTER TABLE "journal_entry_lines" ADD COLUMN IF NOT EXISTS "supplier_tax_number" varchar(30);
--> statement-breakpoint
ALTER TABLE "journal_entry_lines" ADD COLUMN IF NOT EXISTS "supplier_invoice_number" varchar(100);
--> statement-breakpoint
ALTER TABLE "journal_entry_lines" ADD COLUMN IF NOT EXISTS "supplier_invoice_date" date;
--> statement-breakpoint
ALTER TABLE "journal_entry_lines" ADD COLUMN IF NOT EXISTS "tax_id" integer REFERENCES "tax_definitions"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "journal_entry_lines" ADD COLUMN IF NOT EXISTS "tax_of" integer;
--> statement-breakpoint
ALTER TABLE "tax_definitions" ADD COLUMN IF NOT EXISTS "account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL;
