import { useSignatures } from "@/shared/components/usePrintStamp";
import { useMemo, useState } from "react";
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
export default function FinancialStatementsPage({ kind, onOpenAccount }: { kind: keyof typeof HEADINGS; onOpenAccount: OpenAccount }) {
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

  return (
    <div className="space-y-3" dir="rtl">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <h3 className="ml-2 text-sm font-semibold">{heading}</h3>
        {periods.map(([label, apply]) => <Button key={label} variant="outline" className="h-8 px-3 text-xs" onClick={apply}>{label}</Button>)}
        {overPeriod && <><span>من</span><DateSegmentInput value={from} onChange={setFrom} standalone style={{ padding: "3px 7px", border: "1px solid #D1D5DB", borderRadius: 6, fontSize: 12 }} /></>}
        <span>{overPeriod ? "إلى" : "في تاريخ"}</span>
        <DateSegmentInput value={toDate} onChange={setToDate} standalone style={{ padding: "3px 7px", border: "1px solid #D1D5DB", borderRadius: 6, fontSize: 12 }} />
        <select aria-label="الفرع" className={SELECT} value={branchId ?? ""} onChange={e => {
          const id = Number(e.target.value) || undefined;
          setBranchId(id);
          setCurrency(branches.find(b => b.id === id)?.currency ?? "");
        }}>
          <option value="">كل الفروع</option>
          {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
        <select aria-label="عملة العرض" className={SELECT} value={currency} onChange={e => setCurrency(e.target.value)}>
          <option value="">{currencies.find(c => c.isBase)?.nameAr ?? "العملة الأساسية"}</option>
          {currencies.filter(c => !c.isBase && c.isActive).map(c => <option key={c.id} value={c.code}>{c.nameAr}</option>)}
        </select>
        <Button variant="outline" className="mr-auto h-8 gap-1 text-xs" disabled={!rows} onClick={() => exportStatement("print", all, heading, subtitle, org?.name ?? "", compare, signs)}><Printer className="h-3.5 w-3.5" />طباعة / PDF</Button>
        <Button variant="outline" className="h-8 gap-1 text-xs" disabled={!rows} onClick={() => exportStatement("excel", all, heading, subtitle, org?.name ?? "", compare)}><FileSpreadsheet className="h-3.5 w-3.5" />Excel</Button>
      </div>
      <div className="flex flex-wrap items-center gap-4 text-xs">
        {check("تفصيلي", detailed, setDetailed)}
        {check("مقارنة بالسنة السابقة", comparing, setComparing)}
        <UnpostedCheckbox checked={withUnposted} onChange={setWithUnposted} />
        {!!unposted && <span className="text-amber-800">{withUnposted
          ? `يشمل ${unposted} مستند غير مرحّل.${kind === "cash" ? "" : " تكلفة البيع بتتسجل مع الترحيل، فالربح هنا تقديري."}`
          : `${unposted} مستند لم يُرحَّل، مش محسوب هنا.`}</span>}
      </div>
      {error && <p className="text-sm text-destructive">{error.message}</p>}
      {!ready && <p className="text-sm text-destructive">راجع التاريخ: البداية لازم تكون قبل النهاية.</p>}
      {ready && !rows && !error && <p className="text-sm text-muted-foreground">جاري التحميل...</p>}
      {kind === "cash" && rows && !rows.some(row => row.isCash) && <p className="text-sm text-amber-800">مفيش حساب صندوق أو بنك في دليل الحسابات.</p>}
      {single && <Card className="max-w-4xl overflow-hidden border-border/50 p-0"><Lines lines={single} compare={compare} onOpen={open} /></Card>}
      {sheet && <>
        {sheet.difference !== 0 && (
          <p className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">
            الميزانية غير متوازنة بفرق <b dir="ltr">{money(sheet.difference)}</b>. راجع الأرصدة الافتتاحية للحسابات، والقيود اللي فيها سطر من غير حساب.
          </p>
        )}
        <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
          {[sheet.assets, sheet.funding].map((side, index) => (
            <Card key={index} className="overflow-hidden border-border/50 p-0"><Lines lines={side} compare={compare} onOpen={open} /></Card>
          ))}
        </div>
      </>}
    </div>
  );
}
