import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BarChart3 } from "lucide-react";
import { trpc } from "@/shared/lib/trpc";
import { printOut } from "@/shared/lib/print/directPrint";
import { useBranding } from "@/core/contexts/BrandingContext";
import { pageWidthPx, reportHtml, type ReportColumn, type ReportFont, type ReportLook } from "./reportDocument";

/**
 * A report shown as printed pages, as Aswaq's preview: a bar of filters over
 * the pages (a change there runs the report again), the pages scrolling in a
 * light area as high as the tab, and the command bar at the bottom. Every
 * report screen draws its result through this one view.
 */

export type ReportData = {
  columns: ReportColumn[];
  rows: Array<Record<string, unknown>>;
  total?: Record<string, unknown>;
  notes?: string[];
};

export const BAR_CONTROL = "h-8 w-full rounded-md border border-input bg-background px-2 text-[12.5px]";

/** A field of the filter bar: its label above it. */
export const BarField = ({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) => (
  <label className={`flex flex-col gap-0.5 ${wide ? "min-w-[220px]" : "min-w-[150px]"}`}>
    <span className="text-[11px] font-semibold text-muted-foreground">{label}</span>
    {children}
  </label>
);

/** A tick of the filter bar. */
export const BarTick = ({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) => (
  <label title={hint} className="inline-flex cursor-pointer items-center gap-2 text-[12.5px]">
    <input type="checkbox" className="h-4 w-4" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {label}
  </label>
);

/** A choice of the filter bar. */
export function BarSelect<T extends string | number>({ label, value, options, onChange, wide }: { label: string; value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void; wide?: boolean }) {
  return (
    <BarField label={label} wide={wide}>
      <select aria-label={label} className={BAR_CONTROL} value={String(value)} onChange={(e) => { const hit = options.find((o) => String(o.value) === e.target.value); if (hit) onChange(hit.value); }}>
        {options.map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
      </select>
    </BarField>
  );
}

type Props = {
  title: string;
  /** The result; nothing yet while it loads. */
  data?: ReportData | null;
  /** The choices printed at the top of every page: label and value. */
  options?: Array<[string, string]>;
  from?: string;
  to?: string;
  subtitle?: string;
  footer?: string;
  look?: ReportLook;
  font?: ReportFont;
  mono?: boolean;
  /** The fields and ticks of the filter bar. */
  filters?: ReactNode;
  busy?: boolean;
  error?: string | null;
  /** Shown in the pages' place before the report runs. */
  placeholder?: string;
  /** «ضوابط التقرير»: the filter window, where the report has one. */
  onOpenFilters?: () => void;
  onRefresh?: () => void;
  /** A click on a row of the pages (the account's statement, the document…). */
  onRowClick?: (row: Record<string, unknown>, column?: string) => void;
  /** More commands for the bottom bar. */
  commands?: ReactNode;
  /** A window opened over the report (a statement, a letter…). */
  children?: ReactNode;
};

const BAR = "rounded-md border border-border bg-background px-3 py-1.5 text-xs font-semibold text-foreground shadow-sm hover:bg-primary/5 disabled:opacity-40";

export function ReportPagesView({ title, data, options, from, to, subtitle, footer, look = "elegant", font = "normal", mono = false, filters, busy, error, placeholder, onOpenFilters, onRefresh, onRowClick, commands, children }: Props) {
  const { data: org } = trpc.orgs.currentOrg.useQuery();
  const { data: me } = trpc.auth.me.useQuery();
  // The pages are drawn in the look the organization chose.
  const { settings: { primary_color: primary, background_color: tint } } = useBranding();
  const box = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [boxHeight, setBoxHeight] = useState<number>();
  const [paneWidth, setPaneWidth] = useState(0);
  const [zoomChoice, setZoom] = useState(0);
  const [page, setPage] = useState(1);

  // The screen as high as the tab area: the outermost scrolling box around it (the screens' area), less the
  // padding of it and of every box in between (a module's own page wrapper).
  useEffect(() => {
    const chain: HTMLElement[] = [];
    let area: HTMLElement | null = null;
    for (let el = box.current?.parentElement ?? null; el && el.tagName !== "MAIN"; el = el.parentElement) {
      chain.push(el);
      if (/(auto|scroll)/.test(getComputedStyle(el).overflowY)) area = el;
    }
    if (!area) return;
    const host = area;
    const inside = chain.slice(0, chain.indexOf(host) + 1);
    const pad = (el: HTMLElement) => { const cs = getComputedStyle(el); return parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom); };
    const fit = () => setBoxHeight(host.clientHeight - inside.reduce((sum, el) => sum + pad(el), 0));
    fit(); const watch = new ResizeObserver(fit); watch.observe(host); return () => watch.disconnect();
  }, []);
  useEffect(() => {
    const el = pane.current; if (!el) return;
    const watch = new ResizeObserver(() => setPaneWidth(el.clientWidth));
    watch.observe(el); return () => watch.disconnect();
  }, []);

  const company = org?.name ?? "";
  const user = me?.name ?? undefined;
  const zoom = zoomChoice || (data && paneWidth ? Math.max(0.4, Math.min(1, Math.floor(((paneWidth - 48) / pageWidthPx(data.columns, data.rows, font)) * 100) / 100)) : 1);
  const optionsKey = JSON.stringify(options ?? []);
  const input = (z?: number) => data ? reportHtml({
    company, title, subtitle: subtitle?.trim() || undefined, footer: footer?.trim() || undefined, user, from, to,
    options, columns: data.columns, rows: data.rows, total: data.total, notes: data.notes, look, font, mono, theme: { primary, tint }, clickable: !!onRowClick,
  }, z) : null;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const doc = useMemo(() => input(zoom), [data, company, title, subtitle, footer, user, from, to, optionsKey, look, font, mono, primary, tint, zoom, !!onRowClick]);
  const printPages = () => { const plain = input(); if (plain) void printOut({ html: plain.html, kind: "accounts", name: title.slice(0, 200) }); };
  const goPage = (n: number) => { const target = Math.min(Math.max(1, n), doc?.pages ?? 1); setPage(target); frame.current?.contentDocument?.getElementById(`p${target}`)?.scrollIntoView(); };
  const rowClick = useRef(onRowClick); rowClick.current = onRowClick;
  const rows = useRef(data?.rows); rows.current = data?.rows;
  const columns = useRef(data?.columns); columns.current = data?.columns;
  // The space round the pages in the colour of the program's fields (its theme), as the user chose.
  const backdrop = () => { for (const field of Array.from(box.current?.querySelectorAll("select, input") ?? [])) { const c = getComputedStyle(field).backgroundColor; if (c && !/rgba\(.*, 0\)$|transparent/.test(c)) return c; } return ""; };
  const [paneColor, setPaneColor] = useState("");
  const onLoad = () => {
    setPage(1);
    const d = frame.current?.contentDocument; if (!d) return;
    const color = backdrop(); if (color) { d.documentElement.style.background = color; setPaneColor(color); }
    d.addEventListener("click", (e) => {
      const td = (e.target as HTMLElement).closest("td");
      const tr = td?.closest("tr[data-i]");
      const row = tr ? rows.current?.[Number(tr.getAttribute("data-i"))] : undefined;
      if (row && rowClick.current) rowClick.current(row, td ? columns.current?.[(td as HTMLTableCellElement).cellIndex]?.key : undefined);
    });
    // The page shown follows the scroll.
    const view = frame.current?.contentWindow;
    view?.addEventListener("scroll", () => {
      const sections = Array.from(d.querySelectorAll<HTMLElement>("section.page"));
      const mid = (view.innerHeight || 0) / 2;
      const at = sections.findIndex((s) => s.getBoundingClientRect().bottom > mid);
      if (at >= 0) setPage(at + 1);
    });
  };

  return (
    <div ref={box} className="flex min-h-0 flex-col text-xs" dir="rtl" style={{ height: boxHeight ?? "100%", fontFamily: "'Cairo', Tahoma, Arial, sans-serif" }}>
      {filters && <div className="flex shrink-0 flex-wrap items-end gap-x-3 gap-y-2 border-b bg-card px-3 py-2 shadow-sm">
        <div className="ml-2 flex items-center gap-2 self-center"><div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary"><BarChart3 className="h-4 w-4" /></div><b className="text-[13px]">{title}</b></div>
        {filters}
        {busy && <span className="self-center text-[11px] text-muted-foreground">جارٍ التحديث...</span>}
      </div>}
      <div ref={pane} className="relative min-h-0 flex-1 bg-muted/40" style={{ minHeight: 240, ...(paneColor ? { background: paneColor } : {}) }}>
        {doc && <iframe ref={frame} title={title} srcDoc={doc.html} className="block h-full w-full border-0" onLoad={onLoad} />}
        {!doc && !error && <p className="absolute inset-x-0 top-10 text-center text-sm text-muted-foreground">{placeholder ?? "جاري تجهيز التقرير..."}</p>}
        {error && <p role="alert" className="absolute inset-x-0 top-10 mx-auto w-fit rounded bg-white px-4 py-2 text-red-700">{error}</p>}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t bg-card px-3 py-1.5">
        {onOpenFilters && <button type="button" className={BAR} onClick={onOpenFilters}>ضوابط التقرير</button>}
        <button type="button" className={BAR} disabled={!doc} onClick={printPages}>طباعة</button>
        {onRefresh && <button type="button" className={BAR} disabled={!doc} onClick={onRefresh}>تحديث (F5)</button>}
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
        {onRowClick && <span className="text-[11px] text-muted-foreground">اضغط على السطر لفتح تفاصيله</span>}
        {commands}
      </div>
      {children}
    </div>
  );
}
