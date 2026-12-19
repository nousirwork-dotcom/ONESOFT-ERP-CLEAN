-- Help & services screens that were only a "coming soon" page: rental contracts with their dues,
-- the follow-up log of customers, and internal notes. None of them touches the accounts or the stock.
CREATE TABLE IF NOT EXISTS "hs_rentals" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  -- 'out': we let it to a tenant; 'in': we rent it from a landlord.
  "side" varchar(3) NOT NULL DEFAULT 'out' CHECK ("side" IN ('out', 'in')),
  "contract_no" varchar(60) NOT NULL DEFAULT '',
  "party_name" varchar(200) NOT NULL,
  "party_phone" varchar(40) NOT NULL DEFAULT '',
  "property" varchar(300) NOT NULL DEFAULT '',
  "start_on" date NOT NULL,
  "end_on" date NOT NULL,
  "amount" numeric(18, 2) NOT NULL CHECK ("amount" >= 0),
  "every" varchar(8) NOT NULL DEFAULT 'month' CHECK ("every" IN ('month', 'quarter', 'half', 'year')),
  "days_before" integer NOT NULL DEFAULT 7 CHECK ("days_before" BETWEEN 0 AND 90),
  "notes" text NOT NULL DEFAULT '',
  "ended_at" timestamp,
  "created_by" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp NOT NULL DEFAULT now(),
  CHECK ("end_on" >= "start_on")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "hs_rentals_org_idx" ON "hs_rentals" ("org_id", "end_on");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "hs_rental_payments" (
  "id" serial PRIMARY KEY,
  "rental_id" integer NOT NULL REFERENCES "hs_rentals"("id") ON DELETE CASCADE,
  "due_on" date NOT NULL,
  "paid_on" date NOT NULL,
  "amount" numeric(18, 2) NOT NULL CHECK ("amount" > 0),
  "note" varchar(300) NOT NULL DEFAULT '',
  "created_by" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "hs_rental_payments_rental_idx" ON "hs_rental_payments" ("rental_id", "due_on");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "hs_followups" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "customer_id" integer NOT NULL REFERENCES "customers"("id") ON DELETE CASCADE,
  "contact_on" date NOT NULL,
  "kind" varchar(10) NOT NULL DEFAULT 'call' CHECK ("kind" IN ('call', 'visit', 'whatsapp', 'email', 'meeting', 'other')),
  "note" text NOT NULL DEFAULT '',
  -- The next contact planned; it is due in the bell on its day until it is marked done.
  "next_on" date,
  "next_done_at" timestamp,
  "created_by" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "hs_followups_customer_idx" ON "hs_followups" ("org_id", "customer_id", "contact_on");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "hs_notes" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "title" varchar(200) NOT NULL DEFAULT '',
  "body" text NOT NULL DEFAULT '',
  "color" varchar(10) NOT NULL DEFAULT 'yellow' CHECK ("color" IN ('yellow', 'blue', 'green', 'rose', 'grey')),
  "pinned" boolean NOT NULL DEFAULT false,
  -- Shared: every user with the notes screen sees it; otherwise only its writer (and a manager).
  "shared" boolean NOT NULL DEFAULT false,
  "created_by" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp NOT NULL DEFAULT now(),
  "updated_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "hs_notes_org_idx" ON "hs_notes" ("org_id", "created_by");
