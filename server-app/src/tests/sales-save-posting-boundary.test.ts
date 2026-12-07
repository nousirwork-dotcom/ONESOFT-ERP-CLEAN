import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('sales save/post boundary', () => {
  it('saves through the posting engine only and keeps the pending-effect path wired', () => {
    const sales = readFileSync(resolve(process.cwd(), 'src/routers/sales.ts'), 'utf8');
    const posting = readFileSync(resolve(process.cwd(), 'src/services/documentPosters.ts'), 'utf8');
    const salesPosting = posting.slice(0, posting.indexOf('function postPurchaseDocument'));

    // Posting after a save goes through the engine, outside the save transaction.
    expect(sales).toContain('postAfterSave(ctx.user');
    expect(sales).not.toContain('postSalesDocument');
    expect(sales).toContain('syncUnpostedSalesEffects');
    expect(sales).toContain('removeUnpostedSalesEffects');
    expect(salesPosting).toContain('postSalesStockMovement');
    expect(salesPosting).toContain('deleteSalesStockMovement');
    expect(salesPosting).toContain('unpostAudit');
    expect(salesPosting).not.toContain("status: 'cancelled'");
    expect(salesPosting).toContain('db.transaction(async (tx)');
  });
});