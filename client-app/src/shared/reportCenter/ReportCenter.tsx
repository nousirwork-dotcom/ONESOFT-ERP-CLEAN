import { useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { trpc } from "@/shared/lib/trpc";
import ReportFilters, { useReportFilters, UnpostedCheckbox, UNPOSTED_HINT, UNPOSTED_LABEL } from "@/shared/components/ReportFilters";
import DateSegmentInput from "@/shared/components/DateSegmentInput";
import { PeriodPresets } from "@/shared/components/PeriodPresets";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { Button } from "@/core/ui/button";
import { Label } from "@/core/ui/label";
import { BarChart3 } from "lucide-react";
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

/** One section of the filter window, as those of the tax window. */
const Section = ({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) => (
  <section className="rounded-2xl border bg-muted/20 p-4">
    <div className="mb-3">
      <h3 className="text-sm font-semibold">{title}</h3>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
    <div className="grid grid-cols-2 items-start gap-4">{children}</div>
  </section>
);
const CONTROL = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

function ReportScreen({ report }: { report: Report }) {
  const [filters, setFilters] = useReportFilters();
  // First the filter screen, as the report wizards of the Odoo module; «تشغيل (F5)» opens the results.
  // The filter window opens with the screen, over it; «تشغيل (F5)» closes it and shows the results.
  const [open, setOpen] = useState(true);
  const [ran, setRan] = useState(false);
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
  const { data, error, isFetching, refetch } = trpc.reportCenter.run.useQuery(query, { enabled: ready && ran, staleTime: 0 });
  const run = () => { if (!ready) return; if (ran && !open) void refetch(); setRan(true); setOpen(false); };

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
  const field = (label: string, control: ReactNode, wide = false) => (
    <div className={`space-y-1.5 ${wide ? "col-span-2" : ""}`}><Label className="text-sm">{label}</Label>{control}</div>
  );
  const wSelect = (label: string, value: string | undefined, options: Option[], onChange: (v: string) => void) => field(label,
    <select aria-label={label} className={CONTROL} value={value ?? ""} onChange={(e) => onChange(e.target.value)}>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>);
  const wPicker = (label: string, value: number | null, items: Array<{ id: number; code?: string; name: string }> | undefined, onChange: (id: number | null) => void, optional: boolean, empty?: string) => field(label,
    <select aria-label={label} className={CONTROL} value={value ?? ""} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">{empty ?? (optional ? "الكل" : `اختر ${label}`)}</option>
      {(items ?? []).map((p) => <option key={p.id} value={p.id}>{p.code ? `${p.code} - ` : ""}{p.name}</option>)}
    </select>);
  const check = (key: string, label: string, checked: boolean, onChange: (v: boolean) => void) => (
    <label key={key} className="col-span-2 inline-flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {label}</label>
  );
  const flagCheck = (f: Option) => { const inv = inverted(f.value); const on = flags.includes(f.value);
    return check(f.value, f.label, inv ? !on : on, (v) => { const set = inv ? !v : v; setFlags(set ? [...flags.filter((x) => x !== f.value), f.value] : flags.filter((x) => x !== f.value)); }); };
  const statusDisplay = report.id === "sales-documents";
  const displayLabel = report.id === "balance-confirmation" ? "الأطراف" : report.id === "delivery-gaps" ? "نوع الفرق" : "العرض";

  const hasFilter = report.party || report.product || report.account || report.minAmount || report.sales;
  const hasView = report.groupBy || report.sort || report.level || otherFlags.length || (report.display && !statusDisplay);
  const filterWindow = (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent dir="rtl" showCloseButton={false} className="w-[760px] max-w-[calc(100vw-32px)] overflow-hidden rounded-2xl border-border bg-card p-0 shadow-2xl" style={{ fontFamily: "'Cairo', Tahoma, Arial, sans-serif" }}>
        <div className="flex max-h-[var(--window-max-h)] flex-col">
          <DialogHeader className="shrink-0 border-b px-6 py-4 text-right">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary"><BarChart3 className="h-5 w-5" /></div>
                <div>
                  <DialogTitle className="text-xl">{report.title}</DialogTitle>
                  {INTROS[report.id] && <p className="mt-1 text-xs text-muted-foreground">{INTROS[report.id]}</p>}
                </div>
              </div>
              <Button type="button" variant="ghost" size="icon" onClick={() => setOpen(false)} aria-label="إغلاق" className="shrink-0 text-muted-foreground hover:text-foreground"><span className="text-lg leading-none">×</span></Button>
            </div>
          </DialogHeader>
          <form className="min-h-0 overflow-y-auto px-6 py-5" onSubmit={(e) => { e.preventDefault(); run(); }}>
            <div className="space-y-4">
              {period !== "none" && (
                <Section title={period === "range" ? "الفترة — حسب تاريخ المستند" : "حتى تاريخ"} hint={period === "range" ? "يُحسب كل مستند بتاريخه المسجل عليه، لا بتاريخ ترحيله." : "الأرصدة والكميات كما هي في نهاية هذا اليوم."}>
                  {period === "range" && field("من تاريخ", <span role="group" aria-label="من تاريخ" className="block"><DateSegmentInput value={filters.fromDate} onChange={(fromDate) => setFilters({ fromDate })} standalone className="h-9 w-full text-sm" /></span>)}
                  {field(period === "range" ? "إلى تاريخ" : "التاريخ", <span role="group" aria-label="إلى تاريخ" className="block"><DateSegmentInput value={filters.toDate} onChange={(toDate) => setFilters({ toDate })} standalone className="h-9 w-full text-sm" /></span>)}
                  {period === "range" && <div className="col-span-2"><PeriodPresets from={filters.fromDate} to={filters.toDate} onPick={(fromDate, toDate) => setFilters({ fromDate, toDate })} /></div>}
                </Section>
              )}
              {(branch || returnsFlags.length > 0) && (
                <Section title="الفروع" hint={branch ? "اترك الحقلين فارغين لكل الفروع المتاحة لك." : undefined}>
                  {branch && wPicker("من فرع", whFrom, warehouses, setWhFrom, true, "أول فرع")}
                  {branch && wPicker("إلى فرع", whTo, warehouses, setWhTo, true, "آخر فرع")}
                  {returnsFlags.map(flagCheck)}
                </Section>
              )}
              {report.sales && (
                <Section title="مصدر المبيعات" hint="مبيعات نقطة البيع هي الفواتير التي أصدرتها شاشة نقطة البيع ومردوداتها.">
                  <div role="radiogroup" aria-label="مصدر المبيعات" className="col-span-2 flex flex-wrap gap-6 text-sm">
                    {([["all", "الكل"], ["sale", "المبيعات العادية"], ["pos", "نقطة البيع"]] as const).map(([value, label]) => (
                      <label key={value} className="inline-flex cursor-pointer items-center gap-2"><input type="radio" className="h-4 w-4" name={`source-${report.id}`} checked={source === value} onChange={() => setSource(value)} /> {label}</label>
                    ))}
                  </div>
                </Section>
              )}
              {hasFilter && (
                <Section title="التصفية" hint={report.pick ? "هذا الاختيار مطلوب لتشغيل التقرير." : undefined}>
                  {report.party && wPicker(partyLabel, partyId, parties, setPartyId, report.pick !== "party")}
                  {report.sales && wPicker("المستخدم / مندوب البيع", userId, lists?.users, setUserId, true)}
                  {report.product && wPicker("الصنف", productId, lists?.products, setProductId, false)}
                  {report.account && wPicker("الحساب", accountId, lists?.accounts, setAccountId, false)}
                  {report.minAmount && field("أقل رصيد", <input type="number" min={0} className={CONTROL} value={minAmount} onChange={(e) => setMinAmount(e.target.value)} />)}
                </Section>
              )}
              {(report.unposted !== false || statusDisplay) && (
                <Section title="المراجعة المحاسبية" hint={report.unposted !== false ? UNPOSTED_HINT : undefined}>
                  {report.unposted !== false && check("unposted", UNPOSTED_LABEL, filters.includeUnposted, (includeUnposted) => setFilters({ includeUnposted }))}
                  {statusDisplay && report.display && wSelect("حالة الترحيل", display, report.display, setDisplay)}
                </Section>
              )}
              {hasView && (
                <Section title={report.groupBy && report.id !== "purchase-reconciliation" ? "التجميع والعرض" : "العرض"}>
                  {report.display && !statusDisplay && wSelect(displayLabel, display, report.display, setDisplay)}
                  {report.groupBy && wSelect(report.id === "purchase-reconciliation" ? "التفصيل" : report.id === "purchase-report" ? "العرض حسب" : "تجميع حسب", groupBy, report.groupBy, setGroupBy)}
                  {report.level && field("مستوى الحسابات", <select aria-label="مستوى الحسابات" className={CONTROL} value={level ?? ""} onChange={(e) => setLevel(e.target.value ? Number(e.target.value) : null)}><option value="">كل المستويات</option>{["الأول", "الثاني", "الثالث", "الرابع", "الخامس", "السادس"].map((n, i) => <option key={n} value={i + 1}>{`المستوى ${n}`}</option>)}</select>)}
                  {report.sort && wSelect("فرز حسب", sortBy, report.sort, setSortBy)}
                  {report.sort && check("desc", "ترتيب تنازلي", sortDesc, setSortDesc)}
                  {otherFlags.map(flagCheck)}
                </Section>
              )}
            </div>
            {!ready && <p className="mt-4 text-sm text-amber-800">{report.pick === "party" ? `اختر ${partyLabel} أولًا.` : report.pick === "product" ? "اختر الصنف أولًا." : "اختر الحساب أولًا."}</p>}
            <div className="mt-5 flex items-center justify-start gap-2 border-t pt-4">
              <Button type="submit" disabled={!ready}>تشغيل (F5)</Button>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>إلغاء</Button>
            </div>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  );

  return (
    <div ref={box} className="flex h-full flex-col gap-3 overflow-auto p-3 text-xs" dir="rtl" style={{ fontFamily: "'Cairo', Tahoma, Arial, sans-serif" }}>
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => setOpen(true)} className="rounded border border-border bg-background px-3 py-1 font-semibold hover:bg-muted">ضوابط التقرير</button>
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

      {filterWindow}
      {!ran && <p className="text-slate-500">اختر ضوابط التقرير ثم اضغط «تشغيل (F5)».</p>}
      {error && <p role="alert" className="text-red-700">{error.message}</p>}
      {ran && ready && !data && !error && <p className="text-slate-500">جاري التحميل...</p>}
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

