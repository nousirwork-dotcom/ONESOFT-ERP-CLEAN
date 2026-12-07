import { z } from 'zod';
import { TRPCError } from '@trpc/server';
import { router, protectedProcedure, adminProcedure } from '../trpc.js';
import { db } from '../db.js';
import { currencies, documentJournals, organizations, warehouses } from '../schema.js';
import { eq, and, inArray, sql } from 'drizzle-orm';
import { assertCanUpdate, assertCanDelete } from '../lib/foundation-framework.js';
import type { DbClient } from '../services/PostingEngine.js';
import { baseCurrencyCode } from '../services/baseCurrency.js';
import { COUNTRIES, findCountry } from '../lib/countries.js';

const rate = z.string().refine((value) => Number.isFinite(Number(value)) && Number(value) >= 0.000001, 'سعر الصرف يجب أن يكون أكبر من صفر');

const currencyInput = z.object({
  code:          z.string().trim().min(1).max(10).toUpperCase(),
  nameAr:        z.string().min(1).max(100),
  nameEn:        z.string().min(1).max(100),
  symbol:        z.string().min(1).max(10),
  symbolIntl:    z.string().max(10).nullable().optional(),
  exchangeRate:  rate.optional(),
  decimalPlaces: z.number().int().min(0).max(8).optional(),
  isBase:        z.boolean().optional(),
  mainUnitAr:    z.string().max(50).nullable().optional(),
  subUnitAr:     z.string().max(50).nullable().optional(),
  mainUnitEn:    z.string().max(50).nullable().optional(),
  subUnitEn:     z.string().max(50).nullable().optional(),
  isActive:      z.boolean().optional(),
});

const refuse = (message: string) => new TRPCError({ code: 'BAD_REQUEST', message });

/** Amounts already recorded are in the base currency, so it cannot change under them. */
async function hasRecordedAmounts(client: DbClient, orgId: number): Promise<boolean> {
  const result = await client.execute(sql`
    SELECT EXISTS (SELECT 1 FROM sales_invoices WHERE org_id = ${orgId})
        OR EXISTS (SELECT 1 FROM purchase_invoices WHERE org_id = ${orgId})
        OR EXISTS (SELECT 1 FROM journal_entries WHERE org_id = ${orgId})
        OR EXISTS (SELECT 1 FROM receipt_vouchers WHERE org_id = ${orgId})
        OR EXISTS (SELECT 1 FROM payment_vouchers WHERE org_id = ${orgId})
        OR EXISTS (SELECT 1 FROM stock_vouchers WHERE org_id = ${orgId}) AS used
  `);
  return result.rows[0].used === true;
}

async function isUsed(client: DbClient, orgId: number, code: string): Promise<boolean> {
  const result = await client.execute(sql`
    SELECT EXISTS (SELECT 1 FROM sales_invoices WHERE org_id = ${orgId} AND currency = ${code})
        OR EXISTS (SELECT 1 FROM purchase_invoices WHERE org_id = ${orgId} AND currency = ${code})
        OR EXISTS (SELECT 1 FROM receipt_vouchers WHERE org_id = ${orgId} AND currency = ${code})
        OR EXISTS (SELECT 1 FROM payment_vouchers WHERE org_id = ${orgId} AND currency = ${code})
        OR EXISTS (SELECT 1 FROM document_journals WHERE org_id = ${orgId} AND default_currency = ${code}) AS used
  `);
  return result.rows[0].used === true;
}

