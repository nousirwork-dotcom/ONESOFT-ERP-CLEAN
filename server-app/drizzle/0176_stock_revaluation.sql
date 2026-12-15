-- «سند تقييم المخزون»: a stock voucher that sets the warehouse average of its
-- items to a new cost, the difference on the posted quantity going to the
-- entry. Its books are of type inventory_revaluation.
ALTER TYPE "stock_voucher_type" ADD VALUE IF NOT EXISTS 'revaluation';
