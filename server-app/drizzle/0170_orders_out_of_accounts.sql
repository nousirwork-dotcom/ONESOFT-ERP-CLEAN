-- Sales orders and quotations were written in the instant account layer at
-- saving, as if they were invoices, and stood in the account balances though
-- nothing was sold. They are no longer written; what was written goes.

DELETE FROM "pending_account_movements" p
USING "sales_invoices" s
WHERE p."source_doc_type" = 'sales_invoice'
  AND p."source_doc_id" = s."id"
  AND p."org_id" = s."org_id"
  AND p."status" = 'unposted'
  AND s."invoice_type" IN ('order', 'quote');
