-- «تعليق الترحيل»: a document the posting engine leaves alone until it is released.
-- Kept at the center, which is where documents are posted; a branch only saves.

CREATE TABLE IF NOT EXISTS "posting_holds" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "doc_table" varchar(20) NOT NULL,
  "document_id" integer NOT NULL,
  "reason" varchar(300) NOT NULL DEFAULT '',
  "held_by" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "held_name" varchar(255) NOT NULL DEFAULT '',
  "held_at" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("org_id", "doc_table", "document_id")
);
