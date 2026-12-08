import { useEffect, useMemo, useState } from "react";
import { trpc } from "@/shared/lib/trpc";

type Input = {
  enabled: boolean; date: string; warehouseId?: number | null; customerId?: number | null; coupon?: string; /** Loyalty points to spend. */ points?: number;
  /** Base currency per unit of the document's. */ rate: number; invoiceId?: number | null;
  lines: Array<{ productId?: number | null; quantity: number; price: number }>;
};

/**
 * What the discount rules give each line, and the goods offers give free, asked
 * for a moment after the document stops changing. `data` is only ever about the
 * document as it is now; while `pending`, saving would miss the discounts.
 */
export function useAutomaticDiscounts({ enabled, date, warehouseId, customerId, coupon, points, rate, invoiceId, lines }: Input) {
  const current = JSON.stringify({
    date, warehouseId: warehouseId ?? null, customerId: customerId ?? null, coupon: coupon?.trim() || null, points: points || 0, rate: rate > 0 ? rate : 1, invoiceId: invoiceId ?? null,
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
  id: string; productId?: number; productName: string; quantity: string; unitPrice: string; discountPct: string; discountAmt: string; taxPct: string; taxAmt: string; total: string;
  /** The discount was typed, or came with a saved document: the rules leave it alone. */
  ownDiscount?: boolean;
  discountNames?: string[];
  /** Given by an offer: no price, and not edited by hand. */
  isFree?: boolean;
};
type Found = NonNullable<ReturnType<typeof useAutomaticDiscounts>["data"]>;

/** The free goods under what brought them; the same array when they are already right. */
function withFreeLines<T extends DiscountedLine>(lines: T[], free: Found["free"]): T[] {
  const paid = lines.filter(line => !line.isFree);
  const next = paid.flatMap((line, i) => {
    const offer = free.find(item => item.productId === line.productId);
    if (!offer || paid.slice(i + 1).some(other => other.productId === line.productId)) return [line];
    const there = lines.find(other => other.isFree && other.productId === line.productId && Number(other.quantity) === offer.quantity);
    return [line, there ?? {
      ...line, id: crypto.randomUUID(), productName: `${line.productName} (مجاني)`, quantity: String(offer.quantity), unitPrice: "0", discountPct: "0", discountAmt: "0", taxAmt: "0", total: "0.000",
      isFree: true, ownDiscount: true, discountNames: [offer.name],
    }];
  });
  return next.length === lines.length && next.every((line, i) => line === lines[i]) ? lines : next;
}

/** The lines with their automatic discounts and free goods; the same array when nothing changes. */
export function withDiscounts<T extends DiscountedLine>(lines: T[], found: Found, lineTotal: (line: T) => string): T[] {
  // Asked about other lines: its answer is on the way.
  if (found.lines.length !== lines.length) return lines;
  let changed = false;
  const next = lines.map((line, i) => {
    const rule = found.lines[i];
    if (!line.productId || line.ownDiscount) return line;
    if (Math.abs((parseFloat(line.discountPct) || 0) - rule.percent) <= 1e-7 && (line.discountNames ?? []).join() === rule.names.join()) return line;
    changed = true;
    const gross = (parseFloat(line.quantity) || 0) * (parseFloat(line.unitPrice) || 0);
    const discount = gross * rule.percent / 100;
    const updated = { ...line, discountPct: String(rule.percent), discountNames: rule.names, discountAmt: discount.toFixed(3), taxAmt: ((gross - discount) * (parseFloat(line.taxPct) || 0) / 100).toFixed(3) };
    return { ...updated, total: lineTotal(updated) };
  });
  return withFreeLines(changed ? next : lines, found.free);
}

/** A discount typed in a line, as a percentage or an amount; emptied, the line goes back to the automatic one. */
export function typedDiscount<T extends DiscountedLine>(line: T, field: PropertyKey, value: string): T {
  if (field !== "discountPct" && field !== "discountAmt") return line;
  const gross = (parseFloat(line.quantity) || 0) * (parseFloat(line.unitPrice) || 0);
  const discountPct = field === "discountPct" ? value : gross > 0 ? String(Number(Math.min(100, (parseFloat(value) || 0) / gross * 100).toFixed(6))) : "0";
  return { ...line, discountPct, ownDiscount: value.trim() !== "", discountNames: undefined };
}
