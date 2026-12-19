-- With tens of thousands of documents (the 30,000-invoice stress run), reports and screens read their
-- lines, entries and parties without an index: each a scan of the whole table. The usual ways in.
CREATE INDEX IF NOT EXISTS "sales_invoice_items_invoice_idx" ON "sales_invoice_items" ("invoice_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_invoice_items_invoice_idx" ON "purchase_invoice_items" ("invoice_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stock_voucher_items_voucher_idx" ON "stock_voucher_items" ("voucher_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "journal_entry_lines_entry_idx" ON "journal_entry_lines" ("entry_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "journal_entry_lines_account_idx" ON "journal_entry_lines" ("account_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "journal_entries_date_idx" ON "journal_entries" ("org_id", "entry_date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "journal_entries_source_idx" ON "journal_entries" ("org_id", "source_doc_type", "source_doc_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_invoices_date_idx" ON "sales_invoices" ("org_id", "invoice_date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_invoices_customer_idx" ON "sales_invoices" ("org_id", "customer_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchase_invoices_date_idx" ON "purchase_invoices" ("org_id", "invoice_date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "receipt_vouchers_customer_idx" ON "receipt_vouchers" ("org_id", "customer_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pending_account_movements_account_idx" ON "pending_account_movements" ("org_id", "account_id", "movement_date");
