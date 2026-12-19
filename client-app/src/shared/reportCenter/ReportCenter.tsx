import { useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { trpc } from "@/shared/lib/trpc";
import ReportFilters, { useReportFilters, UnpostedCheckbox, UNPOSTED_HINT, UNPOSTED_LABEL } from "@/shared/components/ReportFilters";
import DateSegmentInput from "@/shared/components/DateSegmentInput";
import { PeriodPresets } from "@/shared/components/PeriodPresets";
import DocumentPrintWindow from "@/shared/components/DocumentPrintWindow";
import { printTable } from "@/modules/accounting/pages/postingUi";
import { INTROS, inverted, REPORTS, type Option, type Report } from "./reportDefinitions";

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

/** One bordered section of the filter screen. */
const Card = ({ title, children, note }: { title: string; children: ReactNode; note?: string }) => (
  <section className="rounded-md border border-border bg-card p-3">
    <h2 className="mb-2 border-b border-border pb-1 text-[13px] font-bold text-sky-800">{title}</h2>
    <div className="flex flex-col gap-2">{children}</div>
    {note && <p className="mt-2 text-[11px] text-slate-500">{note}</p>}
  </section>
);

function ReportScreen({ report }: { report: Report }) {
  const [filters, setFilters] = useReportFilters();
  // First the filter screen, as the report wizards of the Odoo module; «تشغيل (F5)» opens the results.
  const [view, setView] = useState<"filters" | "results">("filters");
  const [whFrom, setWhFrom] = useState<number | null>(null);
  const [whTo, setWhTo] = useState<number | null>(null);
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
  const [source, setSource] = useState<"all" | "sale" | "pos">("all");
  const [userId, setUserId] = useState<number | null>(null);
  const [letter, setLetter] = useState<{ kind: "customer" | "supplier"; id: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const { data: lists } = trpc.reportCenter.lookups.useQuery(undefined, { staleTime: 60_000 });
  const warehouses = lists?.warehouses ?? [];
  const period = report.period ?? "range";
  const branch = report.branch !== false;
  const picked = report.pick === "party" ? partyId : report.pick === "product" ? productId : report.pick === "account" ? accountId : true;
  // «من فرع / إلى فرع»: the branches between the two, in the list's order.
  const branchIds = useMemo(() => {
    if (!branch || (whFrom === null && whTo === null)) return null;
    const at = (id: number | null, fallback: number) => (id === null ? fallback : warehouses.findIndex((w) => w.id === id));
    const a = at(whFrom, 0); const b = at(whTo, warehouses.length - 1);
    return warehouses.slice(Math.min(a, b), Math.max(a, b) + 1).map((w) => w.id);
  }, [branch, whFrom, whTo, warehouses]);
  const query = {
    report: report.id as never,
    ...(period === "range" && filters.fromDate ? { fromDate: filters.fromDate } : {}),
    ...(period !== "none" && filters.toDate ? { toDate: filters.toDate } : {}),
    ...(branchIds ? { warehouseIds: branchIds } : {}),
    includeUnposted: report.unposted === false ? true : filters.includeUnposted,
    ...(groupBy ? { groupBy } : {}), ...(display ? { display } : {}), flags,
    ...(sortBy ? { sortBy, sortDesc } : {}),
    ...(partyId ? { partyId } : {}), ...(productId ? { productId } : {}), ...(accountId ? { accountId } : {}),
    ...(report.sales && source !== "all" ? { source } : {}), ...(report.sales && userId ? { userId } : {}),
    ...(level ? { level } : {}), ...(minAmount && Number(minAmount) > 0 ? { minAmount: Number(minAmount) } : {}),
  };
  const ready = picked !== null;
  const { data, error, isFetching, refetch } = trpc.reportCenter.run.useQuery(query, { enabled: ready && view === "results", staleTime: 0 });
  const run = () => { if (!ready) return; if (view === "results") void refetch(); else setView("results"); };

  // F5 runs the report while the screen is in front, as in Aswaq.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "F5" || !box.current || !box.current.offsetParent) return;
      e.preventDefault();
      run();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const parties = report.party === "supplier" ? lists?.suppliers : lists?.customers;
  const partyLabel = report.party === "supplier" ? "المورد" : "العميل";
  const nameOf = (id: number | null) => warehouses.find((w) => w.id === id)?.name;
  const branchText = !branchIds ? "كل الفروع" : branchIds.length === 1 ? nameOf(branchIds[0]) : `من ${nameOf(branchIds[0])} إلى ${nameOf(branchIds[branchIds.length - 1])}`;
  const summary = [
    period === "range" ? `من ${filters.fromDate || "البداية"} إلى ${filters.toDate || "اليوم"}` : period === "to" ? `حتى ${filters.toDate || "اليوم"}` : "",
    branch ? branchText : "",
    report.unposted !== false ? (filters.includeUnposted ? `${UNPOSTED_LABEL}: نعم` : "المرحّل فقط") : "",
    report.pick === "party" ? parties?.find((p) => p.id === partyId)?.name : report.pick === "product" ? lists?.products.find((p) => p.id === productId)?.name : report.pick === "account" ? lists?.accounts.find((a) => a.id === accountId)?.name : "",
  ].filter(Boolean).join(" — ");

  const print = () => {
    if (!data) return;
    const cols = data.columns;
    const line = (row: Record<string, unknown>) => cols.map((c) => fmt(c.kind, row[c.key]));
    printTable(report.title, summary, cols.map((c) => c.label), [...data.rows.map(line), ...(data.total ? [line(data.total)] : [])]);
  };

  const FIELD = "h-8 rounded border border-border bg-background px-2";
  const select = (label: string, value: string | undefined, options: Option[], onChange: (v: string) => void) => (
    <label className="flex items-center gap-2"><span className="w-28 shrink-0">{label}</span>
      <select className={`${FIELD} min-w-48 flex-1`} value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
  const picker = (label: string, value: number | null, items: Array<{ id: number; code?: string; name: string }> | undefined, onChange: (id: number | null) => void, optional: boolean, empty?: string) => (
    <label className="flex items-center gap-2"><span className="w-28 shrink-0">{label}</span>
      <select className={`${FIELD} min-w-48 flex-1`} value={value ?? ""} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
        <option value="">{empty ?? (optional ? "الكل" : `اختر ${label}`)}</option>
        {(items ?? []).map((p) => <option key={p.id} value={p.id}>{p.code ? `${p.code} - ` : ""}{p.name}</option>)}
      </select>
    </label>
  );
  const flag = (f: Option) => {
    const inv = inverted(f.value); const on = flags.includes(f.value);
    return (
      <label key={f.value} className="inline-flex cursor-pointer items-center gap-1.5">
        <input type="checkbox" checked={inv ? !on : on} onChange={(e) => { const set = inv ? !e.target.checked : e.target.checked; setFlags(set ? [...flags.filter((x) => x !== f.value), f.value] : flags.filter((x) => x !== f.value)); }} /> {f.label}
      </label>
    );
  };
  const returnsFlags = (report.flags ?? []).filter((f) => inverted(f.value));
  const otherFlags = (report.flags ?? []).filter((f) => !inverted(f.value));
  const branchPickers = branch && <>
    {picker("من فرع", whFrom, warehouses, setWhFrom, true, "أول فرع")}
    {picker("إلى فرع", whTo, warehouses, setWhTo, true, "آخر فرع")}
  </>;
  const level6 = report.level && (
    <label className="flex items-center gap-2"><span className="w-28 shrink-0">مستوى الحسابات</span>
      <select className={`${FIELD} min-w-48 flex-1`} value={level ?? ""} onChange={(e) => setLevel(e.target.value ? Number(e.target.value) : null)}>
        <option value="">كل المستويات</option>
        {["الأول", "الثاني", "الثالث", "الرابع", "الخامس", "السادس"].map((n, i) => <option key={n} value={i + 1}>{`المستوى ${n}`}</option>)}
      </select>
    </label>
  );
  const statusDisplay = report.id === "sales-documents";
  const displayLabel = report.id === "balance-confirmation" ? "الأطراف" : report.id === "delivery-gaps" ? "نوع الفرق" : "العرض";

  if (view === "filters") {
    const hasFilter = report.party || report.product || report.account || report.minAmount || report.sales;
    const hasView = report.groupBy || report.sort || report.level || otherFlags.length || (report.display && !statusDisplay);
    return (
      <div ref={box} className="flex h-full flex-col gap-3 overflow-auto p-4 text-xs" dir="rtl" style={{ fontFamily: "'Cairo', Tahoma, Arial, sans-serif" }}>
        <header>
          <h1 className="text-base font-bold text-slate-800">{report.title}</h1>
          {INTROS[report.id] && <p className="text-slate-500">{INTROS[report.id]}</p>}
        </header>
        <div className="grid max-w-5xl grid-cols-1 gap-3 lg:grid-cols-2">
          {period !== "none" && (
            <Card title={period === "range" ? "الفترة — حسب تاريخ المستند" : "حتى تاريخ"} note={period === "range" ? "يُحسب كل مستند بتاريخه المسجل عليه، لا بتاريخ ترحيله." : "الأرصدة والكميات كما هي في نهاية هذا اليوم."}>
              {period === "range" && <label className="flex items-center gap-2"><span className="w-28 shrink-0">من تاريخ</span><span role="group" aria-label="من تاريخ" className="w-40"><DateSegmentInput value={filters.fromDate} onChange={(fromDate) => setFilters({ fromDate })} standalone className="h-8 w-full text-xs" /></span></label>}
              <label className="flex items-center gap-2"><span className="w-28 shrink-0">{period === "range" ? "إلى تاريخ" : "التاريخ"}</span><span role="group" aria-label="إلى تاريخ" className="w-40"><DateSegmentInput value={filters.toDate} onChange={(toDate) => setFilters({ toDate })} standalone className="h-8 w-full text-xs" /></span></label>
              {period === "range" && <PeriodPresets from={filters.fromDate} to={filters.toDate} onPick={(fromDate, toDate) => setFilters({ fromDate, toDate })} className="self-start" />}
            </Card>
          )}
          {(branch || returnsFlags.length > 0) && (
            <Card title="الفروع" note={branch ? "اترك الحقلين فارغين لكل الفروع المتاحة لك." : undefined}>
              {branchPickers}
              {returnsFlags.map(flag)}
            </Card>
          )}
          {report.sales && (
            <Card title="مصدر المبيعات" note="مبيعات نقطة البيع هي الفواتير التي أصدرتها شاشة نقطة البيع ومردوداتها.">
              <div role="radiogroup" aria-label="مصدر المبيعات" className="flex flex-wrap gap-4">
                {([["all", "الكل"], ["sale", "المبيعات العادية"], ["pos", "نقطة البيع"]] as const).map(([value, label]) => (
                  <label key={value} className="inline-flex cursor-pointer items-center gap-1.5"><input type="radio" name={`source-${report.id}`} checked={source === value} onChange={() => setSource(value)} /> {label}</label>
                ))}
              </div>
            </Card>
          )}
          {hasFilter && (
            <Card title="التصفية">
              {report.party && picker(partyLabel, partyId, parties, setPartyId, report.pick !== "party")}
              {report.sales && picker("المستخدم / مندوب البيع", userId, lists?.users, setUserId, true)}
              {report.product && picker("الصنف", productId, lists?.products, setProductId, false)}
              {report.account && picker("الحساب", accountId, lists?.accounts, setAccountId, false)}
              {report.minAmount && <label className="flex items-center gap-2"><span className="w-28 shrink-0">أقل رصيد</span><input type="number" min={0} className={`${FIELD} w-40`} value={minAmount} onChange={(e) => setMinAmount(e.target.value)} /></label>}
            </Card>
          )}
          {(report.unposted !== false || statusDisplay) && (
            <Card title="المراجعة المحاسبية" note={report.unposted !== false ? UNPOSTED_HINT : undefined}>
              {report.unposted !== false && <UnpostedCheckbox checked={filters.includeUnposted} onChange={(includeUnposted) => setFilters({ includeUnposted })} />}
              {statusDisplay && report.display && select("حالة الترحيل", display, report.display, setDisplay)}
            </Card>
          )}
          {hasView && (
            <Card title={report.groupBy && report.id !== "purchase-reconciliation" ? "التجميع والعرض" : "العرض"}>
              {report.display && !statusDisplay && select(displayLabel, display, report.display, setDisplay)}
              {report.groupBy && select(report.id === "purchase-reconciliation" ? "التفصيل" : report.id === "purchase-report" ? "العرض حسب" : "تجميع حسب", groupBy, report.groupBy, setGroupBy)}
              {level6}
              {report.sort && select("فرز حسب", sortBy, report.sort, setSortBy)}
              {report.sort && <label className="inline-flex cursor-pointer items-center gap-1.5"><input type="checkbox" checked={sortDesc} onChange={(e) => setSortDesc(e.target.checked)} /> ترتيب تنازلي</label>}
              {otherFlags.map(flag)}
            </Card>
          )}
        </div>
        {!ready && <p className="text-amber-800">{report.pick === "party" ? `اختر ${partyLabel} أولًا.` : report.pick === "product" ? "اختر الصنف أولًا." : "اختر الحساب أولًا."}</p>}
        <div className="flex gap-2">
          <button type="button" onClick={run} disabled={!ready} className="rounded border border-sky-700 bg-sky-700 px-6 py-1.5 font-semibold text-white hover:bg-sky-800 disabled:opacity-50">تشغيل (F5)</button>
        </div>
      </div>
    );
  }

  return (
    <div ref={box} className="flex h-full flex-col gap-3 overflow-auto p-3 text-xs" dir="rtl" style={{ fontFamily: "'Cairo', Tahoma, Arial, sans-serif" }}>
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => setView("filters")} className="rounded border border-border bg-background px-3 py-1 font-semibold hover:bg-muted">‹ تعديل الضوابط</button>
        <h1 className="text-sm font-bold text-slate-800">{report.title}</h1>
      </div>
      <ReportFilters value={filters} onChange={setFilters} period={period} branch={false} unposted={report.unposted !== false}
        onRun={run} onPrint={data?.rows.length ? print : undefined} busy={isFetching}>
        {branch && <span className="inline-flex flex-wrap items-center gap-3">{branchPickers}</span>}
        {report.party && picker(partyLabel, partyId, parties, setPartyId, report.pick !== "party")}
        {report.sales && select("مصدر المبيعات", source, [{ value: "all", label: "الكل" }, { value: "sale", label: "المبيعات العادية" }, { value: "pos", label: "نقطة البيع" }], (v) => setSource(v as typeof source))}
        {report.sales && picker("المستخدم / مندوب البيع", userId, lists?.users, setUserId, true)}
        {report.product && picker("الصنف", productId, lists?.products, setProductId, false)}
        {report.account && picker("الحساب", accountId, lists?.accounts, setAccountId, false)}
        {report.groupBy && select(report.id === "purchase-reconciliation" ? "التفصيل" : "تجميع حسب", groupBy, report.groupBy, setGroupBy)}
        {report.display && select(statusDisplay ? "حالة الترحيل" : displayLabel, display, report.display, setDisplay)}
        {report.sort && select("فرز حسب", sortBy, report.sort, setSortBy)}
        {report.sort && <label className="inline-flex cursor-pointer items-center gap-1.5"><input type="checkbox" checked={sortDesc} onChange={(e) => setSortDesc(e.target.checked)} /> تنازلي</label>}
        {level6}
        {report.minAmount && <label className="inline-flex items-center gap-1.5">أقل رصيد <input type="number" min={0} className={`${FIELD} w-28`} value={minAmount} onChange={(e) => setMinAmount(e.target.value)} /></label>}
        {report.flags?.map(flag)}
      </ReportFilters>

      {error && <p role="alert" className="text-red-700">{error.message}</p>}
      {!data && !error && <p className="text-slate-500">جاري التحميل...</p>}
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

