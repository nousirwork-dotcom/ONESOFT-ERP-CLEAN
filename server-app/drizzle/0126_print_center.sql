-- The print center: the computers that can print, their printers, which printer
-- each kind of document goes to, and what was printed.
CREATE TABLE IF NOT EXISTS "print_devices" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  -- desktop: the program itself on that computer. hub: OneSoft DeviceHub.
  "kind" varchar(10) NOT NULL CHECK ("kind" IN ('desktop', 'hub')),
  "name" varchar(200) NOT NULL,
  "uuid" uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  "key_hash" varchar(64) NOT NULL UNIQUE,
  "windows_printers" jsonb NOT NULL DEFAULT '[]',
  "last_seen" timestamptz NOT NULL DEFAULT now(),
  -- DeviceHub repeats a request whose answer was lost: the same number gets the same jobs.
  "request_seq" bigint NOT NULL DEFAULT 0,
  "request_digest" varchar(64) NOT NULL DEFAULT '',
  "request_jobs" integer[] NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS "print_pairing_codes" (
  "code_hash" varchar(64) PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "expires_at" timestamptz NOT NULL
);
-- DeviceHub tells printers apart by this number alone, and may remember small ones from Odoo.
CREATE SEQUENCE IF NOT EXISTS "print_printers_id_seq" AS integer START WITH 500001;
CREATE TABLE IF NOT EXISTS "print_printers" (
  "id" integer PRIMARY KEY DEFAULT nextval('print_printers_id_seq'),
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "device_id" integer NOT NULL REFERENCES "print_devices"("id") ON DELETE CASCADE,
  "windows_name" varchar(300) NOT NULL,
  UNIQUE ("device_id", "windows_name")
);
CREATE TABLE IF NOT EXISTS "print_rules" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "kind" varchar(20) NOT NULL,
  "branch_id" integer REFERENCES "warehouses"("id") ON DELETE CASCADE,
  -- The computer the user prints from, not the printer's.
  "device_id" integer REFERENCES "print_devices"("id") ON DELETE CASCADE,
  "printer_id" integer NOT NULL REFERENCES "print_printers"("id") ON DELETE CASCADE,
  "copies" integer NOT NULL DEFAULT 1,
  "preview" boolean NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS "print_jobs" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "uuid" uuid NOT NULL UNIQUE,
  "printer_id" integer REFERENCES "print_printers"("id") ON DELETE SET NULL,
  "device_id" integer REFERENCES "print_devices"("id") ON DELETE SET NULL,
  "printer_name" varchar(300) NOT NULL,
  "name" varchar(200) NOT NULL,
  "html" text,
  "pdf" bytea,
  "copies" integer NOT NULL DEFAULT 1,
  "status" varchar(25) NOT NULL DEFAULT 'queued',
  "error" varchar(500) NOT NULL DEFAULT '',
  "token" varchar(40) NOT NULL DEFAULT '',
  "attempt_id" varchar(100) NOT NULL DEFAULT '',
  -- The computer was allowed to send it to the printer: from here it may be on paper.
  "authorized" boolean NOT NULL DEFAULT false,
  "created_by" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "expires_at" timestamptz NOT NULL DEFAULT now() + interval '15 minutes'
);
CREATE INDEX IF NOT EXISTS "print_jobs_open_idx" ON "print_jobs" ("printer_id", "id") WHERE "status" = 'queued';
CREATE INDEX IF NOT EXISTS "print_jobs_org_idx" ON "print_jobs" ("org_id", "id");
