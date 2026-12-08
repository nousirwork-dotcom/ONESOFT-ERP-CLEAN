-- The help-services and AI switches of the user form move to the permissions
-- screen: each user's switches become personal rights there. The old column is
-- left as it was and is no longer read.

INSERT INTO "permission_sets" ("org_id", "user_id", "rights")
SELECT u."org_id", u."id", jsonb_build_object(
  'screens', jsonb_object_agg(CASE p.key WHEN 'manage_branding' THEN 'branding' ELSE p.key END,
    CASE WHEN p.key = 'hs_gov_links' THEN '["view"]'::jsonb
      || CASE WHEN u."extra_permissions" ->> 'hs_links_add' = 'true' THEN '["add"]'::jsonb ELSE '[]'::jsonb END
      || CASE WHEN u."extra_permissions" ->> 'hs_links_edit' = 'true' OR u."extra_permissions" ->> 'hs_links_manage_sections' = 'true' THEN '["edit"]'::jsonb ELSE '[]'::jsonb END
      || CASE WHEN u."extra_permissions" ->> 'hs_links_delete' = 'true' THEN '["delete"]'::jsonb ELSE '[]'::jsonb END
    ELSE '["view"]'::jsonb END),
  'actions', '[]'::jsonb, 'approval', '[]'::jsonb, 'maxLineDiscount', 0, 'maxDocDiscount', 0,
  'tiers', '[]'::jsonb, 'branches', '[]'::jsonb, 'books', '[]'::jsonb, 'hidden', '[]'::jsonb, 'off', '[]'::jsonb)
FROM "users" u CROSS JOIN LATERAL jsonb_each_text(u."extra_permissions") p
WHERE jsonb_typeof(u."extra_permissions") = 'object' AND u."role" NOT IN ('admin', 'superadmin') AND p.value = 'true'
  AND (p.key = 'manage_branding'
    OR (u."extra_permissions" ->> 'help_services' = 'true' AND p.key IN ('hs_rentals', 'hs_custody', 'hs_customers', 'hs_tasks', 'hs_gov_links', 'hs_notes',
      'hs_internal_comm', 'hs_support', 'hs_real_estate', 'hs_re_purchases', 'hs_re_documents', 'hs_re_trial_balance'))
    OR (u."extra_permissions" ->> 'ai_use' = 'true' AND p.key IN ('ai_use', 'ai_ask_customers', 'ai_ask_rentals', 'ai_ask_custody', 'ai_ask_projects', 'ai_ask_tasks',
      'ai_draft_messages', 'ai_propose_tasks', 'ai_confirm_tasks', 'ai_view_history', 'ai_delete_conversations', 'ai_manage_settings')))
GROUP BY u."org_id", u."id"
ON CONFLICT ("user_id") DO UPDATE
  SET "rights" = jsonb_set("permission_sets"."rights", '{screens}', (EXCLUDED."rights" -> 'screens') || COALESCE("permission_sets"."rights" -> 'screens', '{}'::jsonb));
