import { useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react";
import { trpc } from "@/shared/lib/trpc";
import { useReportFilters, UNPOSTED_HINT, UNPOSTED_LABEL } from "@/shared/components/ReportFilters";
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
  const [letterKey, setLetterKey] = useState("");
  const frame = useRef<HTMLIFrameElement>(null);
  const { data: org } = trpc.orgs.currentOrg.useQuery();
  const { data: me } = trpc.auth.me.useQuery();
  const box = useRef<HTMLDivElement>(null);
  // The screen as high as the tab area it sits in (the scrolling box around the screens), less its padding.
  const [boxHeight, setBoxHeight] = useState<number>();
  useEffect(() => {
    let host = box.current?.parentElement ?? null;
    while (host && !/(auto|scroll)/.test(getComputedStyle(host).overflowY)) host = host.parentElement;
    if (!host) return;
    const area = host;
    const fit = () => { const cs = getComputedStyle(area); setBoxHeight(area.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)); };
    fit(); const watch = new ResizeObserver(fit); watch.observe(area); return () => watch.disconnect();
  }, []);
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


  // ─── The filter window, laid out as Aswaq's report dialog: a label beside each field, two to a row ───
  const row = (label: string, control: ReactNode, key?: string) => (
    <label key={key ?? label} className="flex items-center gap-2"><span className="w-28 shrink-0 text-[12.5px]">{label}</span><span className="min-w-0 flex-1">{control}</span></label>
  );
  /** A choice in the filter window (its print options). */
  const aSelect = (label: string, value: string | undefined, options: Option[], onChange: (v: string) => void) => row(label,
    <select aria-label={label} className={CONTROL} value={value ?? ""} onChange={(e) => onChange(e.target.value)}>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>);
  const tick = (key: string, label: string, checked: boolean, onChange: (v: boolean) => void, hint?: string) => (
    <label key={key} title={hint} className="inline-flex cursor-pointer items-center gap-2 text-[12.5px]"><input type="checkbox" className="h-4 w-4" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {label}</label>
  );
  const flagTick = (f: Option) => { const inv = inverted(f.value); const on = flags.includes(f.value);
    return tick(f.value, f.label, inv ? !on : on, (v) => { const set = inv ? !v : v; setFlags(set ? [...flags.filter((x) => x !== f.value), f.value] : flags.filter((x) => x !== f.value)); }); };
  const statusDisplay = report.id === "sales-documents";
  const displayLabel = report.id === "balance-confirmation" ? "الأطراف" : report.id === "delivery-gaps" ? "نوع الفرق" : statusDisplay ? "حالة الترحيل" : "العرض";
  const SOURCES: Option[] = [{ value: "all", label: "الكل" }, { value: "sale", label: "المبيعات العادية" }, { value: "pos", label: "نقطة البيع" }];
  const LEVELS: Option[] = [{ value: "", label: "كل المستويات" }, ...["الأول", "الثاني", "الثالث", "الرابع", "الخامس", "السادس"].map((n, i) => ({ value: String(i + 1), label: `المستوى ${n}` }))];
  // The fields, in Aswaq's order: dates, branch, the report's filters, then the sorts — drawn in the filter window
  // (a label beside each) and again in the bar over the result (a label above), so a filter changes there too.
  const buildFields = (row: (label: string, control: ReactNode, key?: string) => ReactNode, CONTROL: string): ReactNode[] => {
  const aSelect = (label: string, value: string | undefined, options: Option[], onChange: (v: string) => void) => row(label,
    <select aria-label={label} className={CONTROL} value={value ?? ""} onChange={(e) => onChange(e.target.value)}>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>);
  const aPicker = (label: string, value: number | null, items: Array<{ id: number; code?: string; name: string }> | undefined, onChange: (id: number | null) => void, optional: boolean, empty?: string) => row(label,
    <select aria-label={label} className={CONTROL} value={value ?? ""} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">{empty ?? (optional ? "الكل" : `اختر ${label}`)}</option>
      {(items ?? []).map((p) => <option key={p.id} value={p.id}>{p.code ? `${p.code} - ` : ""}{p.name}</option>)}
    </select>);
  return [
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
  };
  const fields = buildFields(row, CONTROL);
  // The bar over the result: compact, a label above each field.
  const barCell = (label: string, control: ReactNode, key?: string) => (
    <label key={key ?? label} className="flex min-w-[150px] flex-col gap-0.5"><span className="text-[11px] font-semibold text-muted-foreground">{label}</span>{control}</label>
  );
  const barFields = buildFields(barCell, "h-8 w-full rounded-md border border-input bg-background px-2 text-[12.5px]");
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
  const zoom = zoomChoice || (data && paneWidth ? Math.max(0.4, Math.min(1, Math.floor(((paneWidth - 48) / pageWidthPx(data.columns, data.rows, font)) * 100) / 100)) : 1);
  const yes = (on: boolean) => (on ? "نعم" : "لا");
  const optionOf = (list: Option[] | undefined, value: string | undefined) => list?.find((o) => o.value === value)?.label ?? "";
  const options: Array<[string, string]> = [
    ...(period === "range" ? [["من تاريخ", filters.fromDate || "البداية"] as [string, string]] : []),
    ...(period !== "none" ? [[period === "range" ? "إلى تاريخ" : "حتى تاريخ", filters.toDate || "اليوم"] as [string, string]] : []),
    ...(branch ? [["الفرع", branchText ?? ""] as [string, string]] : []),
    ...(report.party ? [[partyLabel, parties?.find((p) => p.id === partyId)?.name ?? "الكل"] as [string, string]] : []),
    ...(report.sales ? [["مندوب مبيعات", lists?.users.find((u) => u.id === userId)?.name ?? "الكل"] as [string, string], ["مصدر المبيعات", optionOf(SOURCES, source)] as [string, string]] : []),
    ...(report.product ? [["الصنف", lists?.products.find((p) => p.id === productId)?.name ?? ""] as [string, string]] : []),
    ...(report.account ? [["الحساب", lists?.accounts.find((a) => a.id === accountId)?.name ?? ""] as [string, string]] : []),
    ...(report.minAmount && Number(minAmount) > 0 ? [["أقل رصيد", minAmount] as [string, string]] : []),
    ...(report.display ? [[displayLabel, optionOf(report.display, display)] as [string, string]] : []),
    ...(report.groupBy ? [[report.id === "purchase-reconciliation" ? "التفصيل" : "الفرز الأول", optionOf(report.groupBy, groupBy)] as [string, string]] : []),
    ...(report.sort ? [[report.groupBy ? "الفرز الثاني" : "الفرز", `${optionOf(report.sort, sortBy)}${sortDesc ? " (تنازلي)" : ""}`] as [string, string]] : []),
    ...(report.level ? [["مستوى الحسابات", optionOf(LEVELS, level ? String(level) : "")] as [string, string]] : []),
    ...(report.unposted !== false ? [[UNPOSTED_LABEL, yes(filters.includeUnposted)] as [string, string]] : []),
    ...(report.flags ?? []).map((f): [string, string] => [f.label, yes(inverted(f.value) ? !flags.includes(f.value) : flags.includes(f.value))]),
  ];
  const doc = useMemo(() => data ? reportHtml({
    company, title: report.title, subtitle: subtitle.trim() || undefined, footer: footer.trim() || undefined, user: me?.name ?? undefined,
    from: period === "range" ? filters.fromDate || undefined : undefined, to: period !== "none" ? filters.toDate || undefined : undefined,
    summary: docSummary, options, columns: data.columns, rows: data.rows, total: data.total, notes: data.notes, look, font, mono,
  }, zoom) : null, [data, company, report.title, subtitle, footer, me?.name, period, filters.fromDate, filters.toDate, docSummary, JSON.stringify(options), look, font, mono, zoom]);
  const printPages = () => { if (!doc) return; const plain = reportHtml({ company, title: report.title, subtitle: subtitle.trim() || undefined, footer: footer.trim() || undefined, user: me?.name ?? undefined, from: period === "range" ? filters.fromDate || undefined : undefined, to: period !== "none" ? filters.toDate || undefined : undefined, summary: docSummary, options, columns: data!.columns, rows: data!.rows, total: data!.total, notes: data!.notes, look, font, mono }); void printOut({ html: plain.html, kind: "accounts", name: report.title.slice(0, 200) }); };
  const goPage = (n: number) => { const target = Math.min(Math.max(1, n), doc?.pages ?? 1); setPage(target); frame.current?.contentDocument?.getElementById(`p${target}`)?.scrollIntoView(); };
  const BAR = "rounded-md border border-border bg-background px-3 py-1.5 text-xs font-semibold text-foreground shadow-sm hover:bg-primary/5 disabled:opacity-40";

  // Parties with a balance, for «خطاب مصادقة» (مصادقة وتأكيد الأرصدة).
  const letterParties = (data?.rows ?? []).filter((r) => typeof r._party === "string").map((r) => ({ key: String(r._party), name: String(r.name ?? r.code ?? r._party) }));

  return (
    <div ref={box} className="flex min-h-0 flex-col text-xs" dir="rtl" style={{ height: boxHeight ?? "100%", fontFamily: "'Cairo', Tahoma, Arial, sans-serif" }}>
      {filterWindow}
      {/* The filters over the result: changed here, the report runs again at once. */}
      {ran && <div className="flex shrink-0 flex-wrap items-end gap-x-3 gap-y-2 border-b bg-card px-3 py-2 shadow-sm">
        <div className="ml-2 flex items-center gap-2 self-center"><div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary"><BarChart3 className="h-4 w-4" /></div><b className="text-[13px]">{report.title}</b></div>
        {barFields}
        {ticks.length > 0 && <div className="flex flex-wrap items-center gap-x-4 gap-y-1 self-center">{ticks}</div>}
        {isFetching && <span className="self-center text-[11px] text-muted-foreground">جارٍ التحديث...</span>}
      </div>}
      {/* The viewer: a light area as high as the screen allows, the pages scrolling inside it. */}
      <div ref={pane} className="relative min-h-0 flex-1 bg-muted/40" style={{ minHeight: 240 }}>
        {doc && <iframe ref={frame} title={report.title} srcDoc={doc.html} className="block h-full w-full border-0" onLoad={() => setPage(1)} />}
        {!ran && <p className="absolute inset-x-0 top-10 text-center text-sm text-muted-foreground">اختر ضوابط التقرير ثم اضغط «تشغيل (F5)».</p>}
        {ran && error && <p role="alert" className="absolute inset-x-0 top-10 mx-auto w-fit rounded bg-white px-4 py-2 text-red-700">{error.message}</p>}
        {ran && ready && !data && !error && <p className="absolute inset-x-0 top-10 text-center text-sm text-muted-foreground">جاري تجهيز التقرير...</p>}
      </div>
      {/* The preview's command bar, kept at the bottom of the screen as in Aswaq's. */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t bg-card px-3 py-1.5">
        <button type="button" className={BAR} onClick={() => setOpen(true)}>ضوابط التقرير</button>
        <button type="button" className={BAR} disabled={!data} onClick={printPages}>طباعة</button>
        <button type="button" className={BAR} disabled={!data} onClick={() => void refetch()}>تحديث (F5)</button>
        <span className="mx-2 h-5 border-r" />
        <button type="button" className={BAR} disabled={!doc || page <= 1} onClick={() => goPage(1)} aria-label="الصفحة الأولى">⏮</button>
        <button type="button" className={BAR} disabled={!doc || page <= 1} onClick={() => goPage(page - 1)} aria-label="الصفحة السابقة">◀</button>
        <span>صفحة {doc ? page : 0} من {doc?.pages ?? 0}</span>
        <button type="button" className={BAR} disabled={!doc || page >= (doc?.pages ?? 1)} onClick={() => goPage(page + 1)} aria-label="الصفحة التالية">▶</button>
        <button type="button" className={BAR} disabled={!doc || page >= (doc?.pages ?? 1)} onClick={() => goPage(doc?.pages ?? 1)} aria-label="الصفحة الأخيرة">⏭</button>
        <select aria-label="التكبير" className="h-7 rounded border border-border bg-background px-2" value={zoomChoice} onChange={(e) => setZoom(Number(e.target.value))}>
          <option value={0}>الحجم الطبيعي</option>
          {[0.5, 0.75, 1, 1.25, 1.5].map((z) => <option key={z} value={z}>{Math.round(z * 100)}%</option>)}
        </select>
        {letterParties.length > 0 && <>
          <span className="mx-2 h-5 border-r" />
          <select aria-label="الطرف" className="h-7 max-w-56 rounded border border-border bg-background px-2" value={letterKey} onChange={(e) => setLetterKey(e.target.value)}>
            <option value="">اختر الطرف</option>
            {letterParties.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}
          </select>
          <button type="button" className={BAR} disabled={!letterKey} onClick={() => { const [kind, id] = letterKey.split(":"); setLetter({ kind: kind as "customer" | "supplier", id: Number(id) }); }}>خطاب مصادقة</button>
        </>}
      </div>
      {letter && <DocumentPrintWindow doc={{ kind: letter.kind, id: letter.id, ...(filters.toDate ? { toDate: filters.toDate } : {}) }} onClose={() => setLetter(null)} />}
    </div>
  );
}

/** One screen component per report, by its menu path, for the page map. */
export const REPORT_CENTER_PAGES: Record<string, ComponentType> = Object.fromEntries(REPORTS.map((report) => {
  const Page = () => <ReportScreen report={report} />;
  Page.displayName = `Report(${report.id})`;
  return [report.path, Page];
}));

