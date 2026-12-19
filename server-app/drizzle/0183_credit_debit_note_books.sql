-- Credit and debit note books («إشعار دائن» / «إشعار مدين»): one for each branch that has sales books and none of
-- these yet. A credit note takes its branch's sales return book's settings (its accounts are the returns'), a debit
-- note its sales invoice book's; numbered CN01. / DN01. after the branch's number, from 1. Every column the source
-- book has is copied (read from the table itself), but its kind, code, name, prefix, sequences and foundation key.
DO $$
DECLARE
  cols text;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) INTO cols
  FROM information_schema.columns
  WHERE table_schema = current_schema() AND table_name = 'document_journals'
    AND column_name NOT IN ('id', 'doc_type', 'code', 'name', 'name2', 'number_prefix', 'current_seq', 'draft_current_seq',
      'foundation_key', 'include_in_foundation', 'record_origin', 'created_at', 'updated_at');

  -- kind, its source book's kind, its prefix letters, its name
  EXECUTE format($sql$
    INSERT INTO document_journals (doc_type, code, name, number_prefix, current_seq, draft_current_seq, %1$s)
    SELECT kind.doc_type,
           kind.letters || lpad((regexp_replace(w.code, '\D', '', 'g'))::bigint::text, 2, '0') || '.',
           kind.title || ' ' || w.name,
           kind.letters || lpad((regexp_replace(w.code, '\D', '', 'g'))::bigint::text, 2, '0') || '.',
           0, 0, %2$s
    FROM (VALUES ('credit_note', 'sales_return', 'CN', 'إشعار دائن'), ('debit_note', 'sales_invoice', 'DN', 'إشعار مدين'))
         AS kind(doc_type, source_type, letters, title)
    JOIN LATERAL (
      SELECT DISTINCT ON (b.org_id, b.warehouse_id) b.*
      FROM document_journals b
      WHERE b.doc_type = kind.source_type AND b.is_active AND b.warehouse_id IS NOT NULL
      ORDER BY b.org_id, b.warehouse_id, b.sort_order, b.id
    ) src ON true
    JOIN warehouses w ON w.id = src.warehouse_id AND w.org_id = src.org_id
    WHERE regexp_replace(w.code, '\D', '', 'g') <> ''
      AND NOT EXISTS (SELECT 1 FROM document_journals o WHERE o.org_id = src.org_id AND o.doc_type = kind.doc_type AND o.warehouse_id = src.warehouse_id)
      AND NOT EXISTS (SELECT 1 FROM document_journals o WHERE o.org_id = src.org_id AND o.doc_type = kind.doc_type
        AND lower(o.number_prefix) = lower(kind.letters || lpad((regexp_replace(w.code, '\D', '', 'g'))::bigint::text, 2, '0') || '.'))
  $sql$, cols, (SELECT string_agg('src.' || c, ', ') FROM unnest(string_to_array(cols, ', ')) AS c));
END $$;
