/** Fields of the product card that have no column of their own; the server keeps them beside the description. */
export const PRODUCT_EXTRAS = ["parentItem", "conversionFactor", "convFactor2", "convFactor3", "category1", "category2", "category3", "distinguishNo", "weight", "size", "colorCode", "codeType", "itemSize", "purchaseUnit", "saleUnit", "trackBatch", "trackSerial", "hasBOM", "extDesc1", "extVal1", "extDesc2", "extVal2", "extDesc3", "extVal3", "extDesc4", "extVal4", "extDesc5", "extVal5", "extDesc6", "extVal6", "minSalePrice", "priceIncludesTax", "price1Tax", "price2Tax", "price3Tax", "price4Tax", "price5Tax", "wholesaleTax", "pricingPlan", "stdCost", "defaultSupplier", "lastSupplier1", "lastSupplier2", "defaultOrderQty"] as const;
/** As the card shows them, to as the database counts stock by: a service has none, a kit («تجميع») is its components' when sold. */
export const stockTypeOf = (shown: string | null | undefined) => (shown === undefined || shown === null || shown === "" ? undefined : /خدم|service/i.test(shown) ? "service" : /تجميع|kit/i.test(shown) ? "kit" : "stock");

/**
 * The server keeps the fields that have no column of their own as JSON in
 * `notes`, below the description and a "---" line, and every save rewrites all
 * of it, so the form has to load it back first.
 */
export function readProductNotes(notes: unknown): Record<string, unknown> {
  const text = typeof notes === "string" ? notes : "";
  const divider = "\n---\n";
  const mark = text.lastIndexOf(divider);
  try {
    const extra = JSON.parse(mark >= 0 ? text.slice(mark + divider.length) : text);
    if (extra && typeof extra === "object" && !Array.isArray(extra)) {
      return { ...extra, description: mark >= 0 ? text.slice(0, mark) : "" };
    }
  } catch { /* plain text */ }
  return { description: text };
}

/** A barcode of the product's other units, and how many of its base unit one scan of it is. */
export type ExtraBarcode = { barcode: string; per: number };
/**
 * The product's other barcodes, from its units table (or its unit 2 and 3 when it has none): scanning one puts
 * that many of the base unit on the document, at the base unit's price, so stock and price stay right.
 */
export function extraBarcodes(notes: unknown): ExtraBarcode[] {
  const extra = readProductNotes(notes); const out: ExtraBarcode[] = [];
  const push = (barcode: unknown, conv: unknown) => { const code = String(barcode ?? "").trim(); const per = Number(conv) > 0 ? Number(conv) : 1; if (code && !out.some(b => b.barcode === code)) out.push({ barcode: code, per }); };
  let rows: Array<{ barcode?: unknown; conv?: unknown }> | null = null;
  try { const parsed = JSON.parse(String(extra.unitsJson ?? "")); if (Array.isArray(parsed)) rows = parsed; } catch { /* none */ }
  if (rows) rows.slice(1).forEach(r => push(r?.barcode, r?.conv));
  else { push(extra.barcode2, extra.convFactor2); push(extra.barcode3, extra.convFactor3); }
  return out;
}

/** A product of the list by its code, barcode or id, or by one of its other barcodes (with how many base units it is). */
export function findByCode<P extends { code?: string | null; barcode?: string | null; id: number; notes?: unknown }>(list: readonly P[], text: string): { p: P; per: number } | undefined {
  const code = text.trim(); if (!code) return undefined;
  const own = list.find(p => p.code === code || (!!p.barcode && p.barcode === code) || String(p.id) === code);
  if (own) return { p: own, per: 1 };
  for (const p of list) { const more = extraBarcodes(p.notes).find(b => b.barcode === code); if (more) return { p, per: more.per }; }
  return undefined;
}