/** Makes one currency the base: its rate becomes 1 and the others follow it. */
async function makeBase(tx: DbClient, orgId: number, next: typeof currencies.$inferSelect) {
  const rows = await tx.query.currencies.findMany({ where: eq(currencies.orgId, orgId) });
  const previous = rows.find((row) => row.isBase && row.id !== next.id);
  if (previous && await hasRecordedAmounts(tx, orgId)) {
    throw refuse(`لا يمكن تغيير العملة الأساسية: توجد مستندات مسجلة بعملة «${previous.nameAr}»`);
  }
  for (const row of rows) {
    const isNext = row.id === next.id;
    await tx.update(currencies).set({
      isBase: isNext,
      exchangeRate: isNext ? '1' : Math.max(0.000001, Number(row.exchangeRate) / Number(next.exchangeRate)).toFixed(6),
      ...(isNext ? { isActive: true } : {}),
      updatedAt: new Date(),
    }).where(eq(currencies.id, row.id));
  }
  if (previous) {
    await tx.update(documentJournals).set({ defaultCurrency: next.code })
      .where(and(eq(documentJournals.orgId, orgId), eq(documentJournals.defaultCurrency, previous.code)));
  }
  // A branch that used this currency now simply uses the base.
  await tx.update(warehouses).set({ currency: null }).where(and(eq(warehouses.orgId, orgId), eq(warehouses.currency, next.code)));
  await tx.update(organizations).set({ currency: next.code }).where(eq(organizations.id, orgId));
}

const find = (client: DbClient, orgId: number, id: number) =>
  client.query.currencies.findFirst({ where: and(eq(currencies.id, id), eq(currencies.orgId, orgId)) });

async function load(client: DbClient, orgId: number, id: number) {
  const row = await find(client, orgId, id);
  if (!row) throw new TRPCError({ code: 'NOT_FOUND', message: 'العملة غير موجودة' });
  return row;
}

async function assertNoBranch(client: DbClient, orgId: number, currency: typeof currencies.$inferSelect) {
  const branch = await client.query.warehouses.findFirst({ where: and(eq(warehouses.orgId, orgId), eq(warehouses.currency, currency.code)) });
  if (branch) throw refuse(`«${currency.nameAr}» هي عملة «${branch.name}»؛ غيّر عملة الفرع أولًا`);
}

async function assertCodeFree(client: DbClient, orgId: number, code: string) {
  const taken = await client.query.currencies.findFirst({ where: and(eq(currencies.orgId, orgId), eq(currencies.code, code)) });
  if (taken) throw refuse(`كود العملة "${code}" موجود مسبقاً`);
}

async function seedCurrencies(client: DbClient, orgId: number): Promise<boolean> {
  const existing = await client.select({ id: currencies.id }).from(currencies)
    .where(eq(currencies.orgId, orgId)).limit(1);
  if (existing.length) return false;

  const defaults = [
    { code: 'SAR', nameAr: 'ريال سعودي',   nameEn: 'Saudi Riyal',    symbol: 'ر.س', symbolIntl: 'SAR', exchangeRate: '1',    decimalPlaces: 2, isBase: true,  mainUnitAr: 'ريال',  subUnitAr: 'هللة',   mainUnitEn: 'Riyal',  subUnitEn: 'Halala',  isActive: true },
    { code: 'USD', nameAr: 'دولار أمريكي', nameEn: 'US Dollar',       symbol: '$',   symbolIntl: 'USD', exchangeRate: '3.75', decimalPlaces: 2, isBase: false, mainUnitAr: 'دولار', subUnitAr: 'سنت',    mainUnitEn: 'Dollar', subUnitEn: 'Cent',    isActive: true },
    { code: 'EUR', nameAr: 'يورو',          nameEn: 'Euro',            symbol: '€',   symbolIntl: 'EUR', exchangeRate: '4.10', decimalPlaces: 2, isBase: false, mainUnitAr: 'يورو',  subUnitAr: 'سنت',    mainUnitEn: 'Euro',   subUnitEn: 'Cent',    isActive: true },
    { code: 'AED', nameAr: 'درهم إماراتي', nameEn: 'UAE Dirham',      symbol: 'د.إ', symbolIntl: 'AED', exchangeRate: '1.02', decimalPlaces: 2, isBase: false, mainUnitAr: 'درهم',  subUnitAr: 'فلس',    mainUnitEn: 'Dirham', subUnitEn: 'Fils',    isActive: true },
    { code: 'GBP', nameAr: 'جنيه إسترليني',nameEn: 'British Pound',   symbol: '£',   symbolIntl: 'GBP', exchangeRate: '4.75', decimalPlaces: 2, isBase: false, mainUnitAr: 'جنيه',  subUnitAr: 'بنس',    mainUnitEn: 'Pound',  subUnitEn: 'Penny',   isActive: true },
  ];
  await client.insert(currencies).values(defaults.map(d => ({ orgId, ...d })));
  return true;
}

