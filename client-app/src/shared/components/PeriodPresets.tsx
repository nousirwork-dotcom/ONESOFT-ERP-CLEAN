import { ArrowDownWideNarrow, ArrowUpNarrowWide } from "lucide-react";

/** Today, this month, last month and this year, on this computer's calendar. */
export const PERIODS = { today: "اليوم", month: "الشهر الحالي", lastMonth: "الشهر السابق", year: "العام" } as const;
export type Period = keyof typeof PERIODS;
const day = (d: Date) => d.toLocaleDateString("en-CA");
export function periodRange(period: Period): { from: string; to: string } {
  const now = new Date(); const y = now.getFullYear(); const m = now.getMonth();
  if (period === "today") return { from: day(now), to: day(now) };
  if (period === "month") return { from: day(new Date(y, m, 1)), to: day(new Date(y, m + 1, 0)) };
  if (period === "lastMonth") return { from: day(new Date(y, m - 1, 1)), to: day(new Date(y, m, 0)) };
  return { from: `${y}-01-01`, to: `${y}-12-31` };
}

/** The usual periods beside a screen's two dates, which stay as they are. The one the dates now hold is marked. */
export function PeriodPresets({ from, to, onPick, className = "" }: { from: string; to: string; onPick: (from: string, to: string) => void; className?: string }) {
  return (
    <div role="group" aria-label="الفترة" className={`inline-flex shrink-0 overflow-hidden rounded-md border border-border bg-card text-xs ${className}`}>
      {(Object.keys(PERIODS) as Period[]).map((period, i) => { const range = periodRange(period); const on = range.from === from && range.to === to; return (
        <button key={period} type="button" aria-pressed={on} onClick={() => onPick(range.from, range.to)}
          className={`whitespace-nowrap px-2.5 py-1.5 ${i ? "border-r border-border" : ""} ${on ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{PERIODS[period]}</button>
      ); })}
    </div>
  );
}

/** Newest first, or oldest first. */
export function SortOrder({ newest, onChange }: { newest: boolean; onChange: (newest: boolean) => void }) {
  const Icon = newest ? ArrowDownWideNarrow : ArrowUpNarrowWide;
  return <button type="button" onClick={() => onChange(!newest)} title="ترتيب حسب التاريخ" className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1.5 text-xs hover:bg-muted"><Icon className="h-3.5 w-3.5" aria-hidden="true" />{newest ? "الأحدث أولًا" : "الأقدم أولًا"}</button>;
}
