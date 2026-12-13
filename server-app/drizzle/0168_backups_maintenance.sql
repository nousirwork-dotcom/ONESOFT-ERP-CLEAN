-- Backups and maintenance (services/backups.ts, «الصيانة والإصلاح»).
--
-- * backup_settings: the automatic backup of this database — daily at a time or
--   every few hours, how many automatic copies to keep, and a second folder.
-- * backup_runs: every backup and recovery, with its file, size and outcome.
-- * maintenance_log: what was cleared or repaired, by whom and when.
-- * sync_node.branch_package: a branch key held only while «إنشاء قاعدة الفرع»
--   takes its backup, so the branch's copy carries its own key.
-- * sync_log: «سجل عمليات المزامنة» — exchanges, keys, branch databases, errors.

CREATE TABLE IF NOT EXISTS "backup_settings" (
  "id" smallint PRIMARY KEY DEFAULT 1 CHECK ("id" = 1),
  "enabled" boolean NOT NULL DEFAULT false,
  "mode" varchar(10) NOT NULL DEFAULT 'daily' CHECK ("mode" IN ('daily', 'hours')),
  "daily_time" time NOT NULL DEFAULT '02:00',
  "every_hours" smallint NOT NULL DEFAULT 6 CHECK ("every_hours" BETWEEN 1 AND 24),
  "keep_count" smallint NOT NULL DEFAULT 30 CHECK ("keep_count" BETWEEN 1 AND 365),
  "second_dir" text,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
INSERT INTO "backup_settings" ("id") VALUES (1) ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "backup_runs" (
  "id" serial PRIMARY KEY,
  "kind" varchar(12) NOT NULL CHECK ("kind" IN ('auto', 'manual', 'before', 'recover', 'branch')),
  "started_at" timestamptz NOT NULL DEFAULT now(),
  "finished_at" timestamptz,
  "file_name" text,
  "size_bytes" bigint,
  "verified" boolean NOT NULL DEFAULT false,
  "copied" boolean NOT NULL DEFAULT false,
  "ok" boolean NOT NULL DEFAULT false,
  "error" text,
  "user_id" integer
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "backup_runs_started_idx" ON "backup_runs" ("started_at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "maintenance_log" (
  "id" serial PRIMARY KEY,
  "action" varchar(40) NOT NULL,
  "detail" text NOT NULL DEFAULT '',
  "rows_affected" integer,
  "user_id" integer,
  "user_name" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "sync_node" ADD COLUMN IF NOT EXISTS "branch_package" text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "sync_log" (
  "id" bigserial PRIMARY KEY,
  "at" timestamptz NOT NULL DEFAULT now(),
  "site_id" smallint,
  "event" varchar(20) NOT NULL,
  "sent" integer NOT NULL DEFAULT 0,
  "received" integer NOT NULL DEFAULT 0,
  "ok" boolean NOT NULL DEFAULT true,
  "detail" text
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sync_log_at_idx" ON "sync_log" ("at" DESC);