/**
 * Makes the currency of the organization's country its base currency. Once
 * amounts are recorded the base stays, and the result says so.
 */
export async function applyCountryCurrency(tx: DbClient, orgId: number, value: string) {
  const country = findCountry(value);
  if (!country || country.currency.code === await baseCurrencyCode(tx, orgId)) return null;
  if (await hasRecordedAmounts(tx, orgId)) return { changed: false, currency: country.currency.nameAr };
  await seedCurrencies(tx, orgId);
  const rows = await tx.query.currencies.findMany({ where: eq(currencies.orgId, orgId) });
  const riyal = Number(rows.find((row) => row.code === 'SAR')?.exchangeRate ?? 1);
  const exchangeRate = (country.rate * riyal).toFixed(6);
  let next = rows.find((row) => row.code === country.currency.code);
  if (!next) {
    [next] = await tx.insert(currencies).values({ orgId, ...country.currency, symbolIntl: country.currency.code, exchangeRate }).returning();
  } else if (country.pegged) {
    next = { ...next, exchangeRate };
  }
  await makeBase(tx, orgId, next);
  return { changed: true, currency: next.nameAr };
}

/** One change of an organization's currencies at a time. */
const change = <T>(orgId: number, work: (tx: DbClient) => Promise<T>) => db.transaction(async (tx) => {
  await tx.execute(sql`SELECT 1 FROM organizations WHERE id = ${orgId} FOR UPDATE`);
  return work(tx);
});

