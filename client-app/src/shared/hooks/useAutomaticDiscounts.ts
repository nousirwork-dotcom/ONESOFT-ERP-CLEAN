import { useEffect, useMemo, useState } from "react";
import { trpc } from "@/shared/lib/trpc";

type Input = {
  enabled: boolean; date: string; warehouseId?: number | null; customerId?: number | null; coupon?: string; /** Base currency per unit of the document's. */ rate: number; invoiceId?: number | null;
  lines: Array<{ productId?: number | null; quantity: number; price: number }>;
};

/**
 * What the discount rules give each line, asked for a moment after the document
 * stops changing. `data` is only ever about the document as it is now; while
 * `pending`, saving would miss the discounts.
 */
export function useAutomaticDiscounts({ enabled, date, warehouseId, customerId, coupon, rate, invoiceId, lines }: Input) {
  const current = JSON.stringify({
    date, warehouseId: warehouseId ?? null, customerId: customerId ?? null, coupon: coupon?.trim() || null, rate: rate > 0 ? rate : 1, invoiceId: invoiceId ?? null,
    lines: lines.map(line => ({ productId: line.productId ?? null, quantity: line.quantity || 0, price: line.price || 0 })),
  });
  const [asked, setAsked] = useState(current);
  useEffect(() => { const timer = setTimeout(() => setAsked(current), 250); return () => clearTimeout(timer); }, [current]);
  const on = enabled && !!date && lines.some(line => line.productId);
  const input = useMemo(() => JSON.parse(asked), [asked]);
  const query = trpc.discounts.calculate.useQuery(input, { enabled: on, staleTime: 15_000, retry: false });
  const data = on && asked === current ? query.data : undefined;
  return { data, pending: on && !data && !query.isError };
}

export type DiscountedLine = {
  productId?: number; quantity: string; unitPrice: string; discountPct: string; discountAmt: string; taxPct: string; taxAmt: string; total: string;
  /** The discount was typed, or came with a saved document: the rules leave it alone. */
  ownDiscount?: boolean;
  discountNames?: string[];
};
type Found = NonNullable<ReturnType<typeof useAutomaticDiscounts>["data"]>;

/** The lines with their automatic discounts; the same array when nothing changes. */
export function withDiscounts<T extends DiscountedLine>(lines: T[], found: Found, lineTotal: (line: T) => string): T[] {
  let changed = false;
  const next = lines.map((line, i) => {
    const rule = found.lines[i];
    if (!rule || !line.productId || line.ownDiscount) return line;
    if (Math.abs((parseFloat(line.discountPct) || 0) - rule.percent) <= 1e-7 && (line.discountNames ?? []).join() === rule.names.join()) return line;
    changed = true;
    const gross = (parseFloat(line.quantity) || 0) * (parseFloat(line.unitPrice) || 0);
    const discount = gross * rule.percent / 100;
    const updated = { ...line, discountPct: String(rule.percent), discountNames: rule.names, discountAmt: discount.toFixed(3), taxAmt: ((gross - discount) * (parseFloat(line.taxPct) || 0) / 100).toFixed(3) };
    return { ...updated, total: lineTotal(updated) };
  });
  return changed ? next : lines;
}

/** A discount typed in a line, as a percentage or an amount; emptied, the line goes back to the automatic one. */
export function typedDiscount<T extends DiscountedLine>(line: T, field: PropertyKey, value: string): T {
  if (field !== "discountPct" && field !== "discountAmt") return line;
  const gross = (parseFloat(line.quantity) || 0) * (parseFloat(line.unitPrice) || 0);
  const discountPct = field === "discountPct" ? value : gross > 0 ? String(Number(Math.min(100, (parseFloat(value) || 0) / gross * 100).toFixed(6))) : "0";
  return { ...line, discountPct, ownDiscount: value.trim() !== "", discountNames: undefined };
}
