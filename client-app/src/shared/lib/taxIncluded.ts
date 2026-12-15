/**
 * A product whose sale price holds its tax ("includes tax" on its card) goes on a document at the price before tax,
 * since a document adds the tax on top: 40 with 15% goes on as 34.7826 and comes back to 40.
 */
export const untaxedPrice = (product: { priceTaxIncluded?: boolean | null }, price: string, taxPct: string) => {
  const rate = Number(taxPct) || 0;
  return product.priceTaxIncluded && rate > 0 ? String(Math.round((Number(price) / (1 + rate / 100)) * 10000) / 10000) : price;
};
