-- Automatic backups weekly (a weekday at a time) or monthly (a day of the month
-- at a time), beside daily and every few hours (services/backups.ts).
-- weekday: 0 = Sunday … 6 = Saturday. month_day: 1–31; in a shorter month, its last day.

ALTER TABLE "backup_settings" DROP CONSTRAINT IF EXISTS "backup_settings_mode_check";
--> statement-breakpoint
ALTER TABLE "backup_settings" ADD CONSTRAINT "backup_settings_mode_check" CHECK ("mode" IN ('daily', 'hours', 'weekly', 'monthly'));
--> statement-breakpoint
ALTER TABLE "backup_settings" ADD COLUMN IF NOT EXISTS "weekday" smallint NOT NULL DEFAULT 5 CHECK ("weekday" BETWEEN 0 AND 6);
--> statement-breakpoint
ALTER TABLE "backup_settings" ADD COLUMN IF NOT EXISTS "month_day" smallint NOT NULL DEFAULT 1 CHECK ("month_day" BETWEEN 1 AND 31);
