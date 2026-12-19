import { useSignatures } from "@/shared/components/usePrintStamp";
import { useMemo, useState, type ReactNode } from "react";
import { ReportPagesView, BarField, BarSelect, BarTick } from "@/shared/reportCenter/ReportPagesView";
import { FileSpreadsheet, Printer } from "lucide-react";
import { Button } from "@/core/ui/button";
import { Card } from "@/core/ui/card";
import { DateSegmentInput } from "@/shared/components/DateSegmentInput";
import { trpc } from "@/shared/lib/trpc";
import { UnpostedCheckbox, UNPOSTED_LABEL } from "@/shared/components/ReportFilters";
import { fiscalYearBefore, fiscalYearOf, useFiscalYears } from "@/shared/hooks/useFiscalYear";
import { exportStatement } from "@/shared/utils/chartOfAccountsExport";
import { balanceSheet, cashFlows, incomeStatement, type BalanceRow, type StatementLine } from "./financialStatements";

export type OpenAccount = (account: { accountId: number; code: string; name: string; fromDate: string; toDate: string }) => void;

const iso = (date: Date) => date.toLocaleDateString("en-CA");
const yearBefore = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return iso(new Date(y - 1, m - 1, m === 2 && d === 29 ? 28 : d));
};
const money = (value: number) => {
  const text = Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return value <= -0.005 ? `(${text})` : text;
};
const SELECT = "h-8 rounded-md border border-input bg-background px-2 text-xs";

