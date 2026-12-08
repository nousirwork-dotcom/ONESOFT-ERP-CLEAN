-- Which design of the print library each document uses, and the print options.
CREATE TABLE IF NOT EXISTS "print_settings" (
  "org_id" integer PRIMARY KEY REFERENCES "organizations"("id") ON DELETE CASCADE,
  "designs" jsonb NOT NULL DEFAULT '{}',
  "options" jsonb NOT NULL DEFAULT '{}'
);
