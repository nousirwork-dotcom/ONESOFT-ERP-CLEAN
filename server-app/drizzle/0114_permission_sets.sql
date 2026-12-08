-- What a user group, or one user, may do. The shape of "rights" is in
-- src/lib/permissions.ts. A user has the rights of their groups plus their own;
-- without any of these, the defaults of their role.

CREATE TABLE IF NOT EXISTS "permission_sets" (
  "id" serial PRIMARY KEY,
  "org_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "group_id" integer UNIQUE REFERENCES "user_groups"("id") ON DELETE CASCADE,
  "user_id" integer UNIQUE REFERENCES "users"("id") ON DELETE CASCADE,
  "rights" jsonb NOT NULL,
  "updated_by" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_at" timestamp NOT NULL DEFAULT now(),
  CHECK (("group_id" IS NULL) <> ("user_id" IS NULL))
);
