-- A change to one of the program's own designs, kept under that design's name. Deleting it brings the original back.
ALTER TABLE "print_designs" ADD COLUMN IF NOT EXISTS "base" varchar(20) NOT NULL DEFAULT '';
CREATE UNIQUE INDEX IF NOT EXISTS "print_designs_base_uidx" ON "print_designs" ("org_id", "base") WHERE "base" <> '';
