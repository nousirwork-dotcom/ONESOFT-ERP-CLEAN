-- Print designs a user drew. "kind" is the group of documents it fits.
CREATE TABLE IF NOT EXISTS "print_designs" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "kind" varchar(20) NOT NULL,
  "name" varchar(100) NOT NULL,
  "design" jsonb NOT NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "print_designs_org_idx" ON "print_designs" ("org_id");
