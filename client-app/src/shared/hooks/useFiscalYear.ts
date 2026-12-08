import { trpc } from "@/shared/lib/trpc";

export type FiscalYear = { from: string; to: string };

const move = (day: string, years: number, days: number) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y + years, m - 1, d + days)).toISOString().slice(0, 10);
};
/** 12 months from a day. */
export const yearFrom = (from: string): FiscalYear => ({ from, to: move(from, 1, -1) });

/** The fiscal year a day falls in. `years` is newest first; days outside it get 12-month years. */
export function fiscalYearOf(day: string, years: FiscalYear[]): FiscalYear {
  const known = years.find(year => day >= year.from && day <= year.to);
  if (known) return known;
  let year = years[0] ?? yearFrom(`${day.slice(0, 4)}-01-01`);
  if (day > year.to) {
    while (day > year.to) year = yearFrom(move(year.to, 0, 1));
  } else {
    year = years.at(-1) ?? year;
    while (day < year.from) year = { from: move(year.from, -1, 0), to: move(year.from, 0, -1) };
  }
  return year;
}

export const fiscalYearBefore = (year: FiscalYear, years: FiscalYear[]) => fiscalYearOf(move(year.from, 0, -1), years);

/** This organization's fiscal years, newest first. */
const NONE: FiscalYear[] = [];
export function useFiscalYears(): FiscalYear[] {
  return trpc.fiscalPeriods.years.useQuery().data ?? NONE;
}
