-- Fixed assets: groups with their accounts, the asset file, and the documents that move an asset's value.
CREATE TABLE IF NOT EXISTS "asset_groups" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "code" varchar(20) NOT NULL,
  "name" varchar(150) NOT NULL,
  -- What a new asset of the group starts with.
  "life_months" integer NOT NULL DEFAULT 60 CHECK ("life_months" BETWEEN 1 AND 1200),
  "salvage_percent" numeric(7,4) NOT NULL DEFAULT 0 CHECK ("salvage_percent" >= 0 AND "salvage_percent" < 100),
  "asset_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL,
  "accumulated_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL,
  "expense_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL,
  -- Where a disposal's gain or loss goes.
  "result_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "asset_groups_code_uidx" ON "asset_groups" ("org_id", "code");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "fixed_assets" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "code" varchar(30) NOT NULL,
  "name" varchar(200) NOT NULL,
  "group_id" integer NOT NULL REFERENCES "asset_groups"("id"),
  "warehouse_id" integer REFERENCES "warehouses"("id") ON DELETE SET NULL,
  "cost_center" varchar(100) NOT NULL DEFAULT '',
  "serial_no" varchar(100) NOT NULL DEFAULT '',
  "location" varchar(150) NOT NULL DEFAULT '',
  "custodian" varchar(150) NOT NULL DEFAULT '',
  "supplier" varchar(200) NOT NULL DEFAULT '',
  "purchase_ref" varchar(100) NOT NULL DEFAULT '',
  "purchase_date" date NOT NULL,
  -- Depreciation runs from here to the end of the asset's life.
  "start_date" date NOT NULL,
  "cost" numeric(18,4) NOT NULL CHECK ("cost" >= 0),
  "salvage" numeric(18,4) NOT NULL DEFAULT 0 CHECK ("salvage" >= 0),
  "life_months" integer NOT NULL CHECK ("life_months" BETWEEN 1 AND 1200),
  -- Depreciation before the program, up to opening_date.
  "opening_accumulated" numeric(18,4) NOT NULL DEFAULT 0 CHECK ("opening_accumulated" >= 0),
  "opening_date" date,
  "status" varchar(10) NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'disposed')),
  "notes" varchar(1000) NOT NULL DEFAULT '',
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "fixed_assets_code_uidx" ON "fixed_assets" ("org_id", "code");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fixed_assets_group_idx" ON "fixed_assets" ("group_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "asset_documents" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "number" varchar(30) NOT NULL,
  -- properties: a change of value, life or salvage; depreciation; disposal: sale or scrapping.
  "kind" varchar(15) NOT NULL CHECK ("kind" IN ('properties', 'depreciation', 'disposal')),
  "doc_date" date NOT NULL,
  "warehouse_id" integer REFERENCES "warehouses"("id") ON DELETE SET NULL,
  "description" varchar(500) NOT NULL DEFAULT '',
  -- The other side: what paid for a change of value, or received a sale's price.
  "counter_account_id" integer REFERENCES "chart_of_accounts"("id") ON DELETE SET NULL,
  "proceeds" numeric(18,4) NOT NULL DEFAULT 0 CHECK ("proceeds" >= 0),
  "status" varchar(10) NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft', 'posted')),
  "journal_entry_id" integer REFERENCES "journal_entries"("id") ON DELETE SET NULL,
  "user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "posted_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "asset_documents_number_uidx" ON "asset_documents" ("org_id", "kind", "number");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "asset_document_lines" (
  "id" serial PRIMARY KEY,
  "document_id" integer NOT NULL REFERENCES "asset_documents"("id") ON DELETE CASCADE,
  "org_id" integer NOT NULL,
  "asset_id" integer NOT NULL REFERENCES "fixed_assets"("id"),
  -- Depreciation: its amount. Properties: the change of cost (less is negative). Disposal: the book value given up.
  "amount" numeric(18,4) NOT NULL DEFAULT 0,
  "from_date" date,
  "to_date" date,
  "new_life_months" integer CHECK ("new_life_months" BETWEEN 1 AND 1200),
  "new_salvage" numeric(18,4) CHECK ("new_salvage" >= 0),
  "note" varchar(300) NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "asset_document_lines_asset_idx" ON "asset_document_lines" ("asset_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "asset_document_lines_document_idx" ON "asset_document_lines" ("document_id");
