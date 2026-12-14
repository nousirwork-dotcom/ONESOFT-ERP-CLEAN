-- «توقيف الاستخدام»: a product kept in the books and the stock, but not taken on
-- new sales and purchases. NULL: in use. (is_active = false is a deleted one.)

ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "stopped_at" timestamptz;
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "stop_reason" varchar(300);
