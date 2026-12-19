import { useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import { trpc } from "@/shared/lib/trpc";
import ReportFilters, { useReportFilters, UNPOSTED_LABEL } from "@/shared/components/ReportFilters";
import DocumentPrintWindow from "@/shared/components/DocumentPrintWindow";
import { printTable } from "@/modules/accounting/pages/postingUi";
import { REPORTS, type Option, type Report } from "./reportDefinitions";

/**
 * The reports brought from the OneSoft Odoo module (onesoft_reports), each on
 * one screen: the common filters header, the report's own options, and the
 * table the server returns (reportCenter.run). The menus open them by path.
 */


const fmt = (kind: string | undefined, value: unknown) => {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value !== "number") return String(value);
  if (kind === "money") return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (kind === "pct") return `${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;
  if (kind === "qty") return value.toLocaleString("en-US", { maximumFractionDigits: 4 });
  return String(value);
};
const NUMERIC = new Set(["money", "qty", "pct"]);

function ReportScreen({ report }: { report: Report }) {
  const [filters, setFilters] = useReportFilters();
  const [groupBy, setGroupBy] = useState(report.groupBy?.[0]?.value);
  const [display, setDisplay] = useState(report.display?.[0]?.value);
  const [flags, setFlags] = useState<string[]>(report.defaultFlags ?? []);
  const [sortBy, setSortBy] = useState(report.sort?.[0]?.value);
  const [sortDesc, setSortDesc] = useState(false);
  const [partyId, setPartyId] = useState<number | null>(null);
  const [productId, setProductId] = useState<number | null>(null);
  const [accountId, setAccountId] = useState<number | null>(null);
  const [level, setLevel] = useState<number | null>(null);
  const [minAmount, setMinAmount] = useState("");
  const [letter, setLetter] = useState<{ kind: "customer" | "supplier"; id: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const { data: lists } = trpc.reportCenter.lookups.useQuery(undefined, { staleTime: 60_000 });
  const period = report.period ?? "range";
  const picked = report.pick === "party" ? partyId : report.pick === "product" ? productId : report.pick === "account" ? accountId : true;
  const query = {
    report: report.id as never,
    ...(period === "range" && filters.fromDate ? { fromDate: filters.fromDate } : {}),
    ...(period !== "none" && filters.toDate ? { toDate: filters.toDate } : {}),
    ...(report.branch !== false && filters.warehouseId ? { warehouseId: filters.warehouseId } : {}),
    includeUnposted: report.unposted === false ? true : filters.includeUnposted,
    ...(groupBy ? { groupBy } : {}), ...(display ? { display } : {}), flags,
    ...(sortBy ? { sortBy, sortDesc } : {}),
    ...(partyId ? { partyId } : {}), ...(productId ? { productId } : {}), ...(accountId ? { accountId } : {}),
    ...(level ? { level } : {}), ...(minAmount && Number(minAmount) > 0 ? { minAmount: Number(minAmount) } : {}),
  };
  const { data, error, isFetching, refetch } = trpc.reportCenter.run.useQuery(query, { enabled: picked !== null, staleTime: 0 });

  // F5 runs the report again while the screen is in front, as in Aswaq.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "F5" || !box.current || !box.current.offsetParent) return;
      e.preventDefault();
      void refetch();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [refetch]);

  const parties = report.party === "supplier" ? lists?.suppliers : lists?.customers;
  const warehouseName = lists?.warehouses.find((w) => w.id === filters.warehouseId)?.name;
  const summary = [
    period === "range" ? `من ${filters.fromDate || "البداية"} إلى ${filters.toDate || "اليوم"}` : period === "to" ? `حتى ${filters.toDate || "اليوم"}` : "",
    report.branch !== false ? (warehouseName ?? "كل الفروع") : "",
    report.unposted !== false ? (filters.includeUnposted ? `${UNPOSTED_LABEL}: نعم` : "المرحّل فقط") : "",
    report.pick === "party" ? parties?.find((p) => p.id === partyId)?.name : report.pick === "product" ? lists?.products.find((p) => p.id === productId)?.name : report.pick === "account" ? lists?.accounts.find((a) => a.id === accountId)?.name : "",
  ].filter(Boolean).join(" — ");

  const print = () => {
    if (!data) return;
    const cols = data.columns;
    const line = (row: Record<string, unknown>) => cols.map((c) => fmt(c.kind, row[c.key]));
    printTable(report.title, summary, cols.map((c) => c.label), [...data.rows.map(line), ...(data.total ? [line(data.total)] : [])]);
  };

  const select = (label: string, value: string | undefined, options: Option[], onChange: (v: string) => void) => (
    <label className="inline-flex items-center gap-1.5">{label}
      <select className="h-8 rounded border border-border bg-background px-2" value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
  const picker = (label: string, value: number | null, items: Array<{ id: number; code: string; name: string }> | undefined, onChange: (id: number | null) => void, optional: boolean) => (
    <label className="inline-flex items-center gap-1.5">{label}
      <select className="h-8 min-w-56 rounded border border-border bg-background px-2" value={value ?? ""} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
        <option value="">{optional ? "الكل" : `اختر ${label}`}</option>
        {(items ?? []).map((p) => <option key={p.id} value={p.id}>{p.code ? `${p.code} - ` : ""}{p.name}</option>)}
      </select>
    </label>
  );

  return (
    <div ref={box} className="flex h-full flex-col gap-3 overflow-auto p-3 text-xs" dir="rtl" style={{ fontFamily: "'Cairo', Tahoma, Arial, sans-serif" }}>
      <h1 className="text-sm font-bold text-slate-800">{report.title}</h1>
      <ReportFilters value={filters} onChange={setFilters} period={period} warehouses={lists?.warehouses} branch={report.branch !== false} unposted={report.unposted !== false}
        onRun={() => void refetch()} onPrint={data?.rows.length ? print : undefined} busy={isFetching}>
        {report.party && picker(report.party === "customer" ? "العميل" : "المورد", partyId, parties, setPartyId, report.pick !== "party")}
        {report.product && picker("الصنف", productId, lists?.products, setProductId, false)}
        {report.account && picker("الحساب", accountId, lists?.accounts, setAccountId, false)}
        {report.groupBy && select(report.id === "purchase-reconciliation" ? "التفصيل" : "تجميع حسب", groupBy, report.groupBy, setGroupBy)}
        {report.display && select(report.id === "balance-confirmation" ? "الأطراف" : "العرض", display, report.display, setDisplay)}
        {report.sort && select("فرز حسب", sortBy, report.sort, setSortBy)}
        {report.sort && <label className="inline-flex cursor-pointer items-center gap-1.5"><input type="checkbox" checked={sortDesc} onChange={(e) => setSortDesc(e.target.checked)} /> تنازلي</label>}
        {report.level && (
          <label className="inline-flex items-center gap-1.5">حتى المستوى
            <select className="h-8 rounded border border-border bg-background px-2" value={level ?? ""} onChange={(e) => setLevel(e.target.value ? Number(e.target.value) : null)}>
              <option value="">كل المستويات</option>
              {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        )}
        {report.minAmount && <label className="inline-flex items-center gap-1.5">أقل رصيد <input type="number" min={0} className="h-8 w-28 rounded border border-border bg-background px-2" value={minAmount} onChange={(e) => setMinAmount(e.target.value)} /></label>}
        {report.flags?.map((f) => (
          <label key={f.value} className="inline-flex cursor-pointer items-center gap-1.5">
            <input type="checkbox" checked={flags.includes(f.value)} onChange={(e) => setFlags(e.target.checked ? [...flags, f.value] : flags.filter((x) => x !== f.value))} /> {f.label}
          </label>
        ))}
      </ReportFilters>

      {error && <p role="alert" className="text-red-700">{error.message}</p>}
      {picked === null && <p className="text-slate-500">{report.pick === "party" ? `اختر ${report.party === "customer" ? "العميل" : "المورد"} ليظهر كشف حسابه.` : report.pick === "product" ? "اختر الصنف ليظهر كشف حركته." : "اختر الحساب ليظهر كشفه."}</p>}
      {picked !== null && !data && !error && <p className="text-slate-500">جاري التحميل...</p>}
      {data && <ReportTable data={data} onLetter={setLetter} />}
      {data?.notes?.map((note) => <p key={note} className="text-[11px] text-slate-500">{note}</p>)}
      {letter && <DocumentPrintWindow doc={{ kind: letter.kind, id: letter.id, ...(filters.toDate ? { toDate: filters.toDate } : {}) }} onClose={() => setLetter(null)} />}
    </div>
  );
}

type Data = { columns: Array<{ key: string; label: string; kind?: string }>; rows: Array<Record<string, unknown>>; total?: Record<string, unknown> };

function ReportTable({ data, onLetter }: { data: Data; onLetter: (party: { kind: "customer" | "supplier"; id: number }) => void }) {
  const hasLetters = useMemo(() => data.rows.some((r) => r._party), [data.rows]);
  if (!data.columns.length) return null;
  const cell = (c: Data["columns"][number], row: Record<string, unknown>) => {
    const value = row[c.key];
    const unposted = c.kind === "status" && value === "غير مرحّل";
    return (
      <td key={c.key} className={`whitespace-nowrap px-2 py-1 ${NUMERIC.has(c.kind ?? "") ? "text-left font-mono" : "text-right"}`}
        style={unposted ? { color: "#92400E" } : value === "مرحّل" ? { color: "#15803D" } : typeof value === "number" && value < 0 ? { color: "#B91C1C" } : undefined}
        dir={NUMERIC.has(c.kind ?? "") ? "ltr" : undefined}>{fmt(c.kind, value)}</td>
    );
  };
  return (
    <div className="overflow-x-auto rounded border border-border bg-white">
      <table className="w-full">
        <thead className="sticky top-0" style={{ background: "var(--tone-EDE8DF, #EDE8DF)" }}>
          <tr>{data.columns.map((c) => <th key={c.key} scope="col" className={`whitespace-nowrap px-2 py-1.5 font-semibold ${NUMERIC.has(c.kind ?? "") ? "text-left" : "text-right"}`}>{c.label}</th>)}{hasLetters && <th scope="col" className="px-2 py-1.5" />}</tr>
        </thead>
        <tbody>
          {data.rows.map((row, n) => {
            const kind = row._kind as string | undefined;
            if (kind === "group") return <tr key={n} className="border-t border-border bg-sky-50"><td colSpan={data.columns.length + (hasLetters ? 1 : 0)} className="px-2 py-1 font-bold text-sky-900">{data.columns.map((c) => row[c.key]).find(Boolean) as string}</td></tr>;
            return (
              <tr key={n} className={`border-t border-border ${kind === "subtotal" ? "bg-stone-50 font-semibold" : kind === "opening" ? "bg-[#FAF9F6] text-slate-600" : ""}`}>
                {data.columns.map((c) => cell(c, row))}
                {hasLetters && <td className="px-2 py-1">{typeof row._party === "string" && <button type="button" className="rounded border border-border px-2 py-0.5 hover:bg-muted" onClick={() => { const [kind2, id] = String(row._party).split(":"); onLetter({ kind: kind2 as "customer" | "supplier", id: Number(id) }); }}>خطاب مصادقة</button>}</td>}
              </tr>
            );
          })}
        </tbody>
        {data.total && (
          <tfoot style={{ background: "var(--tone-EDE8DF, #EDE8DF)" }}><tr className="font-bold">{data.columns.map((c) => cell(c, data.total!))}{hasLetters && <td />}</tr></tfoot>
        )}
      </table>
      {!data.rows.length && <p className="p-3 text-slate-500">لا توجد بيانات في هذه الضوابط.</p>}
    </div>
  );
}

/** One screen component per report, by its menu path, for the page map. */
export const REPORT_CENTER_PAGES: Record<string, ComponentType> = Object.fromEntries(REPORTS.map((report) => {
  const Page = () => <ReportScreen report={report} />;
  Page.displayName = `Report(${report.id})`;
  return [report.path, Page];
}));

