import { describe, expect, it } from 'vitest';
import { duesOf } from '../routers/helpServices.js';

describe('rental dues', () => {
  it('a year paid monthly has 12 dues, each on the start day', () => {
    const dues = duesOf('2026-01-15', '2027-01-14', 'month');
    expect(dues).toHaveLength(12);
    expect(dues[0]).toBe('2026-01-15');
    expect(dues[11]).toBe('2026-12-15');
  });
  it('the 31st falls back to the last day of a shorter month', () => {
    expect(duesOf('2026-01-31', '2026-04-30', 'month')).toEqual(['2026-01-31', '2026-02-28', '2026-03-31']);
  });
  it('quarterly, half-yearly and yearly periods', () => {
    expect(duesOf('2026-01-01', '2026-12-31', 'quarter')).toEqual(['2026-01-01', '2026-04-01', '2026-07-01', '2026-10-01']);
    expect(duesOf('2026-01-01', '2026-12-31', 'half')).toEqual(['2026-01-01', '2026-07-01']);
    expect(duesOf('2026-01-01', '2028-12-31', 'year')).toEqual(['2026-01-01', '2027-01-01', '2028-01-01']);
  });
  it('no due on the end day itself', () => {
    expect(duesOf('2026-01-01', '2027-01-01', 'year')).toEqual(['2026-01-01']);
  });
});
