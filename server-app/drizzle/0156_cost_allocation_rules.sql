-- Cost allocation rules (قواعد توزيع التكاليف), for reports only: no entry is made. A rule spreads what a cost
-- centre holds on chosen accounts over other centres, by a basis, from a date (and to one), in steps.
CREATE TABLE IF NOT EXISTS "cost_allocation_rules" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" varchar(255) NOT NULL,
  "source_center_id" integer NOT NULL REFERENCES "cost_centers"("id") ON DELETE CASCADE,
  "account_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "target_center_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "basis" varchar(30) NOT NULL DEFAULT 'equal',
  "driver_values" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "step" integer NOT NULL DEFAULT 1,
  "effective_from" date NOT NULL,
  "effective_to" date,
  "is_active" boolean NOT NULL DEFAULT true,
  "notes" text,
  "created_at" timestamp NOT NULL DEFAULT now(),
  "updated_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cost_allocation_rules_org_idx" ON "cost_allocation_rules" ("org_id", "is_active");
