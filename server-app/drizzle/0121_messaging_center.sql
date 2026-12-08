-- The messaging center: channels, who receives, scheduled reports, campaigns.
-- document_send_logs becomes both the queue and the log of every message.
CREATE TABLE IF NOT EXISTS "message_channels" (
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "channel" varchar(20) NOT NULL CHECK ("channel" IN ('telegram', 'whatsapp', 'email')),
  "enabled" boolean NOT NULL DEFAULT false,
  "settings" jsonb NOT NULL DEFAULT '{}',
  "secret" text,
  "last_update_id" bigint NOT NULL DEFAULT 0,
  PRIMARY KEY ("org_id", "channel")
);

CREATE TABLE IF NOT EXISTS "message_recipients" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "channel" varchar(20) NOT NULL,
  "address" varchar(255) NOT NULL,
  "name" varchar(255) NOT NULL,
  "kind" varchar(20) NOT NULL DEFAULT 'person',
  "customer_id" integer REFERENCES "customers"("id") ON DELETE SET NULL,
  "is_internal" boolean NOT NULL DEFAULT false,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp NOT NULL DEFAULT now(),
  UNIQUE ("org_id", "channel", "address")
);

CREATE TABLE IF NOT EXISTS "message_reports" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "run_as_user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "name" varchar(150) NOT NULL,
  "is_active" boolean NOT NULL DEFAULT true,
  "settings" jsonb NOT NULL,
  -- The last turn that was sent, so each is sent once.
  "last_turn" varchar(60),
  "started_at" timestamp NOT NULL DEFAULT now(),
  "last_sent_at" timestamp,
  "last_result" text
);

CREATE TABLE IF NOT EXISTS "message_campaigns" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "created_by" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "name" varchar(150) NOT NULL,
  "settings" jsonb NOT NULL,
  "sent_at" timestamp,
  "created_at" timestamp NOT NULL DEFAULT now()
);

ALTER TABLE "document_send_logs"
  ADD COLUMN IF NOT EXISTS "subject" varchar(500),
  ADD COLUMN IF NOT EXISTS "attempts" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "next_at" timestamp,
  ADD COLUMN IF NOT EXISTS "ref_id" integer,
  ADD COLUMN IF NOT EXISTS "file_name" varchar(255),
  ADD COLUMN IF NOT EXISTS "file" bytea;
CREATE INDEX IF NOT EXISTS "document_send_logs_queue_idx" ON "document_send_logs" ("next_at") WHERE "status" IN ('queued', 'sending');
CREATE INDEX IF NOT EXISTS "document_send_logs_doc_idx" ON "document_send_logs" ("org_id", "doc_type", "doc_id", "ref_id");

-- What was set up before moves over, and the keys leave the old places.
INSERT INTO "message_channels" ("org_id", "channel", "enabled", "settings", "secret")
SELECT DISTINCT ON (org_id) org_id, 'telegram', telegram_bot_token IS NOT NULL AND telegram_bot_token <> '', '{}'::jsonb, NULLIF(telegram_bot_token, '')
FROM send_settings ORDER BY org_id, id ON CONFLICT DO NOTHING;
INSERT INTO "message_channels" ("org_id", "channel", "enabled", "settings", "secret")
SELECT DISTINCT ON (org_id) org_id, 'whatsapp', waba_enabled, jsonb_strip_nulls(jsonb_build_object('phoneNumberId', waba_phone_number_id, 'sendMode', 'text')), NULLIF(waba_access_token, '')
FROM send_settings ORDER BY org_id, id ON CONFLICT DO NOTHING;
INSERT INTO "message_channels" ("org_id", "channel", "enabled", "settings", "secret")
SELECT DISTINCT ON (org_id) org_id, 'email', email_enabled, jsonb_strip_nulls(jsonb_build_object('provider', 'resend', 'fromName', email_from_name, 'fromEmail', email_from_email)), email_api_key
FROM send_settings WHERE email_api_key <> '' ORDER BY org_id, id ON CONFLICT DO NOTHING;
DO $$
DECLARE r record; v jsonb;
BEGIN
  FOR r IN SELECT org_id, value FROM app_settings WHERE key = 'email_pdf_settings' LOOP
    BEGIN
      v := r.value::jsonb;
      IF COALESCE(v ->> 'smtpHost', '') <> '' THEN
        INSERT INTO message_channels (org_id, channel, enabled, settings, secret)
        VALUES (r.org_id, 'email', false, jsonb_build_object('provider', 'smtp', 'host', v ->> 'smtpHost', 'port', COALESCE((v ->> 'smtpPort')::int, 587), 'user', COALESCE(v ->> 'smtpUser', ''),
          'fromName', COALESCE(v ->> 'fromName', ''), 'fromEmail', COALESCE(v ->> 'fromEmail', '')), NULLIF(v ->> 'smtpPass', ''))
        ON CONFLICT DO NOTHING;
      END IF;
    EXCEPTION WHEN others THEN NULL; -- unreadable settings were never used
    END;
  END LOOP;
END $$;
DELETE FROM app_settings WHERE key = 'email_pdf_settings';
UPDATE send_settings SET telegram_bot_token = NULL, waba_access_token = NULL, email_api_key = NULL;
