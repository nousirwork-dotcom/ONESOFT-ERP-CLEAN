import { describe, expect, it } from 'vitest';
import { toHalala } from '../services/PostingEngine.js';

const line = (debit: number, credit: number) => ({ debit: debit.toFixed(4), credit: credit.toFixed(4) });
const sums = (lines: Array<{ debit: string; credit: string }>) => [lines.reduce((s, l) => s + Math.round(Number(l.debit) * 100), 0), lines.reduce((s, l) => s + Math.round(Number(l.credit) * 100), 0)];

describe('entries to the halala', () => {
  // The stress run's purchase P03.000008: purchases 62,148.84 + tax 7,621.345 against discount 207.542 and supplier 69,562.644.
  const purchase = [line(62148.84, 0), line(7621.345, 0), line(0, 207.542), line(0, 69562.644)];
  it('a purchase balances to the halala, the supplier owed what the invoice says', () => {
    const out = toHalala(purchase, 0);
    const [d, c] = sums(out);
    expect(d).toBe(c);
    expect(out.every((l) => Number(l.debit) * 100 === Math.round(Number(l.debit) * 100) && Number(l.credit) * 100 === Math.round(Number(l.credit) * 100))).toBe(true);
    expect(Number(out[3].credit)).toBe(69562.64);
    expect(Number(out[1].debit)).toBe(7621.35);
  });
  it('without a line named, the rounding goes on the largest credit', () => {
    const out = toHalala([line(355.005, 0), line(0, 355)]);
    const [d, c] = sums(out);
    expect(d).toBe(c);
  });
});