function Lines({ lines, compare, onOpen }: { lines: StatementLine[]; compare: [string, string] | null; onOpen: (line: StatementLine) => void }) {
  return (
    <table className="w-full text-sm">
      {compare && <thead><tr className="text-xs text-muted-foreground"><th />{compare.map(day => <th key={day} className="w-32 px-3 pt-2 text-left font-normal" dir="ltr">{day}</th>)}</tr></thead>}
      <tbody>
        {lines.map(line => {
          const strong = line.kind !== "account";
          const amount = (value?: number) => (
            <td className={`w-32 px-3 py-1.5 text-left tabular-nums ${line.kind === "result" && value !== undefined ? (value < 0 ? "text-destructive" : "text-emerald-700") : ""}`} dir="ltr">
              {value === undefined ? "" : money(value)}
            </td>
          );
          return (
            <tr key={line.key} className={line.kind === "result" ? "border-y-2 bg-muted/40 font-bold" : line.kind === "total" ? "border-t font-semibold" : strong ? "bg-muted/20 font-bold text-primary" : "border-b border-border/30"}>
              <td className="px-3 py-1.5" style={{ paddingRight: 12 + line.depth * 16 }}>
                {line.accountId
                  ? <button className="hover:underline" title="كشف الحساب" onClick={() => onOpen(line)}>{line.label}</button>
                  : line.label}
                {line.code && <span className="mr-2 font-mono text-[11px] text-muted-foreground">{line.code}</span>}
              </td>
              {amount(line.value)}
              {compare && amount(line.previous)}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const HEADINGS = { income: "قائمة الدخل", balance: "الميزانية العمومية", cash: "قائمة التدفقات النقدية" };

/** The three statements: the same filters over the trial balance, laid out differently. */
export default function FinancialStatementsPage({ kind, onOpenAccount, extra }: { kind: keyof typeof HEADINGS; onOpenAccount: OpenAccount; extra?: ReactNode }) {
  const overPeriod = kind !== "balance";
  const now = new Date();
  const fiscalYears = useFiscalYears();
  const thisYear = fiscalYearOf(iso(now), fiscalYears);
  const lastYear = fiscalYearBefore(thisYear, fiscalYears);
  const [chosenFrom, setFrom] = useState<string | null>(null);
  const from = chosenFrom ?? thisYear.from;
  const [toDate, setToDate] = useState(iso(now));
  const [branchId, setBranchId] = useState<number | undefined>();
  const [currency, setCurrency] = useState("");
  const [detailed, setDetailed] = useState(false);
  const [comparing, setComparing] = useState(false);
  // Saved documents count by default: posting is the accountant's check.
  const [withUnposted, setWithUnposted] = useState(true);

  const fromDate = overPeriod ? from : toDate && fiscalYearOf(toDate, fiscalYears).from;
  const filters = { warehouseId: branchId, currency: currency || undefined, postedOnly: !withUnposted };
  const ready = !!fromDate && !!toDate && fromDate <= toDate;
  const current = trpc.accounting.trialBalance.useQuery({ fromDate: new Date(fromDate), toDate: new Date(toDate), ...filters }, { enabled: ready, staleTime: 0 });
  const oldFrom = ready ? yearBefore(fromDate) : "";
  const oldTo = ready ? yearBefore(toDate) : "";
  const older = trpc.accounting.trialBalance.useQuery({ fromDate: new Date(oldFrom), toDate: new Date(oldTo), ...filters }, { enabled: ready && comparing, staleTime: 0 });
  const { data: unposted } = trpc.accounting.unpostedCount.useQuery({ fromDate: overPeriod ? new Date(fromDate) : undefined, toDate: new Date(toDate) }, { enabled: ready, staleTime: 0 });
  const { data: branches = [] } = trpc.warehouses.list.useQuery();
  const { data: currencies = [] } = trpc.currencies.list.useQuery();
  const { data: org } = trpc.orgs.currentOrg.useQuery();
  const { signs } = useSignatures("financial");

  const rows = current.data as BalanceRow[] | undefined;
  const previous = (comparing && older.data as BalanceRow[] | undefined) || [];
  const single = useMemo(() => !rows || kind === "balance" ? null : (kind === "income" ? incomeStatement : cashFlows)(rows, previous, detailed).lines, [rows, previous, detailed, kind]);
  const sheet = useMemo(() => rows && kind === "balance" ? balanceSheet(rows, previous, detailed) : null, [rows, previous, detailed, kind]);

  const heading = HEADINGS[kind];
  const branch = branches.find(b => b.id === branchId);
  const shown = currencies.find(c => currency ? c.code === currency : c.isBase);
  const subtitle = [overPeriod ? `من ${fromDate} إلى ${toDate}` : `في ${toDate}`, branch?.name ?? "كل الفروع", shown?.nameAr, withUnposted ? UNPOSTED_LABEL : "المرحّل فقط"].filter(Boolean).join(" · ");
  const compare: [string, string] | null = comparing ? [toDate, oldTo] : null;
  const all = single ?? [...(sheet?.assets ?? []), ...(sheet?.funding ?? [])];
  const open = (line: StatementLine) => onOpenAccount({ accountId: line.accountId!, code: line.code ?? "", name: line.label, fromDate, toDate });
  const period = (start: string, end: string) => { setFrom(start); setToDate(end); };
  const periods: [string, () => void][] = overPeriod ? [
    ["الشهر", () => period(iso(new Date(now.getFullYear(), now.getMonth(), 1)), iso(now))],
    ["السنة", () => period(thisYear.from, iso(now))],
    ["السنة السابقة", () => period(lastYear.from, lastYear.to)],
  ] : [["اليوم", () => setToDate(iso(now))], ["آخر السنة السابقة", () => setToDate(lastYear.to)]];
  const check = (label: string, value: boolean, set: (value: boolean) => void) => (
    <label className="flex cursor-pointer items-center gap-1"><input type="checkbox" checked={value} onChange={e => set(e.target.checked)} />{label}</label>
  );
  const error = current.error ?? (comparing ? older.error : null);

  // ─── The statement as printed pages, as every report: the filters over them, a click on an account opens its statement ───
  const pagesData = useMemo(() => {
    if (!rows) return null;
    const lines = single ?? [...(sheet?.assets ?? []), ...(sheet?.funding ?? [])];
    const columns = [
      { key: "label", label: "البيان" }, { key: "code", label: "رقم الحساب" },
      { key: "value", label: compare ? compare[0] : overPeriod ? "المبلغ" : "الرصيد", kind: "money" },
      ...(compare ? [{ key: "previous", label: compare[1], kind: "money" }] : []),
    ];
    const out = lines.map((line) => ({
      label: `${"\u00a0\u00a0\u00a0".repeat(line.depth)}${line.label}`, code: line.code ?? "", value: line.value, previous: line.previous,
      _kind: line.kind === "account" ? undefined : "bold",
      _open: !!line.accountId, _line: line,
    }));
    const notes = [
      ...(sheet && sheet.difference !== 0 ? [`الميزانية غير متوازنة بفرق ${money(sheet.difference)}. راجع الأرصدة الافتتاحية للحسابات، والقيود التي بها سطر بلا حساب.`] : []),
      ...(kind === "cash" && !rows.some((row) => row.isCash) ? ["لا يوجد حساب صندوق أو بنك في دليل الحسابات."] : []),
      ...(unposted ? [withUnposted ? `يشمل ${unposted} مستندًا غير مرحّل.${kind === "cash" ? "" : " تكلفة البيع تُسجّل مع الترحيل، فالربح هنا تقديري."}` : `${unposted} مستندًا لم يُرحَّل، غير محسوب هنا.`] : []),
    ];
    return { columns, rows: out, notes };
  }, [rows, single, sheet, compare?.[0], compare?.[1], overPeriod, kind, unposted, withUnposted]);
  const options: Array<[string, string]> = [
    ...(overPeriod ? [["من تاريخ", fromDate] as [string, string], ["إلى تاريخ", toDate] as [string, string]] : [["في تاريخ", toDate] as [string, string]]),
    ["الفرع", branch?.name ?? "كل الفروع"], ["العملة", shown?.nameAr ?? ""], ["العرض", detailed ? "تفصيلي" : "إجمالي"],
    ["مقارنة بالسنة السابقة", comparing ? "نعم" : "لا"], [UNPOSTED_LABEL, withUnposted ? "نعم" : "لا"],
  ];
  const presets = periods.map(([label]) => ({ value: label, label }));
  return (
    <ReportPagesView
      title={heading}
      data={ready ? pagesData : null}
      options={options}
      from={overPeriod ? fromDate : undefined} to={toDate}
      busy={current.isFetching || (comparing && older.isFetching)}
      error={error?.message ?? (!ready ? "راجع التاريخ: البداية يجب أن تكون قبل النهاية." : null)}
      onRefresh={() => { void current.refetch(); if (comparing) void older.refetch(); }}
      onRowClick={(row) => open(row._line as StatementLine)}
      filters={<>
        {extra}
        <BarSelect label="الفترة" value="" onChange={(label) => periods.find(([l]) => l === label)?.[1]()} options={[{ value: "", label: "اختر..." }, ...presets]} />
        {overPeriod && <BarField label="من تاريخ"><DateSegmentInput value={from} onChange={setFrom} standalone className="h-8 w-full text-sm" /></BarField>}
        <BarField label={overPeriod ? "إلى تاريخ" : "في تاريخ"}><DateSegmentInput value={toDate} onChange={setToDate} standalone className="h-8 w-full text-sm" /></BarField>
        <BarSelect label="الفرع" value={branchId ?? 0} onChange={(id) => { const v = Number(id) || undefined; setBranchId(v); setCurrency(branches.find((b) => b.id === v)?.currency ?? ""); }} options={[{ value: 0, label: "كل الفروع" }, ...branches.map((b) => ({ value: b.id, label: b.name }))]} />
        <BarSelect label="عملة العرض" value={currency} onChange={setCurrency} options={[{ value: "", label: currencies.find((c) => c.isBase)?.nameAr ?? "العملة الأساسية" }, ...currencies.filter((c) => !c.isBase && c.isActive).map((c) => ({ value: c.code, label: c.nameAr }))]} />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 self-center">
          <BarTick label="تفصيلي" checked={detailed} onChange={setDetailed} />
          <BarTick label="مقارنة بالسنة السابقة" checked={comparing} onChange={setComparing} />
          <BarTick label={UNPOSTED_LABEL} checked={withUnposted} onChange={setWithUnposted} />
        </div>
      </>}
      commands={<>
        <span className="mx-2 h-5 border-r" />
        <button type="button" className="rounded-md border border-border bg-background px-3 py-1.5 text-xs font-semibold shadow-sm hover:bg-primary/5 disabled:opacity-40" disabled={!rows} onClick={() => exportStatement("print", all, heading, subtitle, org?.name ?? "", compare, signs)}>طباعة بالتوقيعات</button>
        <button type="button" className="rounded-md border border-border bg-background px-3 py-1.5 text-xs font-semibold shadow-sm hover:bg-primary/5 disabled:opacity-40" disabled={!rows} onClick={() => exportStatement("excel", all, heading, subtitle, org?.name ?? "", compare)}>تصدير Excel</button>
      </>}
    />
  );

}
