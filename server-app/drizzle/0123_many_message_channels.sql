-- Any number of channels of a kind (several Telegram bots), each with its name
-- and its own recipients.
ALTER TABLE "message_channels" DROP CONSTRAINT IF EXISTS "message_channels_pkey";
ALTER TABLE "message_channels" ADD COLUMN IF NOT EXISTS "id" serial PRIMARY KEY, ADD COLUMN IF NOT EXISTS "name" varchar(150);
INSERT INTO "message_channels" ("org_id", "channel")
SELECT DISTINCT r.org_id, r.channel FROM message_recipients r WHERE NOT EXISTS (SELECT 1 FROM message_channels c WHERE c.org_id = r.org_id AND c.channel = r.channel);
UPDATE "message_channels" SET "name" = CASE "channel" WHEN 'telegram' THEN 'تليجرام' WHEN 'whatsapp' THEN 'واتساب' ELSE 'الإيميل' END WHERE "name" IS NULL;
ALTER TABLE "message_channels" ALTER COLUMN "name" SET NOT NULL;
CREATE INDEX IF NOT EXISTS "message_channels_org_idx" ON "message_channels" ("org_id", "channel");

ALTER TABLE "message_recipients" ADD COLUMN IF NOT EXISTS "channel_id" integer REFERENCES "message_channels"("id") ON DELETE CASCADE;
UPDATE "message_recipients" r SET "channel_id" = c.id FROM "message_channels" c WHERE c.org_id = r.org_id AND c.channel = r.channel AND r.channel_id IS NULL;
ALTER TABLE "message_recipients" ALTER COLUMN "channel_id" SET NOT NULL;
ALTER TABLE "message_recipients" DROP CONSTRAINT IF EXISTS "message_recipients_org_id_channel_address_key";
CREATE UNIQUE INDEX IF NOT EXISTS "message_recipients_channel_address_uidx" ON "message_recipients" ("channel_id", "address");

ALTER TABLE "document_send_logs" ADD COLUMN IF NOT EXISTS "channel_id" integer REFERENCES "message_channels"("id") ON DELETE SET NULL;
UPDATE "document_send_logs" l SET "channel_id" = c.id FROM "message_channels" c WHERE c.org_id = l.org_id AND c.channel = l.method AND l.status = 'queued' AND l.channel_id IS NULL;
UPDATE "message_reports" r SET "settings" = r.settings - 'channel' || jsonb_build_object('channelId', c.id) FROM "message_channels" c WHERE c.org_id = r.org_id AND c.channel = r.settings ->> 'channel';
-- A draft may name a kind of channel that was never set up.
INSERT INTO "message_channels" ("org_id", "channel", "name")
SELECT DISTINCT r.org_id, r.settings ->> 'channel', CASE r.settings ->> 'channel' WHEN 'telegram' THEN 'تليجرام' WHEN 'whatsapp' THEN 'واتساب' ELSE 'الإيميل' END
FROM "message_campaigns" r WHERE r.settings ? 'channel' AND NOT EXISTS (SELECT 1 FROM "message_channels" c WHERE c.org_id = r.org_id AND c.channel = r.settings ->> 'channel');
UPDATE "message_campaigns" r SET "settings" = r.settings - 'channel' || jsonb_build_object('channelId', c.id) FROM "message_channels" c WHERE c.org_id = r.org_id AND c.channel = r.settings ->> 'channel';
