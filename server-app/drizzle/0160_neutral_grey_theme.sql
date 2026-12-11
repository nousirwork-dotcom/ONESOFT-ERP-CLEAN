-- The program's surfaces become neutral light grey (as Nama's #F0F0F0) in place of the cream. A saved theme
-- changes only where it still holds the old default; a colour an organisation chose stays.
UPDATE "organizations" SET "theme_settings" = jsonb_set("theme_settings", '{background_color}', '"#F0F0F0"')
WHERE "theme_settings" IS NOT NULL AND upper("theme_settings" ->> 'background_color') = '#ECE7DD';
--> statement-breakpoint
UPDATE "organizations" SET "theme_settings" = jsonb_set("theme_settings", '{secondary_color}', '"#E0E0E0"')
WHERE "theme_settings" IS NOT NULL AND upper("theme_settings" ->> 'secondary_color') = '#E4DFDA';
--> statement-breakpoint
UPDATE "organizations" SET "theme_settings" = jsonb_set("theme_settings", '{login_background_value}', '"linear-gradient(145deg, #E2E2E2 0%, #CFCFCF 40%, #C2C2C2 100%)"')
WHERE "theme_settings" IS NOT NULL AND "theme_settings" ->> 'login_background_value' = 'linear-gradient(145deg, #E8E0D4 0%, #D4CCC0 40%, #C8C0B4 100%)';
