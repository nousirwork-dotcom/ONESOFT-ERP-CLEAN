-- «تصنيف الدفتر»: the categories the user keeps for each type of book, by type
-- ({"stock_issue_items": ["صرف عام", "توالف"]}). posting_settings is master data
-- every database shares, so the list goes with it.
ALTER TABLE "posting_settings" ADD COLUMN IF NOT EXISTS "book_categories" jsonb NOT NULL DEFAULT '{}'::jsonb;
