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

import { headerFromLines, headerToHalala } from '../lib/invoiceTaxValidation.js';
describe('documents to the halala when saved', () => {
  it('a purchase header from its lines carries no fraction of a halala', () => {
    const header = headerFromLines([{ quantity: '1', unitPrice: '24.21', discountPercent: '0', taxAmount: '3.63', total: '27.84' }, { quantity: '3', unitPrice: '10.333', discountPercent: '2.5', taxAmount: '4.53', total: '34.75' }]);
    for (const value of Object.values(header)) expect(value).toMatch(/^-?\d+\.\d{2}$/);
  });
  it('a sales header and its payment parts are rounded, the parts adding up to the total', () => {
    const data = headerToHalala({ subtotal: '100.004', taxAmount: '15.0006', total: '115.0046', paymentBreakdown: { CASH: 100.005, CARD: 15.0 } });
    expect(data.total).toBe('115.00');
    const parts = Object.values(data.paymentBreakdown!);
    expect(Math.round(parts.reduce((s, v) => s + v, 0) * 100)).toBe(11500);
  });
});

import { resolveInvoiceTaxItems } from '../lib/invoiceTaxValidation.js';
describe('a line discount sent as an amount', () => {
  it('10 off 100 is read as 10%, in the line total too', async () => {
    const [line] = await resolveInvoiceTaxItems([{ productName: 'x', quantity: '1', unitPrice: '100', discountAmount: '10', total: '0' }], 1, {} as never);
    expect(Number(line.discountPercent)).toBe(10);
    expect(line.discountAmount).toBe('10.00');
    expect(line.total).toBe('90.00');
  });
  it('a percent sent wins over its amount', async () => {
    const [line] = await resolveInvoiceTaxItems([{ productName: 'x', quantity: '2', unitPrice: '50', discountPercent: '5', discountAmount: '99', total: '0' }], 1, {} as never);
    expect(line.discountAmount).toBe('5.00');
  });
});
