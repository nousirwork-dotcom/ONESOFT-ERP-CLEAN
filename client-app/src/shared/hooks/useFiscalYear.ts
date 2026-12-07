import { trpc } from "@/shared/lib/trpc";

const iso = (year: number, month: number, day: number) => new Date(year, month, day).toLocaleDateString("en-CA");

/** The first and last day of the fiscal year a day falls in, or of one some years away. */
export function fiscalYearOf(day: string, startMonth: number, away = 0) {
  const [y, m] = day.split("-").map(Number);
  const year = (m < startMonth ? y - 1 : y) + away;
  return { from: iso(year, startMonth - 1, 1), to: iso(year + 1, startMonth - 1, 0) };
}

/** The month this organization's fiscal year starts in. */
export function useFiscalStartMonth(): number {
  return trpc.fiscalPeriods.startMonth.useQuery().data ?? 1;
}
