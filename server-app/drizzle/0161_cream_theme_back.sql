-- The cream comes back as the default; the neutral grey stays as a look of its own ("ون سوفت رمادي", tone = grey).
-- Only the values 0160 set are put back, and never on a theme that chose the grey look.
UPDATE "organizations" SET "theme_settings" = jsonb_set("theme_settings", '{background_color}', '"#ECE7DD"')
WHERE "theme_settings" IS NOT NULL AND "theme_settings" ->> 'tone' IS NULL AND upper("theme_settings" ->> 'background_color') = '#F0F0F0';
--> statement-breakpoint
UPDATE "organizations" SET "theme_settings" = jsonb_set("theme_settings", '{secondary_color}', '"#E4DFDA"')
WHERE "theme_settings" IS NOT NULL AND "theme_settings" ->> 'tone' IS NULL AND upper("theme_settings" ->> 'secondary_color') = '#E0E0E0';
--> statement-breakpoint
UPDATE "organizations" SET "theme_settings" = jsonb_set("theme_settings", '{login_background_value}', '"linear-gradient(145deg, #E8E0D4 0%, #D4CCC0 40%, #C8C0B4 100%)"')
WHERE "theme_settings" IS NOT NULL AND "theme_settings" ->> 'tone' IS NULL AND "theme_settings" ->> 'login_background_value' = 'linear-gradient(145deg, #E2E2E2 0%, #CFCFCF 40%, #C2C2C2 100%)';