export const currenciesRouter = router({

  list: protectedProcedure.query(async ({ ctx }) => {
    return db.select().from(currencies)
      .where(eq(currencies.orgId, ctx.user.orgId))
      .orderBy(currencies.code);
  }),

  create: adminProcedure
    .input(currencyInput)
    .mutation(({ input: { isBase, ...input }, ctx }) => change(ctx.user.orgId, async (tx) => {
      const orgId = ctx.user.orgId;
      await assertCodeFree(tx, orgId, input.code);
      const [row] = await tx.insert(currencies).values({ orgId, ...input }).returning();
      if (isBase) await makeBase(tx, orgId, row);
      return load(tx, orgId, row.id);
    })),

  update: adminProcedure
    .input(z.object({ id: z.number() }).merge(currencyInput.partial()))
    .mutation(({ input: { id, isBase, ...input }, ctx }) => change(ctx.user.orgId, async (tx) => {
      const orgId = ctx.user.orgId;
      const current = await load(tx, orgId, id);
      assertCanUpdate(current.recordPolicy, current.nameAr, ctx.user.role === 'superadmin');
      if (current.isBase && isBase === false) throw refuse('لازم تكون فيه عملة أساسية؛ لتغييرها اجعل عملة أخرى هي الأساسية');
      if (current.isBase && input.isActive === false) throw refuse('لا يمكن إيقاف العملة الأساسية');
      if (input.isActive === false) await assertNoBranch(tx, orgId, current);
      if (current.isBase && input.exchangeRate !== undefined && Number(input.exchangeRate) !== 1) throw refuse('سعر صرف العملة الأساسية هو 1 دائمًا');
      if (input.code && input.code !== current.code) {
        if (await isUsed(tx, orgId, current.code)) throw refuse(`لا يمكن تغيير كود «${current.nameAr}» لأنها مستخدمة`);
        await assertCodeFree(tx, orgId, input.code);
      }
      const [row] = await tx.update(currencies)
        .set({ ...input, updatedAt: new Date() })
        .where(and(eq(currencies.id, id), eq(currencies.orgId, orgId)))
        .returning();
      if (isBase && !current.isBase) await makeBase(tx, orgId, row);
      return load(tx, orgId, id);
    })),

  /** Stops or restarts a currency: a stopped one is not offered on new documents. */
  setActive: adminProcedure
    .input(z.object({ id: z.number(), isActive: z.boolean() }))
    .mutation(({ input, ctx }) => change(ctx.user.orgId, async (tx) => {
      const current = await load(tx, ctx.user.orgId, input.id);
      if (current.isBase && !input.isActive) throw refuse('لا يمكن إيقاف العملة الأساسية');
      if (!input.isActive) await assertNoBranch(tx, ctx.user.orgId, current);
      assertCanUpdate(current.recordPolicy, current.nameAr, ctx.user.role === 'superadmin');
      await tx.update(currencies).set({ isActive: input.isActive, updatedAt: new Date() }).where(eq(currencies.id, input.id));
      return { success: true };
    })),

  /**
   * Chooses the branches that work in this currency; their books follow. A
   * branch taken off it goes back to the base currency.
   */
  setBranches: adminProcedure
    .input(z.object({ id: z.number(), warehouseIds: z.array(z.number().int().positive()).max(500) }))
    .mutation(({ input, ctx }) => change(ctx.user.orgId, async (tx) => {
      const orgId = ctx.user.orgId;
      const current = await load(tx, orgId, input.id);
      if (!current.isActive) throw refuse('العملة موقوفة؛ شغّلها أولًا');
      const base = await baseCurrencyCode(tx, orgId);
      const all = await tx.query.warehouses.findMany({ where: eq(warehouses.orgId, orgId), columns: { id: true, currency: true } });
      const assign = async (ids: number[], code: string) => {
        if (!ids.length) return;
        await tx.update(warehouses).set({ currency: code === base ? null : code }).where(inArray(warehouses.id, ids));
        await tx.update(documentJournals).set({ defaultCurrency: code, updatedAt: new Date() })
          .where(and(eq(documentJournals.orgId, orgId), inArray(documentJournals.warehouseId, ids)));
      };
      const chosen = new Set(input.warehouseIds);
      await assign(all.filter((row) => chosen.has(row.id)).map((row) => row.id), current.code);
      if (current.code !== base) await assign(all.filter((row) => !chosen.has(row.id) && row.currency === current.code).map((row) => row.id), base);
      return { success: true };
    })),

  delete: adminProcedure
    .input(z.object({ id: z.number() }))
    .mutation(({ input, ctx }) => change(ctx.user.orgId, async (tx) => {
      const orgId = ctx.user.orgId;
      const current = await load(tx, orgId, input.id);
      if (current.isBase) throw refuse('لا يمكن حذف العملة الأساسية');
      assertCanDelete(current.recordPolicy, current.nameAr, ctx.user.role === 'superadmin');
      if (await isUsed(tx, orgId, current.code)) throw refuse(`«${current.nameAr}» مستخدمة في مستندات أو دفاتر، ولا يمكن حذفها؛ أوقفها بدلًا من ذلك`);
      await tx.delete(currencies).where(and(eq(currencies.id, input.id), eq(currencies.orgId, orgId)));
      return { success: true };
    })),

  /** The countries to choose from, and whether the base currency can still follow one. */
  countries: protectedProcedure.query(async ({ ctx }) => ({
    list: COUNTRIES.map(({ code, nameAr, currency }) => ({ code, nameAr, currencyCode: currency.code, currencyName: currency.nameAr })),
    base: await baseCurrencyCode(db, ctx.user.orgId),
    locked: await hasRecordedAmounts(db, ctx.user.orgId),
  })),

  seedDefaults: protectedProcedure.mutation(async ({ ctx }) => ({ seeded: await seedCurrencies(db, ctx.user.orgId) })),

  getBase: protectedProcedure.query(async ({ ctx }) => {
    const rows = await db.select().from(currencies)
      .where(and(eq(currencies.orgId, ctx.user.orgId), eq(currencies.isBase, true)))
      .limit(1);
    return rows[0] ?? null;
  }),
});
