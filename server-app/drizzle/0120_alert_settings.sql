-- Which alerts the bell shows and when. The alerts themselves are worked out
-- each time they are read, so there is nothing to keep in step.
CREATE TABLE IF NOT EXISTS "alert_settings" (
  "org_id" integer PRIMARY KEY REFERENCES "organizations"("id") ON DELETE CASCADE,
  "settings" jsonb NOT NULL
);
