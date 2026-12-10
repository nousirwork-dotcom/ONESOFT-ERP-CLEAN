/**
 * The tax of a journal line, as the server checks it (routers/journal.ts lineTax):
 * the amount before tax times the rate, to the cent.
 */
export function lineTax(net: number, ratePercent: number): number {
  return Math.round(net * ratePercent) / 100;
}

/**
 * An amount that has tax in it, split in two: the amount before tax and the tax.
 * They always add up to the amount typed, and the tax is the one lineTax gives on that net
 * (or a cent from it, when no net gives the amount exactly), so the tax is never charged on the tax again.
 */
export function splitGross(gross: number, ratePercent: number): { net: number; tax: number } {
  const cents = Math.round(gross * 100);
  const first = Math.round(cents / (1 + ratePercent / 100));
  // The net next to the plain division whose own tax brings it back to the amount typed, to the cent.
  for (const n of [first, first - 1, first + 1, first - 2, first + 2]) {
    const tax = lineTax(n / 100, ratePercent);
    if (n + Math.round(tax * 100) === cents) return { net: n / 100, tax };
  }
  // No net gives it to the cent: the tax takes the cent, still within a cent of the net's own tax.
  return { net: first / 100, tax: (cents - first) / 100 };
}
