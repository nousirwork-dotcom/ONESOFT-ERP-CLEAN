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
import { printOut } from "@/shared/lib/print/directPrint";
import { pageWidthPx, reportHtml, type ReportFont, type ReportLook } from "./reportDocument";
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
  // Aswaq's print options: a subtitle and a footer line, the look, the font size, no colours.
  const [subtitle, setSubtitle] = useState("");
  const [footer, setFooter] = useState("");
  const [look, setLook] = useState<ReportLook>("elegant");
  const [font, setFont] = useState<ReportFont>("normal");
  const [mono, setMono] = useState(false);
  // 0: «ملء العرض», the page as wide as the screen allows.
  const [zoomChoice, setZoom] = useState(0);
  const [paneWidth, setPaneWidth] = useState(0);
  const pane = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = pane.current; if (!el) return;
    const watch = new ResizeObserver(() => setPaneWidth(el.clientWidth));
    watch.observe(el); return () => watch.disconnect();
  });
  const [page, setPage] = useState(1);
  const [asTable, setAsTable] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const { data: org } = trpc.orgs.currentOrg.useQuery();
  const { data: me } = trpc.auth.me.useQuery();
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
  const run = () => { if (!ready) return; if (ran && !open) void refetch(); setRan(true); setOpen(false); setPage(1); };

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

  const hasLetters = !!data?.rows.some((r) => r._party);

  // ─── The filter window, laid out as Aswaq's report dialog: a label beside each field, two to a row ───
  const row = (label: string, control: ReactNode, key?: string) => (
    <label key={key ?? label} className="flex items-center gap-2"><span className="w-28 shrink-0 text-[12.5px]">{label}</span><span className="min-w-0 flex-1">{control}</span></label>
  );
  const aSelect = (label: string, value: string | undefined, options: Option[], onChange: (v: string) => void) => row(label,
    <select aria-label={label} className={CONTROL} value={value ?? ""} onChange={(e) => onChange(e.target.value)}>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>);
  const aPicker = (label: string, value: number | null, items: Array<{ id: number; code?: string; name: string }> | undefined, onChange: (id: number | null) => void, optional: boolean, empty?: string) => row(label,
    <select aria-label={label} className={CONTROL} value={value ?? ""} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">{empty ?? (optional ? "" : `اختر ${label}`)}</option>
      {(items ?? []).map((p) => <option key={p.id} value={p.id}>{p.code ? `${p.code} - ` : ""}{p.name}</option>)}
    </select>);
  const tick = (key: string, label: string, checked: boolean, onChange: (v: boolean) => void, hint?: string) => (
    <label key={key} title={hint} className="inline-flex cursor-pointer items-center gap-2 text-[12.5px]"><input type="checkbox" className="h-4 w-4" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {label}</label>
  );
  const flagTick = (f: Option) => { const inv = inverted(f.value); const on = flags.includes(f.value);
    return tick(f.value, f.label, inv ? !on : on, (v) => { const set = inv ? !v : v; setFlags(set ? [...flags.filter((x) => x !== f.value), f.value] : flags.filter((x) => x !== f.value)); }); };
  const statusDisplay = report.id === "sales-documents";
  const displayLabel = report.id === "balance-confirmation" ? "الأطراف" : report.id === "delivery-gaps" ? "نوع الفرق" : statusDisplay ? "حالة الترحيل" : "العرض";
  const SOURCES: Option[] = [{ value: "all", label: "الكل" }, { value: "sale", label: "المبيعات العادية" }, { value: "pos", label: "نقطة البيع" }];
  const LEVELS: Option[] = [{ value: "", label: "كل المستويات" }, ...["الأول", "الثاني", "الثالث", "الرابع", "الخامس", "السادس"].map((n, i) => ({ value: String(i + 1), label: `المستوى ${n}` }))];
  // The fields, in Aswaq's order: dates, branch, the report's filters, then the sorts.
  const fields: ReactNode[] = [
    period === "range" && row("من تاريخ", <span role="group" aria-label="من تاريخ" className="block"><DateSegmentInput value={filters.fromDate} onChange={(fromDate) => setFilters({ fromDate })} standalone className="h-8 w-full text-sm" /></span>, "from"),
    period !== "none" && row(period === "range" ? "إلى تاريخ" : "حتى تاريخ", <span role="group" aria-label="إلى تاريخ" className="block"><DateSegmentInput value={filters.toDate} onChange={(toDate) => setFilters({ toDate })} standalone className="h-8 w-full text-sm" /></span>, "to"),
    branch && aPicker("من فرع", whFrom, warehouses, setWhFrom, true),
    branch && aPicker("إلى فرع", whTo, warehouses, setWhTo, true),
    report.party && aPicker(report.pick === "party" ? partyLabel : `كود ${partyLabel}`, partyId, parties, setPartyId, report.pick !== "party"),
    report.sales && aPicker("مندوب مبيعات", userId, lists?.users, setUserId, true),
    report.sales && aSelect("مصدر المبيعات", source, SOURCES, (v) => setSource(v as typeof source)),
    report.product && aPicker("الصنف", productId, lists?.products, setProductId, false),
    report.account && aPicker("الحساب", accountId, lists?.accounts, setAccountId, false),
    report.minAmount && row("أقل رصيد", <input type="number" min={0} className={CONTROL} value={minAmount} onChange={(e) => setMinAmount(e.target.value)} />, "min"),
    report.display && aSelect(displayLabel, display, report.display, setDisplay),
    report.groupBy && aSelect(report.id === "purchase-reconciliation" ? "التفصيل" : "الفرز الأول", groupBy, report.groupBy, setGroupBy),
    report.sort && aSelect(report.groupBy ? "الفرز الثاني" : "الفرز", sortBy, report.sort, setSortBy),
    report.level && aSelect("مستوى الحسابات", level ? String(level) : "", LEVELS, (v) => setLevel(v ? Number(v) : null)),
  ].filter(Boolean);
  const ticks: ReactNode[] = [
    report.unposted !== false && tick("unposted", UNPOSTED_LABEL, filters.includeUnposted, (includeUnposted) => setFilters({ includeUnposted }), UNPOSTED_HINT),
    ...(report.flags ?? []).map(flagTick),
    report.sort && tick("desc", "ترتيب تنازلي", sortDesc, setSortDesc),
  ].filter(Boolean);
  const FIELDSET = "rounded border border-border px-3 pb-3 pt-1";
  const filterWindow = (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent dir="rtl" showCloseButton={false} className="w-[840px] max-w-[calc(100vw-32px)] overflow-hidden rounded-2xl border-border bg-card p-0 shadow-2xl" style={{ fontFamily: "'Cairo', Tahoma, Arial, sans-serif" }}>
        <div className="flex max-h-[var(--window-max-h)] flex-col">
          <DialogHeader className="shrink-0 border-b px-6 py-3 text-right">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><BarChart3 className="h-5 w-5" /></div>
                <div>
                  <DialogTitle className="text-lg">{report.title}</DialogTitle>
                  {INTROS[report.id] && <p className="mt-0.5 text-xs text-muted-foreground">{INTROS[report.id]}</p>}
                </div>
              </div>
              <Button type="button" variant="ghost" size="icon" onClick={() => setOpen(false)} aria-label="إغلاق" className="shrink-0 text-muted-foreground hover:text-foreground"><span className="text-lg leading-none">×</span></Button>
            </div>
          </DialogHeader>
          <form className="min-h-0 space-y-3 overflow-y-auto bg-muted/20 px-5 py-4" onSubmit={(e) => { e.preventDefault(); run(); }}>
            <fieldset className={FIELDSET}>
              <legend className="px-1 text-[12px] font-semibold text-primary">ضوابط التقرير</legend>
              {ticks.length > 0 && <div className="mb-2 flex flex-wrap gap-x-8 gap-y-1">{ticks}</div>}
              <div className="grid grid-cols-2 gap-x-8 gap-y-2">{fields}</div>
              {period === "range" && <div className="mt-2"><PeriodPresets from={filters.fromDate} to={filters.toDate} onPick={(fromDate, toDate) => setFilters({ fromDate, toDate })} /></div>}
            </fieldset>
            <fieldset className={FIELDSET}>
              <legend className="px-1 text-[12px] font-semibold text-primary">الطباعة</legend>
              <div className="space-y-2">
                {row("عنوان فرعي", <input className={CONTROL} value={subtitle} onChange={(e) => setSubtitle(e.target.value)} />, "subtitle")}
                {row("تذييل", <input className={CONTROL} value={footer} onChange={(e) => setFooter(e.target.value)} />, "footer")}
              </div>
            </fieldset>
            <div className={`${FIELDSET} grid grid-cols-3 items-center gap-x-6 pt-3`}>
              {aSelect("الشكل", look, [{ value: "elegant", label: "أنيق" }, { value: "plain", label: "بسيط" }], (v) => setLook(v as ReportLook))}
              {aSelect("حجم الخط", font, [{ value: "small", label: "صغير" }, { value: "normal", label: "طبيعي" }, { value: "large", label: "كبير" }], (v) => setFont(v as ReportFont))}
              {tick("mono", "بدون ألوان", mono, setMono)}
            </div>
            {!ready && <p className="text-sm text-amber-800">{report.pick === "party" ? `اختر ${partyLabel} أولًا.` : report.pick === "product" ? "اختر الصنف أولًا." : "اختر الحساب أولًا."}</p>}
            <div className="flex items-center justify-center gap-3 pt-1">
              <Button type="submit" disabled={!ready} className="min-w-32">تشغيل (F5)</Button>
              <Button type="button" variant="outline" className="min-w-32" onClick={() => setOpen(false)}>إلغاء الأمر</Button>
            </div>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  );

  // ─── The result: the report as printed pages, as Aswaq's preview ───
  const company = org?.name ?? "";
  const pickedName = report.pick === "party" ? parties?.find((p) => p.id === partyId)?.name : report.pick === "product" ? lists?.products.find((p) => p.id === productId)?.name : report.pick === "account" ? lists?.accounts.find((a) => a.id === accountId)?.name : "";
  const docSummary = [pickedName, branch ? branchText : "", report.unposted !== false ? (filters.includeUnposted ? "يشمل الحركات غير المرحلة" : "المرحّل فقط") : ""].filter(Boolean).join(" — ");
  const zoom = zoomChoice || (data && paneWidth ? Math.max(0.4, Math.min(1.25, Math.floor(((paneWidth - 48) / pageWidthPx(data.columns)) * 100) / 100)) : 1);
  const doc = useMemo(() => data ? reportHtml({
    company, title: report.title, subtitle: subtitle.trim() || undefined, footer: footer.trim() || undefined, user: me?.name ?? undefined,
    from: period === "range" ? filters.fromDate || undefined : undefined, to: period !== "none" ? filters.toDate || undefined : undefined,
    summary: docSummary, columns: data.columns, rows: data.rows, total: data.total, notes: data.notes, look, font, mono,
  }, zoom) : null, [data, company, report.title, subtitle, footer, me?.name, period, filters.fromDate, filters.toDate, docSummary, look, font, mono, zoom]);
  const printPages = () => { if (!doc) return; const plain = reportHtml({ company, title: report.title, subtitle: subtitle.trim() || undefined, footer: footer.trim() || undefined, user: me?.name ?? undefined, from: period === "range" ? filters.fromDate || undefined : undefined, to: period !== "none" ? filters.toDate || undefined : undefined, summary: docSummary, columns: data!.columns, rows: data!.rows, total: data!.total, notes: data!.notes, look, font, mono }); void printOut({ html: plain.html, kind: "accounts", name: report.title.slice(0, 200) }); };
  const goPage = (n: number) => { const target = Math.min(Math.max(1, n), doc?.pages ?? 1); setPage(target); frame.current?.contentDocument?.getElementById(`p${target}`)?.scrollIntoView(); };
  const BAR = "rounded border border-border bg-background px-3 py-1 text-xs font-semibold hover:bg-muted disabled:opacity-40";

  return (
    <div ref={box} className="flex h-full flex-col text-xs" dir="rtl" style={{ fontFamily: "'Cairo', Tahoma, Arial, sans-serif" }}>
      {filterWindow}
      {asTable ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-3">
          <ReportFilters value={filters} onChange={setFilters} period={period} branch={false} unposted={report.unposted !== false} onRun={run} busy={isFetching} />
          {error && <p role="alert" className="text-red-700">{error.message}</p>}
          {data && <ReportTable data={data} onLetter={setLetter} />}
          {data?.notes?.map((note) => <p key={note} className="text-[11px] text-slate-500">{note}</p>)}
        </div>
      ) : (
        <div ref={pane} className="relative min-h-0 flex-1" style={{ background: "#8c8c8c" }}>
          {doc && <iframe ref={frame} title={report.title} srcDoc={doc.html} className="h-full w-full border-0" />}
          {!ran && <p className="absolute inset-x-0 top-10 text-center text-sm text-white">اختر ضوابط التقرير ثم اضغط «تشغيل (F5)».</p>}
          {ran && error && <p role="alert" className="absolute inset-x-0 top-10 mx-auto w-fit rounded bg-white px-4 py-2 text-red-700">{error.message}</p>}
          {ran && ready && !data && !error && <p className="absolute inset-x-0 top-10 text-center text-sm text-white">جاري تجهيز التقرير...</p>}
        </div>
      )}
      {/* The preview's command bar, at the bottom as in Aswaq's. */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t bg-muted/30 px-3 py-1.5">
        <button type="button" className={BAR} onClick={() => setOpen(true)}>ضوابط التقرير</button>
        <button type="button" className={BAR} disabled={!data} onClick={printPages}>طباعة</button>
        <button type="button" className={BAR} disabled={!data} onClick={() => void refetch()}>تحديث (F5)</button>
        {hasLetters && <span className="text-muted-foreground">خطابات المصادقة من «عرض كجدول».</span>}
        <span className="mx-2 h-5 border-r" />
        {!asTable && <>
          <button type="button" className={BAR} disabled={!doc || page <= 1} onClick={() => goPage(1)} aria-label="الصفحة الأولى">⏮</button>
          <button type="button" className={BAR} disabled={!doc || page <= 1} onClick={() => goPage(page - 1)} aria-label="الصفحة السابقة">◀</button>
          <span>صفحة {doc ? page : 0} من {doc?.pages ?? 0}</span>
          <button type="button" className={BAR} disabled={!doc || page >= (doc?.pages ?? 1)} onClick={() => goPage(page + 1)} aria-label="الصفحة التالية">▶</button>
          <button type="button" className={BAR} disabled={!doc || page >= (doc?.pages ?? 1)} onClick={() => goPage(doc?.pages ?? 1)} aria-label="الصفحة الأخيرة">⏭</button>
          <select aria-label="التكبير" className="h-7 rounded border border-border bg-background px-2" value={zoomChoice} onChange={(e) => setZoom(Number(e.target.value))}>
            <option value={0}>ملء العرض</option>
            {[0.5, 0.75, 1, 1.25, 1.5].map((z) => <option key={z} value={z}>{Math.round(z * 100)}%</option>)}
          </select>
        </>}
        <button type="button" className={`${BAR} mr-auto`} onClick={() => setAsTable(!asTable)}>{asTable ? "عرض كصفحات" : "عرض كجدول"}</button>
      </div>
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

