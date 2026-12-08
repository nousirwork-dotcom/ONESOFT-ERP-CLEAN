-- Things to be reminded of: a customer who promised to pay on a day, or any
-- other work. A promise is kept once the customer's receipts since then cover it.
CREATE TABLE IF NOT EXISTS "reminders" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "kind" varchar(10) NOT NULL CHECK ("kind" IN ('promise', 'task')),
  "title" varchar(300) NOT NULL DEFAULT '',
  "customer_id" integer REFERENCES "customers"("id") ON DELETE CASCADE,
  "amount" numeric(18, 4),
  "due_on" date NOT NULL,
  "days_before" integer NOT NULL DEFAULT 0,
  "repeat" varchar(10) NOT NULL DEFAULT 'none' CHECK ("repeat" IN ('none', 'week', 'month', 'year')),
  -- Nobody named: whoever may see it.
  "for_user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "created_by" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp NOT NULL DEFAULT now(),
  "done_at" timestamp
);
CREATE INDEX IF NOT EXISTS "reminders_open_idx" ON "reminders" ("org_id", "due_on") WHERE "done_at" IS NULL;
