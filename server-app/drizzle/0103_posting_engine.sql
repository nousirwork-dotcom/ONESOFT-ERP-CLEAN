-- Posting engine: one rule per document type, per-book exceptions, a posting
-- log, and the checks every posting goes through (services/postingPipeline.ts).
--
-- * posting_rules: how each document type posts in an organization
--   (auto = with saving, manual, periodic = only from the posting center,
--   disabled). No row = manual, unpost allowed, i.e. today's behaviour.
-- * document_journals.posting_rule_mode: a book's exception; NULL follows its
--   document type's rule. Only 'disabled' is carried over from posting_mode:
--   'auto' never had any effect there, so it must not start posting by itself.
--   document_journals.allow_unpost = false keeps forbidding the unpost.
-- * posting_settings: closed-until date, and the posted-stock check.
-- * posting_log: every post / unpost attempt, successful or refused.

CREATE TABLE IF NOT EXISTS "posting_rules" (
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "doc_kind" varchar(30) NOT NULL,
  "mode" varchar(20) NOT NULL DEFAULT 'manual',
  "allow_unpost" boolean NOT NULL DEFAULT true,
  "updated_by" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_at" timestamp NOT NULL DEFAULT now(),
  PRIMARY KEY ("org_id", "doc_kind"),
  CONSTRAINT "posting_rules_mode_ck" CHECK ("mode" IN ('auto', 'manual', 'periodic', 'disabled'))
);

CREATE TABLE IF NOT EXISTS "posting_settings" (
  "org_id" integer PRIMARY KEY REFERENCES "organizations"("id") ON DELETE CASCADE,
  "closed_until" date,
  "require_posted_stock" boolean NOT NULL DEFAULT false,
  "updated_by" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_at" timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "posting_log" (
  "id" bigserial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "doc_kind" varchar(30) NOT NULL,
  "document_id" integer NOT NULL,
  "document_number" varchar(100),
  "document_date" date,
  "action" varchar(10) NOT NULL,
  "trigger" varchar(10) NOT NULL,
  "succeeded" boolean NOT NULL,
  "error" text,
  "entry_number" varchar(100),
  "run_id" uuid,
  "user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "user_name" varchar(255),
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "posting_log_org_idx" ON "posting_log" ("org_id", "id" DESC);
CREATE INDEX IF NOT EXISTS "posting_log_document_idx" ON "posting_log" ("org_id", "doc_kind", "document_id");

ALTER TABLE "document_journals" ADD COLUMN IF NOT EXISTS "posting_rule_mode" varchar(20);
UPDATE "document_journals" SET "posting_rule_mode" = 'disabled'
WHERE "posting_mode" = 'disabled' AND "posting_rule_mode" IS NULL;
