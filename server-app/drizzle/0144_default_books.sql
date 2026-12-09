-- Everything numbered in the program is numbered by a book: each organization gets one for every
-- asset document and HR voucher it had none for, carrying on from the last number it used.
INSERT INTO "document_journals" ("org_id", "doc_type", "code", "name", "number_prefix", "first_number", "last_number", "num_digits", "include_year", "auto_serial", "current_seq")
SELECT o."id", 'asset_properties', 'FAP', 'مستند خصائص أصل ثابت', 'FAP-', 1, 999999, 5, false, true,
  COALESCE((SELECT max(substring(t."number" FROM '^FAP-([0-9]{1,9})$')::bigint) FROM "asset_documents" t WHERE t."org_id" = o."id" AND t.kind = 'properties'), 0)
FROM "organizations" o WHERE NOT EXISTS (SELECT 1 FROM "document_journals" j WHERE j."org_id" = o."id" AND j."doc_type" = 'asset_properties');
--> statement-breakpoint
INSERT INTO "document_journals" ("org_id", "doc_type", "code", "name", "number_prefix", "first_number", "last_number", "num_digits", "include_year", "auto_serial", "current_seq")
SELECT o."id", 'asset_depreciation', 'FAD', 'مستند إهلاك أصول ثابتة', 'FAD-', 1, 999999, 5, false, true,
  COALESCE((SELECT max(substring(t."number" FROM '^FAD-([0-9]{1,9})$')::bigint) FROM "asset_documents" t WHERE t."org_id" = o."id" AND t.kind = 'depreciation'), 0)
FROM "organizations" o WHERE NOT EXISTS (SELECT 1 FROM "document_journals" j WHERE j."org_id" = o."id" AND j."doc_type" = 'asset_depreciation');
--> statement-breakpoint
INSERT INTO "document_journals" ("org_id", "doc_type", "code", "name", "number_prefix", "first_number", "last_number", "num_digits", "include_year", "auto_serial", "current_seq")
SELECT o."id", 'asset_disposal', 'FAX', 'مستند تخلص من أصل ثابت', 'FAX-', 1, 999999, 5, false, true,
  COALESCE((SELECT max(substring(t."number" FROM '^FAX-([0-9]{1,9})$')::bigint) FROM "asset_documents" t WHERE t."org_id" = o."id" AND t.kind = 'disposal'), 0)
FROM "organizations" o WHERE NOT EXISTS (SELECT 1 FROM "document_journals" j WHERE j."org_id" = o."id" AND j."doc_type" = 'asset_disposal');
--> statement-breakpoint
INSERT INTO "document_journals" ("org_id", "doc_type", "code", "name", "number_prefix", "first_number", "last_number", "num_digits", "include_year", "auto_serial", "current_seq")
SELECT o."id", 'hr_advance_plan', 'HRS', 'سند خصائص سلفة', 'HRS-', 1, 999999, 5, false, true,
  COALESCE((SELECT max(substring(t."number" FROM '^HRS-([0-9]{1,9})$')::bigint) FROM "hr_documents" t WHERE t."org_id" = o."id" AND t.kind = 'plan'), 0)
FROM "organizations" o WHERE NOT EXISTS (SELECT 1 FROM "document_journals" j WHERE j."org_id" = o."id" AND j."doc_type" = 'hr_advance_plan');
--> statement-breakpoint
INSERT INTO "document_journals" ("org_id", "doc_type", "code", "name", "number_prefix", "first_number", "last_number", "num_digits", "include_year", "auto_serial", "current_seq")
SELECT o."id", 'hr_leave', 'HRL', 'سند إجازة', 'HRL-', 1, 999999, 5, false, true,
  COALESCE((SELECT max(substring(t."number" FROM '^HRL-([0-9]{1,9})$')::bigint) FROM "hr_documents" t WHERE t."org_id" = o."id" AND t.kind = 'leave'), 0)
FROM "organizations" o WHERE NOT EXISTS (SELECT 1 FROM "document_journals" j WHERE j."org_id" = o."id" AND j."doc_type" = 'hr_leave');
--> statement-breakpoint
INSERT INTO "document_journals" ("org_id", "doc_type", "code", "name", "number_prefix", "first_number", "last_number", "num_digits", "include_year", "auto_serial", "current_seq")
SELECT o."id", 'hr_reward', 'HRR', 'سند مكافأة', 'HRR-', 1, 999999, 5, false, true,
  COALESCE((SELECT max(substring(t."number" FROM '^HRR-([0-9]{1,9})$')::bigint) FROM "hr_documents" t WHERE t."org_id" = o."id" AND t.kind = 'reward'), 0)
FROM "organizations" o WHERE NOT EXISTS (SELECT 1 FROM "document_journals" j WHERE j."org_id" = o."id" AND j."doc_type" = 'hr_reward');
--> statement-breakpoint
INSERT INTO "document_journals" ("org_id", "doc_type", "code", "name", "number_prefix", "first_number", "last_number", "num_digits", "include_year", "auto_serial", "current_seq")
SELECT o."id", 'hr_penalty', 'HRP', 'سند جزاء', 'HRP-', 1, 999999, 5, false, true,
  COALESCE((SELECT max(substring(t."number" FROM '^HRP-([0-9]{1,9})$')::bigint) FROM "hr_documents" t WHERE t."org_id" = o."id" AND t.kind = 'penalty'), 0)
FROM "organizations" o WHERE NOT EXISTS (SELECT 1 FROM "document_journals" j WHERE j."org_id" = o."id" AND j."doc_type" = 'hr_penalty');
--> statement-breakpoint
INSERT INTO "document_journals" ("org_id", "doc_type", "code", "name", "number_prefix", "first_number", "last_number", "num_digits", "include_year", "auto_serial", "current_seq")
SELECT o."id", 'hr_termination', 'HRT', 'سند إنهاء خدمة', 'HRT-', 1, 999999, 5, false, true,
  COALESCE((SELECT max(substring(t."number" FROM '^HRT-([0-9]{1,9})$')::bigint) FROM "hr_documents" t WHERE t."org_id" = o."id" AND t.kind = 'termination'), 0)
FROM "organizations" o WHERE NOT EXISTS (SELECT 1 FROM "document_journals" j WHERE j."org_id" = o."id" AND j."doc_type" = 'hr_termination');
--> statement-breakpoint
INSERT INTO "document_journals" ("org_id", "doc_type", "code", "name", "number_prefix", "first_number", "last_number", "num_digits", "include_year", "auto_serial", "current_seq")
SELECT o."id", 'hr_payroll', 'PAY', 'سند راتب', 'PAY-', 1, 999999, 5, false, true,
  COALESCE((SELECT max(substring(t."number" FROM '^PAY-([0-9]{1,9})$')::bigint) FROM "hr_documents" t WHERE t."org_id" = o."id" AND t.kind = 'payroll'), 0)
FROM "organizations" o WHERE NOT EXISTS (SELECT 1 FROM "document_journals" j WHERE j."org_id" = o."id" AND j."doc_type" = 'hr_payroll');
