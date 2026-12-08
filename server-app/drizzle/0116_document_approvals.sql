-- Documents that wait for someone to approve them. Each time a document is
-- sent there is one row; its last row says where it stands:
--   pending  - waiting
--   rejected - sent back with a reason, until it is edited and sent again
--   approved - takes effect and posts by its rule
-- A pending or rejected document is "held": it does not post, and (invoices of
-- sale apart) touches neither the stock nor the accounts.

CREATE TABLE IF NOT EXISTS "document_approvals" (
  "id" serial PRIMARY KEY,
  "global_id" uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "doc_table" varchar(20) NOT NULL,
  "document_id" integer NOT NULL,
  "screen" varchar(40) NOT NULL,
  "document_number" varchar(100) NOT NULL DEFAULT '',
  "document_date" date NOT NULL,
  "amount" numeric(18, 4),
  "warehouse_id" integer,
  "journal_id" integer,
  "status" varchar(10) NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'approved', 'rejected')),
  "revision" integer NOT NULL DEFAULT 1,
  "requested_by" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "requested_name" varchar(255) NOT NULL DEFAULT '',
  "requested_at" timestamptz NOT NULL DEFAULT now(),
  "decided_by" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "decided_name" varchar(255),
  "decided_at" timestamptz,
  "reason" text
);
CREATE INDEX IF NOT EXISTS "document_approvals_document_idx" ON "document_approvals" ("doc_table", "document_id", "id");
CREATE INDEX IF NOT EXISTS "document_approvals_open_idx" ON "document_approvals" ("org_id") WHERE "status" <> 'approved';
CREATE UNIQUE INDEX IF NOT EXISTS "document_approvals_pending_uidx" ON "document_approvals" ("doc_table", "document_id") WHERE "status" = 'pending';

DROP TRIGGER IF EXISTS "onesoft_sync_capture_trg" ON "document_approvals";
CREATE TRIGGER "onesoft_sync_capture_trg" AFTER INSERT OR UPDATE OR DELETE ON "document_approvals"
  FOR EACH ROW EXECUTE FUNCTION "onesoft_sync_capture"();

CREATE OR REPLACE FUNCTION "onesoft_is_held"(target_table text, target_id integer) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT COALESCE((SELECT "status" <> 'approved' FROM "document_approvals"
    WHERE "doc_table" = target_table AND "document_id" = target_id ORDER BY "id" DESC LIMIT 1), false)
$$;
