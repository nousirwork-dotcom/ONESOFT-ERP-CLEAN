import { useId, useState, type ReactNode } from "react";
import DateSegmentInput from "@/shared/components/DateSegmentInput";
import { PeriodPresets } from "@/shared/components/PeriodPresets";

/**
 * The filters header every report screen opens with, after the report dialog of
 * Aswaq: the period, the branch/warehouse and «تضمين الحركات غير المرحلة».
 * Checked (the default) the figures hold every saved document, posted or not;
 * unchecked, the posted ones only: posting is the accountant's check.
 */

export const UNPOSTED_LABEL = "تضمين الحركات غير المرحلة";
export const UNPOSTED_HINT = "معلّم: الأرقام تشمل كل المستندات المحفوظة، المرحّلة وغير المرحّلة. غير معلّم: المستندات المرحّلة فقط.";

const today = () => new Date().toLocaleDateString("en-CA");
const yearStart = () => `${new Date().getFullYear()}-01-01`;

export type ReportFilterState = { fromDate: string; toDate: string; warehouseId: number | null; includeUnposted: boolean };

export function useReportFilters(initial: Partial<ReportFilterState> = {}) {
  const [state, setState] = useState<ReportFilterState>({ fromDate: yearStart(), toDate: today(), warehouseId: null, includeUnposted: true, ...initial });
  const set = (patch: Partial<ReportFilterState>) => setState((s) => ({ ...s, ...patch }));
  return [state, set] as const;
}

/** The checkbox alone, for screens that keep their own header. */
export function UnpostedCheckbox({ checked, onChange, className = "" }: { checked: boolean; onChange: (checked: boolean) => void; className?: string }) {
  return (
    <label className={`inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap ${className}`} title={UNPOSTED_HINT}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {UNPOSTED_LABEL}
    </label>
  );
}

type Warehouse = { id: number; name: string };
type Props = {
  value: ReportFilterState;
  onChange: (patch: Partial<ReportFilterState>) => void;
  /** "range": from and to; "to": a balance date only; "none": no dates. */
  period?: "range" | "to" | "none";
  warehouses?: Warehouse[];
  /** false hides the branch picker, for reports that belong to no branch. */
  branch?: boolean;
  unposted?: boolean;
  /** The report's own options, shown under the common ones. */
  children?: ReactNode;
  onRun?: () => void;
  onPrint?: () => void;
  busy?: boolean;
};

export default function ReportFilters({ value, onChange, period = "range", warehouses = [], branch = true, unposted = true, children, onRun, onPrint, busy }: Props) {
  const id = useId();
  return (
    <fieldset className="rounded-md border border-border bg-card px-3 pb-3 pt-1 text-xs" dir="rtl">
      <legend className="px-1 font-semibold text-sky-800">ضوابط التقرير</legend>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {period === "range" && (
          <span className="inline-flex items-center gap-1.5">
            <label htmlFor={`${id}-from`}>من تاريخ</label>
            <span id={`${id}-from`} role="group" aria-label="من تاريخ" className="inline-block w-36"><DateSegmentInput value={value.fromDate} onChange={(fromDate) => onChange({ fromDate })} standalone className="h-8 w-full text-xs" /></span>
          </span>
        )}
        {period !== "none" && (
          <span className="inline-flex items-center gap-1.5">
            <label htmlFor={`${id}-to`}>{period === "range" ? "إلى تاريخ" : "حتى تاريخ"}</label>
            <span id={`${id}-to`} role="group" aria-label={period === "range" ? "إلى تاريخ" : "حتى تاريخ"} className="inline-block w-36"><DateSegmentInput value={value.toDate} onChange={(toDate) => onChange({ toDate })} standalone className="h-8 w-full text-xs" /></span>
          </span>
        )}
        {period === "range" && <PeriodPresets from={value.fromDate} to={value.toDate} onPick={(fromDate, toDate) => onChange({ fromDate, toDate })} />}
        {branch && (
          <span className="inline-flex items-center gap-1.5">
            <label htmlFor={`${id}-wh`}>الفرع / المخزن</label>
            <select id={`${id}-wh`} className="h-8 min-w-40 rounded border border-border bg-background px-2" value={value.warehouseId ?? ""} onChange={(e) => onChange({ warehouseId: e.target.value ? Number(e.target.value) : null })}>
              <option value="">{warehouses.length === 1 ? warehouses[0].name : "كل الفروع"}</option>
              {warehouses.length > 1 && warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </span>
        )}
        {unposted && <UnpostedCheckbox checked={value.includeUnposted} onChange={(includeUnposted) => onChange({ includeUnposted })} />}
      </div>
      {children && <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border pt-2">{children}</div>}
      {(onRun || onPrint) && (
        <div className="mt-2 flex gap-2">
          {onRun && <button type="button" onClick={onRun} disabled={busy} className="rounded border border-border bg-background px-4 py-1.5 font-semibold hover:bg-muted disabled:opacity-50">تشغيل (F5)</button>}
          {onPrint && <button type="button" onClick={onPrint} disabled={busy} className="rounded border border-border bg-background px-4 py-1.5 font-semibold hover:bg-muted disabled:opacity-50">طباعة</button>}
        </div>
      )}
    </fieldset>
  );
}
