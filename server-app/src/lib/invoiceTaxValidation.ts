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

/** To the halala: amounts are kept to the riyal's two decimals from the line on, never saved with a fraction of one. */
export const halala = (value: number) => Math.round((value + Math.sign(value) * Number.EPSILON) * 100) / 100;
function money(value: number): string {
  return halala(value).toFixed(2);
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
    // Each figure to the halala as it is made (a tax of 3.6315 is 3.63), so the lines, the header and the entry agree.
    const base = halala(quantity * unitPrice);
    // A line's discount is one figure: its percent, or else the amount sent alone (10 off 100 is 10%), so its tax,
    // its total and its cost all read the same discount (an amount alone was left out of the total).
    const sentPercent = Number(item.discountPercent ?? 0) || 0;
    const sentAmount = Number(item.discountAmount ?? 0) || 0;
    const discountPercent = sentPercent > 0 ? sentPercent : sentAmount > 0 && base > 0 ? Math.min(100, (sentAmount / base) * 100) : 0;
    if (discountPercent < 0 || discountPercent > 100) throw new TRPCError({ code: 'BAD_REQUEST', message: `خصم الصنف "${item.productName}" يجب أن يكون بين صفر و100٪` });
    const afterDiscount = base - halala((base * discountPercent) / 100);
    const taxAmount = halala((afterDiscount * taxPercent) / 100);

    resolved.push({
      ...item,
      discountPercent: String(Number(discountPercent.toFixed(6))),
      discountAmount: halala((base * discountPercent) / 100).toFixed(2),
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
    const base = halala((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0));
    subtotal += base;
    discount += halala(base * (Number(item.discountPercent) || 0) / 100);
    tax += halala(Number(item.taxAmount) || 0);
    total += halala(Number(item.total) || 0);
  }
  return { subtotal: halala(subtotal).toFixed(2), discountAmount: halala(discount).toFixed(2), taxAmount: halala(tax).toFixed(2), total: halala(total).toFixed(2) };
}
/**
 * A document's own figures to the halala, as the screen sent them: its amounts, and the parts of its payment adding
 * up to its total (what rounding leaves on the largest part). Changes the object given; what it lacks stays lacking.
 */
export function headerToHalala(data: { subtotal?: string | null; discountAmount?: string | null; taxAmount?: string | null; total?: string | null; paidAmount?: string | null; remainingAmount?: string | null; paymentBreakdown?: Record<string, number> | null }) {
  for (const key of ['subtotal', 'discountAmount', 'taxAmount', 'total', 'paidAmount', 'remainingAmount'] as const) {
    const value = data[key];
    if (value != null && value !== '' && Number.isFinite(Number(value))) data[key] = halala(Number(value)).toFixed(2);
  }
  const parts = Object.entries(data.paymentBreakdown ?? {}).filter(([, value]) => Number(value) !== 0).map(([code, value]) => [code, halala(Number(value))] as [string, number]);
  if (!parts.length || !data.paymentBreakdown) return data;
  const left = data.total == null || data.total === '' ? 0 : halala(Number(data.total) - parts.reduce((sum, [, value]) => sum + value, 0));
  if (left !== 0 && Math.abs(left) <= 0.05) { const at = parts.reduce((best, part, i) => (part[1] > parts[best][1] ? i : best), 0); parts[at] = [parts[at][0], halala(parts[at][1] + left)]; }
  data.paymentBreakdown = Object.fromEntries(parts);
  return data;
}

export function assertTotalMatchesLines(sent: { total?: string | null }, header: { total: string }) {
  if (sent.total == null || sent.total === '') return;
  if (Math.abs(Number(sent.total) - Number(header.total)) <= 0.05) return;
  throw new TRPCError({ code: 'BAD_REQUEST', message: `إجمالي المستند (${Number(sent.total).toFixed(2)}) لا يطابق مجموع سطوره (${Number(header.total).toFixed(2)})؛ أعد فتح المستند واحفظه` });
}
