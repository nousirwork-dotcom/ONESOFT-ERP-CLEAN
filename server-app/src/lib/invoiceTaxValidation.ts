import { TRPCError } from '@trpc/server';
import { and, eq } from 'drizzle-orm';
import { db } from '../db.js';
import { products, taxDefinitions } from '../schema.js';

type TaxClient = typeof db | any;

type InvoiceTaxItem = {
  productId?: number;
  taxId?: number;
  productName: string;
  quantity: string;
  unitPrice: string;
  discountPercent?: string;
  discountAmount?: string;
  taxPercent?: string;
  taxAmount?: string;
  total: string;
  [key: string]: unknown;
};

function money(value: number): string {
  return value.toFixed(3);
}

/**
 * Resolve the tax definition for a new invoice line.
 *
 * taxId is the source of truth. The legacy products.taxRate is deliberately
 * never used to calculate a new document. Invoice lines receive a snapshot
 * taxPercent so later edits to the definition cannot rewrite history.
 */
export async function resolveInvoiceTaxItems<T extends InvoiceTaxItem>(
  items: T[],
  orgId: number,
  client: TaxClient = db,
): Promise<T[]> {
  const resolved: T[] = [];

  for (const item of items) {
    let productTaxId = item.taxId ?? null;
    if (productTaxId == null && item.productId) {
      const product = await client.query.products.findFirst({
        where: and(eq(products.id, item.productId), eq(products.orgId, orgId)),
        columns: { taxId: true },
      });
      productTaxId = product?.taxId ?? null;
    }

    let taxPercent = 0;
    if (productTaxId != null) {
      const definition = await client.query.taxDefinitions.findFirst({
        where: and(
          eq(taxDefinitions.id, productTaxId),
          eq(taxDefinitions.orgId, orgId),
        ),
      });
      if (!definition) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: `تعريف الضريبة المرتبط بالصنف "${item.productName}" غير موجود`,
        });
      }
      if (!definition.isActive) {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: `الضريبة "${definition.name}" المرتبطة بالصنف "${item.productName}" موقوفة؛ اختر ضريبة فعّالة أو "بدون ضريبة" قبل إنشاء الفاتورة`,
        });
      }
      if (definition.valueType !== 'percentage') {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: `القيمة الثابتة للضريبة "${definition.name}" غير مدعومة في حساب الفواتير حاليًا`,
        });
      }
      if (definition.category !== 'tax' || definition.applicationScope !== 'products_sales') {
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: `الضريبة "${definition.name}" غير مخصصة تلقائيًا للأصناف والمبيعات؛ حدّث كارت الصنف واختر ضريبة فعّالة مخصصة للأصناف والمبيعات`,
        });
      }
      taxPercent = Number(definition.value);
    }

    const quantity = Number(item.quantity) || 0;
    const unitPrice = Number(item.unitPrice) || 0;
    const discountPercent = Number(item.discountPercent ?? 0) || 0;
    const base = quantity * unitPrice;
    const afterDiscount = base - (base * discountPercent) / 100;
    const taxAmount = (afterDiscount * taxPercent) / 100;

    resolved.push({
      ...item,
      taxId: productTaxId ?? undefined,
      taxPercent: String(taxPercent),
      taxAmount: money(taxAmount),
      total: money(afterDiscount + taxAmount),
    });
  }

  return resolved;
}
/**
 * A line's tax comes from its item's tax definition, whatever the screen sent; an invoice whose tax
 * figure disagrees with its lines' would be saved with a total its lines do not add up to
 * (P02.000005: lines 5,750, invoice 5,000). It is refused, naming the line that differs.
 */
export function assertTaxMatchesLines(
  sent: { taxAmount?: string | null },
  rawItems: Array<{ productName?: string | null; taxPercent?: string | null }>,
  items: Array<{ taxAmount?: string | null; taxPercent?: string | null }>,
) {
  if (sent.taxAmount == null) return;
  const linesTax = items.reduce((s, i) => s + (Number(i.taxAmount) || 0), 0);
  if (Math.abs(linesTax - (Number(sent.taxAmount) || 0)) <= 0.05) return;
  const at = rawItems.findIndex((r, i) => Number(r.taxPercent ?? 0) !== Number(items[i]?.taxPercent ?? 0));
  throw new TRPCError({
    code: 'BAD_REQUEST',
    message: at >= 0
      ? `ضريبة الصنف "${rawItems[at].productName ?? ''}" تؤخذ من تعريف ضريبته (${Number(items[at].taxPercent)}%)، ولا تُعدَّل في الفاتورة`
      : 'إجمالي الضريبة في المستند لا يطابق ضريبة السطور؛ أعد فتح المستند واحفظه مرة أخرى',
  });
}

/**
 * An invoice's header as its lines make it, on the server: the screen's figures are checked against it and then
 * replaced by it, so a saved invoice always adds up and its entry is made from figures its lines support.
 * Its discount and tax are the lines' (the purchase invoice has no discount of its own).
 */
export function headerFromLines(items: Array<{ quantity?: string | null; unitPrice?: string | null; discountPercent?: string | null; taxAmount?: string | null; total?: string | null }>) {
  let subtotal = 0, discount = 0, tax = 0, total = 0;
  for (const item of items) {
    const base = (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0);
    subtotal += base;
    discount += base * (Number(item.discountPercent) || 0) / 100;
    tax += Number(item.taxAmount) || 0;
    total += Number(item.total) || 0;
  }
  return { subtotal: subtotal.toFixed(4), discountAmount: discount.toFixed(4), taxAmount: tax.toFixed(4), total: total.toFixed(4) };
}
export function assertTotalMatchesLines(sent: { total?: string | null }, header: { total: string }) {
  if (sent.total == null || sent.total === '') return;
  if (Math.abs(Number(sent.total) - Number(header.total)) <= 0.05) return;
  throw new TRPCError({ code: 'BAD_REQUEST', message: `إجمالي المستند (${Number(sent.total).toFixed(2)}) لا يطابق مجموع سطوره (${Number(header.total).toFixed(2)})؛ أعد فتح المستند واحفظه` });
}
