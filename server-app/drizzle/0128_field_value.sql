-- What a field defined by the user prints: words, which may hold other fields' codes in braces.
ALTER TABLE "field_dictionary" ADD COLUMN IF NOT EXISTS "value" text NOT NULL DEFAULT '';
