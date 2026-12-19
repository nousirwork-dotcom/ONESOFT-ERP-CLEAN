import { Fragment, useEffect, useMemo, useState, type ElementType, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowDown, ArrowUp, Columns3, Download, SlidersHorizontal, FileSpreadsheet, Plus, RefreshCw, Search, Settings, Upload } from "lucide-react";
import { documentColumns, exportLinesToExcel, ITEM_COLUMNS, pickLinesFile, type LinesColumn } from "@/shared/lib/documentLinesIO";
import { PdfExporter } from "@/shared/lib/print/PdfExporter";
import { FileText } from "lucide-react";
import { DateSegmentInput } from "@/shared/components/DateSegmentInput";
import { trpc } from "@/shared/lib/trpc";

/**
 * A module's documents in one list, as Aswaq's: a tab for each type of document, opened on the one chosen
 * in the menu, with «إضافة» for a new one of that type and a double click to open one. Every module
 * (sales, purchases, stock, manufacturing, accounts) gives its rows in this one shape.
 */
export type BrowserRow = {
  id: number; type: string; number: string; date: string; party?: string | null;
  payment?: string | null; total?: number | null; paid?: number | null; remaining?: number | null;
  status: "draft" | "saved" | "posted" | "cancelled"; currency?: string | null;
  /** A state of its own (a production order's «مفتوح»…): shown in place of the posting state, in its colour. */
  statusText?: string;
  /** The branch (or warehouse) it belongs to: the list can be filtered by it. */
  branch?: string | null;
};
const escapeHtml = (text: unknown) => String(text ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
export type BrowserTab = { id: string; label: string; addLabel: string; color: string };

const STATUS: Record<BrowserRow["status"], { label: string; color: string; bg: string }> = {
  draft: { label: "مسودة", color: "#6B7280", bg: "#F3F4F6" },
  saved: { label: "غير مرحّلة", color: "#B45309", bg: "#FFFBEB" },
  posted: { label: "مرحّلة", color: "#047857", bg: "#ECFDF5" },
  cancelled: { label: "ملغاة", color: "#B91C1C", bg: "#FEF2F2" },
};

const money = (n: number | null | undefined) => (n ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const localDay = (d: Date) => d.toLocaleDateString("en-CA");
/** A date the server sent, in whatever form («2026-12-09», «2026-12-09T…», «Wed Dec 09 2026 …», a Date), as the day it names on this computer. */
export const isoDay = (value: unknown): string => {
  if (value == null || value === "") return "";
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const date = value instanceof Date ? value : new Date(text);
  return Number.isNaN(date.getTime()) ? text.slice(0, 10) : date.toLocaleDateString("en-CA");
};
/** A date in numbers, year first as asked (2026-12-19): it also sorts as it reads. */
const dayText = (iso: string) => iso.slice(0, 10);

const ROWS_PAGE = 300;

export default function DocumentsBrowser({ title, icon: Icon, partyLabel, tabs, initialTab, onTabChange, rows, loading, onRefresh, onAdd, onOpen, onImport, onImportMany, template, range, onRange, showMoney = true, amountLabel, rowActions, onPreview }: {
  title: string; icon: ElementType; partyLabel: string; tabs: BrowserTab[]; initialTab: string; onTabChange?: (tab: string) => void;
  rows: BrowserRow[]; loading?: boolean; onRefresh: () => void;
  onAdd: (type: string) => void; onOpen: (row: BrowserRow) => void;
  /** ⚙ «استيراد»: a new document of this type, its lines from the file picked. */
  onImport?: (type: string, file: File) => void;
  /** ⚙ «استيراد» into several documents at once: the sheet's rows grouped by «رقم المستند», each saved unposted. */
  onImportMany?: (type: string, file: File) => Promise<void> | void;
  /** The import template's columns and sample rows, where a list's documents are not of items (journal entries). */
  template?: { columns: LinesColumn[]; sample: Array<Record<string, unknown>> };
  range: { from: string; to: string }; onRange: (range: { from: string; to: string }) => void;
  /** The pointer is on a document: its screen may start reading it, so the press opens it at once. */
  onPreview?: (row: BrowserRow) => void;
  /** Payment columns: off for documents with no amounts paid (stock vouchers, production orders). */
  showMoney?: boolean;
  /** One amount column instead of the payment ones (an entry's debit total). */
  amountLabel?: string;
  /** Buttons at the end of each row (posting, printing) where a module keeps them in its list. */
  rowActions?: (row: BrowserRow) => ReactNode;
}) {
  const [tab, setTab] = useState(initialTab);
  // The documents of the current financial year only: earlier years are read in the reports.
  const { data: years } = trpc.fiscalPeriods.years.useQuery(undefined, { staleTime: 300_000 });
  const year = useMemo(() => { const today = localDay(new Date()); return years?.find(y => y.from <= today && today <= y.to) ?? years?.[0] ?? null; }, [years]);
  const fit = (r: { from: string; to: string }) => !year ? r : { from: r.from < year.from || r.from > year.to ? year.from : r.from, to: r.to > year.to || r.to < year.from ? year.to : r.to };
  const setRange = (r: { from: string; to: string }) => onRange(fit(r));
  useEffect(() => { if (year) { const r = fit(range); if (r.from !== range.from || r.to !== range.to) onRange(r); } }, [year, range.from, range.to]); // eslint-disable-line react-hooks/exhaustive-deps
  /** A year can hold tens of thousands of documents: the rows are drawn a page at a time as the list scrolls. */
  const [drawn, setDrawn] = useState(ROWS_PAGE);
  const [gearOpen, setGearOpen] = useState(false);
  // After a file is picked: into one document, or several.
  const [importing, setImporting] = useState<{ type: string; file: File } | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [branch, setBranch] = useState("");
  const branches = useMemo(() => [...new Set(rows.map(row => row.branch).filter((b): b is string => !!b))].sort((a, b) => a.localeCompare(b, "ar")), [rows]);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<{ key: keyof BrowserRow; up: boolean }>({ key: "date", up: false });
  // A heading's menu, as Odoo's: sort up or down, or group the list by a column (with each group's count and total).
  const [menuFor, setMenuFor] = useState<keyof BrowserRow | null>(null);
  const [groupBy, setGroupBy] = useState<"" | "branch" | "status" | "party" | "date">("");
  // Grouped: each group's documents with its total under them, or the totals alone (a group opens on a press).
  const [groupView, setGroupView] = useState<"details" | "totals">("details");
  const [openGroups, setOpenGroups] = useState<string[]>([]);
  // The columns' order and which are shown: changed in the columns menu for now, kept as this list's default when
  // asked («ضبط كوضع افتراضي»), on this device. Lists saved before kept only the hidden ones.
  const layoutKey = `documents-list.columns.${title}`;
  const savedLayout = (): { order: string[]; hidden: string[] } => {
    try { const v = JSON.parse(localStorage.getItem(layoutKey) ?? "null"); if (v && Array.isArray(v.order)) return v; } catch { /* none kept */ }
    try { return { order: [], hidden: JSON.parse(localStorage.getItem(`documents-list.hidden.${title}`) ?? "[]") }; } catch { return { order: [], hidden: [] }; }
  };
  const [layout, setLayout] = useState(savedLayout);
  const hidden = layout.hidden;
  // Opened at the page level, under its button: a short list would cut it off inside the table.
  const [colsAt, setColsAt] = useState<{ top: number; left: number } | null>(null);
  const colsOpen = !!colsAt;
  const setColsOpen = (open: boolean) => { if (!open) setColsAt(null); };
  const vis = (key: string) => !hidden.includes(key);
  const toggleColumn = (key: string) => setLayout(l => ({ ...l, hidden: l.hidden.includes(key) ? l.hidden.filter(k => k !== key) : [...l.hidden, key] }));
  const [layoutSaved, setLayoutSaved] = useState(false);
  const current = tabs.find(t => t.id === tab) ?? tabs[0];

  const counts = useMemo(() => rows.reduce<Record<string, number>>((acc, row) => { acc[row.type] = (acc[row.type] ?? 0) + 1; return acc; }, {}), [rows]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows
      .filter(row => row.type === current.id)
      .filter(row => !branch || row.branch === branch)
      .filter(row => !q || row.number.toLowerCase().includes(q) || String(row.party ?? "").toLowerCase().includes(q))
      .sort((a, b) => {
        const x = a[sort.key], y = b[sort.key];
        const order = typeof x === "number" && typeof y === "number" ? x - y : String(x ?? "").localeCompare(String(y ?? ""), "ar", { numeric: true });
        return sort.up ? order : -order;
      });
  }, [rows, current.id, search, sort, branch]);
  useEffect(() => setDrawn(ROWS_PAGE), [shown]);
  /** The list as it is shown, as a page to print or keep as PDF (the print dialog's «حفظ كـ PDF»). */
  const exportPdf = () => {
    const cols: Array<[string, (row: BrowserRow) => string, boolean?]> = shownCols.map(c => [c.label, c.text, !!c.money]);
    const sums: Record<string, number> = { "الإجمالي": totals.total, "المدفوع": totals.paid, "المتبقي": totals.remaining, [amountLabel ?? ""]: totals.total };
    const html = `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>${escapeHtml(current.label)} ${range.from} - ${range.to}</title>
<style>@page{size:A4 landscape;margin:12mm}body{font-family:Tahoma,Arial,sans-serif;font-size:11px;color:#111}h1{font-size:16px;margin:0 0 2px}p{margin:0 0 8px;color:#555}
table{width:100%;border-collapse:collapse}th,td{border:1px solid #bbb;padding:4px 6px;text-align:right}th{background:#eef2f6}td.n{text-align:left;direction:ltr}tfoot td{font-weight:bold;background:#f5f5f5}</style></head><body>
<h1>${escapeHtml(title)} — ${escapeHtml(current.label)}</h1><p>من ${dayText(range.from)} إلى ${dayText(range.to)}${branch ? ` — الفرع: ${escapeHtml(branch)}` : ""} — ${shown.length} مستند</p>
<table><thead><tr>${cols.map(c => `<th>${escapeHtml(c[0])}</th>`).join("")}</tr></thead><tbody>
${shown.map(r => `<tr>${cols.map(c => `<td${c[2] ? ' class="n"' : ""}>${escapeHtml(c[1](r))}</td>`).join("")}</tr>`).join("")}</tbody>
${cols.some(c => c[2]) ? `<tfoot><tr><td colspan="${cols.findIndex(c => c[2])}">الإجمالي</td>${cols.filter(c => c[2]).map(c => `<td class="n">${money(sums[c[0]])}</td>`).join("")}${cols.length - cols.findIndex(c => c[2]) - cols.filter(c => c[2]).length > 0 ? `<td colspan="${cols.length - cols.findIndex(c => c[2]) - cols.filter(c => c[2]).length}"></td>` : ""}</tr></tfoot>` : ""}
</table></body></html>`;
    PdfExporter.print(html);
  };
  const totals = shown.reduce((acc, row) => ({ total: acc.total + (row.total ?? 0), paid: acc.paid + (row.paid ?? 0), remaining: acc.remaining + (row.remaining ?? 0) }), { total: 0, paid: 0, remaining: 0 });

  const period = (which: "today" | "month" | "last" | "year") => {
    const now = new Date();
    const at = { today: [now, now], month: [new Date(now.getFullYear(), now.getMonth(), 1), now], last: [new Date(now.getFullYear(), now.getMonth() - 1, 1), new Date(now.getFullYear(), now.getMonth(), 0)], year: [new Date(now.getFullYear(), 0, 1), now] }[which];
    // «العام»: the financial year the database is set to, not the calendar's.
    if (which === "year" && year) { setRange({ from: year.from, to: localDay(now) < year.to ? localDay(now) : year.to }); return; }
    setRange({ from: localDay(at[0]), to: localDay(at[1]) });
  };
  const GROUPS: Array<["branch" | "status" | "party" | "date", string]> = [
    ...(branches.length ? [["branch", "الفرع"] as ["branch", string]] : []), ["status", "الحالة"], ["party", partyLabel], ["date", "التاريخ"],
  ];
  const head = (key: keyof BrowserRow, label: string, align: "right" | "left" | "center" = "right") => (
    <th scope="col" aria-sort={sort.key === key ? (sort.up ? "ascending" : "descending") : "none"} className="relative px-3 py-2 font-semibold text-slate-600" style={{ textAlign: align }}>
      <button type="button" aria-haspopup="menu" aria-expanded={menuFor === key} className="inline-flex items-center gap-1 hover:text-slate-900" onClick={() => setMenuFor(m => (m === key ? null : key))}>
        {label}{sort.key === key && <span aria-hidden>{sort.up ? "▲" : "▼"}</span>}<span aria-hidden className="text-[9px] text-slate-400">▾</span>
      </button>
      {menuFor === key && <>
        <div className="fixed inset-0 z-40" onClick={() => setMenuFor(null)} />
        <div role="menu" className="absolute right-0 top-full z-50 mt-1 w-52 overflow-hidden rounded-lg border bg-white py-1 text-right text-[12.5px] font-normal text-slate-700 shadow-xl">
          <button type="button" role="menuitem" className="block w-full px-3 py-1.5 text-right hover:bg-slate-50" onClick={() => { setSort({ key, up: true }); setMenuFor(null); }}>▲ ترتيب تصاعدي</button>
          <button type="button" role="menuitem" className="block w-full px-3 py-1.5 text-right hover:bg-slate-50" onClick={() => { setSort({ key, up: false }); setMenuFor(null); }}>▼ ترتيب تنازلي</button>
          <div className="my-1 border-t" />
          {GROUPS.map(([id, name]) => (
            <button key={id} type="button" role="menuitemradio" aria-checked={groupBy === id} className="block w-full px-3 py-1.5 text-right hover:bg-slate-50" style={{ fontWeight: groupBy === id ? 700 : 400 }}
              onClick={() => { setGroupBy(id); setMenuFor(null); }}>تجميع حسب {name}</button>
          ))}
          {groupBy && <button type="button" role="menuitem" className="block w-full px-3 py-1.5 text-right text-slate-500 hover:bg-slate-50" onClick={() => { setGroupBy(""); setMenuFor(null); }}>بدون تجميع</button>}
        </div>
      </>}
    </th>
  );
  const moneyShown = showMoney ? (["total", "paid", "remaining"] as const).filter(vis) : [];
  const groupOf = (row: BrowserRow) => groupBy === "branch" ? row.branch || "بدون فرع" : groupBy === "status" ? row.statusText ?? STATUS[row.status].label
    : groupBy === "party" ? row.party || "—" : groupBy === "date" ? dayText(row.date) : "";
  type Col = { key: string; label: string; align: "right" | "left" | "center"; cell: (row: BrowserRow) => ReactNode; text: (row: BrowserRow) => string; money?: "total" | "paid" | "remaining" };
  /** Every column this list can show, in the program's order. */
  const allCols: Col[] = [
    { key: "number", label: "رقم المستند", align: "right", text: r => r.number, cell: r => <span className="font-semibold" style={{ color: current.color }}>{r.number}</span> },
    { key: "date", label: "التاريخ", align: "right", text: r => dayText(r.date), cell: r => <span className="tabular-nums text-slate-600" dir="ltr">{dayText(r.date)}</span> },
    { key: "party", label: partyLabel, align: "right", text: r => r.party ?? "", cell: r => <span className="text-slate-800">{r.party || "—"}</span> },
    ...(branches.length ? [{ key: "branch", label: "الفرع", align: "right", text: (r: BrowserRow) => r.branch ?? "", cell: (r: BrowserRow) => <span className="text-slate-600">{r.branch || "—"}</span> } as Col] : []),
    ...(showMoney ? [
      { key: "payment", label: "السداد", align: "center", text: (r: BrowserRow) => r.payment ?? "", cell: (r: BrowserRow) => <span className="text-slate-600">{r.payment || "—"}</span> } as Col,
      { key: "total", label: "الإجمالي", align: "left", money: "total", text: (r: BrowserRow) => money(r.total), cell: (r: BrowserRow) => <span className="font-bold tabular-nums" dir="ltr">{money(r.total)}</span> } as Col,
      { key: "paid", label: "المدفوع", align: "left", money: "paid", text: (r: BrowserRow) => money(r.paid), cell: (r: BrowserRow) => <span className="tabular-nums text-emerald-700" dir="ltr">{money(r.paid)}</span> } as Col,
      { key: "remaining", label: "المتبقي", align: "left", money: "remaining", text: (r: BrowserRow) => money(r.remaining), cell: (r: BrowserRow) => <span className="tabular-nums" dir="ltr" style={{ color: (r.remaining ?? 0) > 0.004 ? "#C2410C" : "#64748B" }}>{money(r.remaining)}</span> } as Col,
    ] : amountLabel ? [{ key: "total", label: amountLabel, align: "left", money: "total", text: (r: BrowserRow) => money(r.total), cell: (r: BrowserRow) => <span className="font-bold tabular-nums" dir="ltr">{money(r.total)}</span> } as Col] : []),
    { key: "status", label: "الحالة", align: "center", text: r => r.statusText ?? STATUS[r.status].label,
      cell: r => <span className="rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ color: STATUS[r.status].color, background: STATUS[r.status].bg }}>{r.statusText ?? STATUS[r.status].label}</span> },
  ];
  /** In the order chosen (columns not in it keep the program's place, after those that are), the number always shown. */
  const orderedCols = [...allCols].sort((a, b) => {
    const ia = layout.order.indexOf(a.key), ib = layout.order.indexOf(b.key);
    return (ia < 0 ? 1000 + allCols.indexOf(a) : ia) - (ib < 0 ? 1000 + allCols.indexOf(b) : ib);
  });
  const shownCols = orderedCols.filter(c => c.key === "number" || vis(c.key));
  const columnCount = shownCols.length + (rowActions ? 1 : 0) + 1;
  const move = (key: string, by: -1 | 1) => setLayout(l => {
    const keys = orderedCols.map(c => c.key); const at = keys.indexOf(key); const to = at + by;
    if (at < 0 || to < 0 || to >= keys.length) return l;
    [keys[at], keys[to]] = [keys[to], keys[at]];
    return { ...l, order: keys };
  });
  /** A totals row: its label over the columns before the first amount, then each amount under its column. */
  const sumCells = (label: ReactNode, values: { total: number; paid: number; remaining: number }, cellClass: string, colorize = false) => {
    const lead = shownCols.findIndex(c => c.money);
    if (lead < 0) return <td className={cellClass} colSpan={columnCount}>{label}</td>;
    return <>
      {lead > 0 ? <td className={cellClass} colSpan={lead}>{label}</td> : null}
      {shownCols.slice(lead).map((c, i) => c.money
        ? <td key={c.key} className={`${cellClass} text-left tabular-nums`} dir="ltr" style={colorize ? { color: c.money === "paid" ? "#047857" : c.money === "remaining" ? "#C2410C" : undefined } : undefined}>{lead === 0 && i === 0 ? <span className="ml-2 font-normal">{label}</span> : null}{money(values[c.money])}</td>
        : <td key={c.key} className={cellClass} />)}
      {rowActions ? <td className={cellClass} /> : null}
      <td className={cellClass} />
    </>;
  };

  const groups = useMemo(() => {
    if (!groupBy) return [];
    const map = new Map<string, BrowserRow[]>();
    for (const row of shown) { const key = groupOf(row); map.set(key, [...(map.get(key) ?? []), row]); }
    return [...map.entries()].map(([name, list]) => ({ name, list,
      total: list.reduce((sum, row) => sum + (row.total ?? 0), 0), paid: list.reduce((sum, row) => sum + (row.paid ?? 0), 0), remaining: list.reduce((sum, row) => sum + (row.remaining ?? 0), 0) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- groupOf reads groupBy
  }, [shown, groupBy]);

  return (
    <div dir="rtl" className="flex h-full flex-col bg-[#FBF9FB]" style={{ fontFamily: "'Cairo', Tahoma, sans-serif" }}>
      {/* The title, the period, the search and «إضافة» */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-slate-100 px-4 py-2.5">
        <div className="ml-auto flex items-center gap-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary"><Icon className="h-4 w-4" /></div>
          {/* ⚙ beside the title, as Odoo's: export and import */}
          <div className="relative order-last">
            <button type="button" aria-label="استيراد وتصدير" aria-haspopup="menu" aria-expanded={gearOpen} onClick={() => setGearOpen(o => !o)}
              className="flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-white hover:text-slate-800"><Settings className="h-4 w-4" /></button>
            {gearOpen && <>
              <div className="fixed inset-0 z-40" onClick={() => setGearOpen(false)} />
              <div role="menu" className="absolute right-0 top-9 z-50 w-64 overflow-hidden rounded-lg border bg-white py-1 text-[13px] shadow-xl">
                <button type="button" role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-right hover:bg-slate-50"
                  onClick={() => { setGearOpen(false); exportLinesToExcel(`${current.label}`, [
                    { key: "number", label: "رقم المستند" }, { key: "date", label: "التاريخ" }, { key: "party", label: partyLabel },
                    ...(showMoney ? [{ key: "payment", label: "السداد" }, { key: "total", label: "الإجمالي" }, { key: "paid", label: "المدفوع" }, { key: "remaining", label: "المتبقي" }] : []),
                    { key: "statusText", label: "الحالة" }], shown.map(row => ({ ...row, statusText: row.statusText ?? STATUS[row.status].label }))); }}>
                  <Download className="h-4 w-4 text-slate-500" />تصدير القائمة إلى Excel ({shown.length})</button>
                <button type="button" role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-right hover:bg-slate-50" onClick={() => { setGearOpen(false); exportPdf(); }}>
                  <FileText className="h-4 w-4 text-slate-500" />تصدير القائمة إلى PDF ({shown.length})</button>
                {onImport && <button type="button" role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-right hover:bg-slate-50"
                  onClick={async () => { setGearOpen(false); const file = await pickLinesFile(); if (!file) return; if (onImportMany) setImporting({ type: current.id, file }); else onImport(current.id, file); }}>
                  <Upload className="h-4 w-4 text-slate-500" />استيراد {current.label} من Excel</button>}
                {onImport && <button type="button" role="menuitem" className="flex w-full items-center gap-2 border-t px-3 py-2 text-right hover:bg-slate-50"
                  onClick={() => { setGearOpen(false); if (template) { exportLinesToExcel("نموذج الاستيراد", template.columns, template.sample); return; } exportLinesToExcel("نموذج استيراد المستندات", [...(onImportMany ? documentColumns(partyLabel) : []), ...ITEM_COLUMNS],
                    [{ doc: "1", date: localDay(new Date()), party: "", branch: "", payment: "نقدي", code: "1001", name: "اسم الصنف", unit: "قطعة", quantity: 1, price: 10, discount: 0 },
                     ...(onImportMany ? [{ doc: "1", code: "1002", name: "صنف آخر في نفس المستند", unit: "قطعة", quantity: 2, price: 5, discount: 0 }, { doc: "2", date: localDay(new Date()), party: "", branch: "", payment: "آجل", code: "1001", name: "مستند ثانٍ", unit: "قطعة", quantity: 3, price: 10, discount: 0 }] : [])]); }}>
                  <FileSpreadsheet className="h-4 w-4 text-slate-500" />تنزيل نموذج الاستيراد</button>}
              </div>
            </>}
          </div>
          <div>
            <div className="text-[15px] font-bold text-slate-900">{title}</div>
            <div className="text-[11px] text-slate-500">{loading ? "جاري التحميل..." : `${shown.length} مستند — ${current.label}`}</div>
            {year && <div className="text-[10.5px] text-slate-400" title="المستندات الأقدم تُعرض من التقارير">السنة المالية {year.from} إلى {year.to} — الأقدم في التقارير</div>}
          </div>
        </div>
        <span className="text-xs text-slate-500">من</span>
        <DateSegmentInput value={range.from} onChange={from => setRange({ ...range, from })} standalone style={{ padding: "3px 8px", border: "1px solid #CBD5E1", borderRadius: 6, fontSize: 12, background: "#fff" }} />
        <span className="text-xs text-slate-500">إلى</span>
        <DateSegmentInput value={range.to} onChange={to => setRange({ ...range, to })} standalone style={{ padding: "3px 8px", border: "1px solid #CBD5E1", borderRadius: 6, fontSize: 12, background: "#fff" }} />
        <div className="flex overflow-hidden rounded-md border border-slate-300 bg-white text-xs">
          {([["today", "اليوم"], ["month", "الشهر الحالي"], ["last", "الشهر السابق"], ["year", "العام"]] as const).map(([id, label]) => (
            <button key={id} type="button" onClick={() => period(id)} className="border-l border-slate-200 px-2.5 py-1 last:border-l-0 hover:bg-slate-50">{label}</button>
          ))}
        </div>
        {branches.length > 1 && <label className="flex items-center gap-1 text-xs text-slate-500">الفرع
          <select value={branch} onChange={e => setBranch(e.target.value)} className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-800">
            <option value="">كل الفروع</option>{branches.map(b => <option key={b} value={b}>{b}</option>)}
          </select></label>}
        {/* Grouping in plain sight, as in the heading menu: by branch, state, party or date, with the totals alone or the details. */}
        <label className="flex items-center gap-1 text-xs text-slate-500">تجميع
          <select value={groupBy} onChange={e => { setGroupBy(e.target.value as typeof groupBy); setOpenGroups([]); }} className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-800">
            <option value="">بدون</option>{GROUPS.map(([id, name]) => <option key={id} value={id}>حسب {name}</option>)}
          </select></label>
        <label className="relative">
          <span className="sr-only">بحث</span>
          <Search className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder={`بحث برقم أو ${partyLabel}`} className="h-8 w-44 rounded-md border border-slate-300 bg-white pr-7 pl-2 text-xs" />
        </label>
        <button type="button" onClick={onRefresh} title="تحديث" aria-label="تحديث" className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-500 hover:bg-slate-50"><RefreshCw className="h-3.5 w-3.5" /></button>
        <button type="button" onClick={() => onAdd(current.id)} className="flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-bold text-primary-foreground hover:opacity-90">
          <Plus className="h-4 w-4" />{current.addLabel}
        </button>
      </div>

      {importing && (
        <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/40" onClick={() => !importBusy && setImporting(null)}>
          <div role="dialog" aria-modal="true" aria-label="طريقة الاستيراد" className="w-[440px] max-w-[calc(100vw-32px)] overflow-hidden rounded-2xl border bg-[#FBF9FB] shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="border-b bg-slate-100 px-5 py-3"><div className="text-[15px] font-bold text-slate-900">استيراد {current.label}</div><div className="text-xs text-slate-500">{importing.file.name}</div></div>
            <div className="space-y-2 p-4">
              <button type="button" disabled={importBusy} onClick={() => { const it = importing; setImporting(null); onImport?.(it.type, it.file); }}
                className="w-full rounded-xl border bg-white px-4 py-3 text-right hover:border-primary hover:bg-primary/5 disabled:opacity-50">
                <div className="font-bold text-slate-900">مستند واحد</div><div className="text-xs text-slate-500">كل سطور الملف في مستند جديد يُفتح لتراجعه وتحفظه.</div></button>
              <button type="button" disabled={importBusy} onClick={async () => { setImportBusy(true); try { await onImportMany?.(importing.type, importing.file); onRefresh(); } finally { setImportBusy(false); setImporting(null); } }}
                className="w-full rounded-xl border bg-white px-4 py-3 text-right hover:border-primary hover:bg-primary/5 disabled:opacity-50">
                <div className="font-bold text-slate-900">{importBusy ? "جاري إنشاء المستندات..." : "عدة مستندات"}</div><div className="text-xs text-slate-500">السطور تُجمع بعمود «رقم المستند»؛ كل رقم مستند يُحفظ «غير مرحّل»، بتاريخه و{partyLabel} والفرع والسداد من الملف.</div></button>
            </div>
            <div className="flex justify-end border-t bg-muted/30 px-4 py-2"><button type="button" disabled={importBusy} onClick={() => setImporting(null)} className="rounded-md border bg-white px-4 py-1.5 text-sm hover:bg-slate-50">إلغاء</button></div>
          </div>
        </div>
      )}

      {/* A tab for each type of document */}
      <div role="tablist" aria-label="نوع المستند" className="flex shrink-0 flex-wrap items-center gap-1.5 border-b bg-white px-4 py-2">
        {groupBy && <div className="order-last mr-auto flex items-center gap-2 text-xs">
          <span className="text-slate-500">مجمّعة حسب {GROUPS.find(g => g[0] === groupBy)?.[1]}</span>
          <div className="flex overflow-hidden rounded-md border border-slate-300 bg-white">
            {([["details", "التفاصيل"], ["totals", "الإجماليات فقط"]] as const).map(([id, name]) => (
              <button key={id} type="button" aria-pressed={groupView === id} onClick={() => { setGroupView(id); setOpenGroups([]); }}
                className="border-l border-slate-200 px-2.5 py-1 last:border-l-0" style={{ background: groupView === id ? "var(--primary)" : undefined, color: groupView === id ? "#fff" : undefined }}>{name}</button>
            ))}
          </div>
          <button type="button" onClick={() => setGroupBy("")} className="text-slate-500 underline hover:text-slate-800">بدون تجميع</button>
        </div>}
        {tabs.map(t => {
          const active = t.id === current.id;
          return (
            <button key={t.id} type="button" role="tab" aria-selected={active} onClick={() => { setTab(t.id); onTabChange?.(t.id); }}
              className="flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors"
              style={{ borderColor: active ? t.color : "#E2E8F0", background: active ? `${t.color}12` : "#fff", color: active ? t.color : "#475569", fontWeight: active ? 700 : 500 }}>
              {t.label}
              <span className="min-w-[18px] rounded-full px-1 text-[10px] font-bold" style={{ background: active ? t.color : "#F1F5F9", color: active ? "#fff" : "#64748B" }}>{counts[t.id] ?? 0}</span>
            </button>
          );
        })}
      </div>

      {/* The documents */}
      <div className="min-h-0 flex-1 overflow-auto" onScroll={e => { const el = e.currentTarget; if (el.scrollTop + el.clientHeight > el.scrollHeight - 400) setDrawn(n => n + ROWS_PAGE); }}>
        <table className="w-full border-collapse text-[12.5px]">
          <thead className="sticky top-0 z-10 bg-slate-50 shadow-[0_1px_0_#E2E8F0]">
            <tr>
              {shownCols.map(c => <Fragment key={c.key}>{head(c.key as keyof BrowserRow, c.label, c.align)}</Fragment>)}
              {rowActions && <th scope="col" className="px-3 py-2 text-center font-semibold text-slate-600">إجراءات</th>}
              <th scope="col" className="w-8 px-1 py-2 text-left">
                <div className="relative">
                  <button type="button" onClick={e => { if (colsAt) { setColsAt(null); return; } const r = e.currentTarget.getBoundingClientRect(); setColsAt({ top: r.bottom + 4, left: Math.max(8, r.left) }); }} aria-haspopup="menu" aria-expanded={colsOpen} title="الأعمدة المعروضة"
                    aria-label="الأعمدة المعروضة" className="flex h-6 w-6 items-center justify-center rounded text-slate-500 hover:bg-slate-200 hover:text-slate-800"><SlidersHorizontal className="h-3.5 w-3.5" /></button>
                  {colsAt && createPortal(<>
                    <div className="fixed inset-0 z-[90]" onClick={() => setColsOpen(false)} />
                    <div role="menu" aria-label="الأعمدة" dir="rtl" className="fixed z-[91] w-60 overflow-y-auto rounded-lg border bg-white py-1 text-right text-[12.5px] font-normal shadow-xl"
                      style={{ top: colsAt.top, left: colsAt.left, maxHeight: `calc(100vh - ${colsAt.top + 12}px)` }} onKeyDown={e => { if (e.key === "Escape") setColsOpen(false); }}>
                      {orderedCols.map((c, i) => (
                        <div key={c.key} className="flex items-center gap-1 px-2 py-1 hover:bg-slate-50">
                          <label className="flex flex-1 cursor-pointer items-center gap-2 px-1">
                            <input type="checkbox" checked={c.key === "number" || vis(c.key)} disabled={c.key === "number"} onChange={() => toggleColumn(c.key)} />{c.label}
                          </label>
                          <button type="button" aria-label={`تقديم «${c.label}»`} title="تقديم" disabled={i === 0} onClick={() => move(c.key, -1)} className="rounded p-0.5 text-slate-500 hover:bg-slate-200 disabled:opacity-30"><ArrowUp className="h-3.5 w-3.5" /></button>
                          <button type="button" aria-label={`تأخير «${c.label}»`} title="تأخير" disabled={i === orderedCols.length - 1} onClick={() => move(c.key, 1)} className="rounded p-0.5 text-slate-500 hover:bg-slate-200 disabled:opacity-30"><ArrowDown className="h-3.5 w-3.5" /></button>
                        </div>
                      ))}
                      <div className="mt-1 flex items-center gap-1 border-t px-2 pt-1.5 pb-0.5">
                        <button type="button" className="flex-1 rounded bg-primary px-2 py-1 text-[11.5px] font-semibold text-white"
                          onClick={() => { localStorage.setItem(layoutKey, JSON.stringify({ order: orderedCols.map(c => c.key), hidden })); setLayoutSaved(true); setTimeout(() => setLayoutSaved(false), 1500); }}>
                          {layoutSaved ? "تم الضبط" : "ضبط كوضع افتراضي"}</button>
                        <button type="button" className="rounded border px-2 py-1 text-[11.5px] text-slate-600 hover:bg-slate-50"
                          onClick={() => { localStorage.removeItem(layoutKey); localStorage.removeItem(`documents-list.hidden.${title}`); setLayout({ order: [], hidden: [] }); }}>ترتيب البرنامج</button>
                      </div>
                    </div>
                  </>, document.body)}
                </div>
              </th>
            </tr>
          </thead>
          <tbody>
            {(groupBy ? groups.flatMap(group => {
                const open = groupView === "details" ? !openGroups.includes(group.name) : openGroups.includes(group.name);
                return [{ group, head: true }, ...(open ? group.list.map(row => ({ row })) : []), ...(groupView === "details" || open ? [{ group, sums: true }] : [])];
              }) : shown.map(row => ({ row }))).slice(0, groupBy ? undefined : drawn).map((item: any) => {
              if (item.group) {
                const group = item.group as typeof groups[number];
                const open = groupView === "details" ? !openGroups.includes(group.name) : openGroups.includes(group.name);
                const moneyKeys = showMoney ? moneyShown : (amountLabel && vis("total") ? ["total" as const] : []);
                const toggle = () => setOpenGroups(list => list.includes(group.name) ? list.filter(n => n !== group.name) : [...list, group.name]);
                if (item.head && groupView === "totals") {
                  // The totals alone: the group's name and count, its amounts under their columns; a press shows its documents.
                  return <tr key={`g-${group.name}`} className="cursor-pointer border-b bg-white font-semibold hover:bg-primary/5" onClick={toggle} aria-expanded={open}>
                    {sumCells(<><span aria-hidden className="ml-1 text-slate-400">{open ? "▾" : "◂"}</span>{group.name} <span className="font-normal text-slate-500">({group.list.length})</span></>, group, "px-3 py-2 text-slate-800")}
                  </tr>;
                }
                if (item.head) return <tr key={`g-${group.name}`} className="cursor-pointer bg-slate-100/80 hover:bg-slate-200/70" onClick={toggle} aria-expanded={open} title={open ? "اضغط لطيّ مستندات المجموعة" : "اضغط لعرض مستندات المجموعة"}>
                  <td colSpan={columnCount} className="px-3 py-1.5 text-[12px] font-bold text-slate-700"><span aria-hidden className="ml-1 text-slate-400">{open ? "▾" : "◂"}</span>{group.name} <span className="font-normal text-slate-500">({group.list.length})</span></td></tr>;
                if (groupView === "totals") return null;
                // Under the group's documents: its totals.
                return <tr key={`s-${group.name}`} className="border-b-2 border-slate-300 bg-slate-50 text-[12px] font-bold text-slate-700">
                  {sumCells(<>إجمالي {group.name} ({group.list.length})</>, group, "px-3 py-1.5")}
                </tr>;
              }
              const row = item.row as BrowserRow;
              const status = STATUS[row.status];
              const statusText = row.statusText ?? status.label;
              return (
                <tr key={row.id} tabIndex={0} onClick={() => onOpen(row)} onMouseEnter={() => onPreview?.(row)} onFocus={() => onPreview?.(row)} onKeyDown={e => { if (e.key === "Enter") onOpen(row); }}
                  className="cursor-pointer border-b border-slate-100 bg-white hover:bg-primary/5 focus:bg-primary/10 focus:outline-none" title="اضغط لفتح المستند">
                  {shownCols.map(c => <td key={c.key} className="px-3 py-2" style={{ textAlign: c.align }}>{c.cell(row)}</td>)}
                  {rowActions && <td className="whitespace-nowrap px-2 py-1 text-center" onClick={e => e.stopPropagation()}>{rowActions(row)}</td>}
                  <td />
                </tr>
              );
            })}
            {!groupBy && drawn < shown.length && (
              <tr><td colSpan={columnCount} className="px-3 py-2 text-center text-xs text-slate-500">
                يظهر {drawn.toLocaleString("en-US")} من {shown.length.toLocaleString("en-US")} مستند. <button type="button" className="font-semibold text-primary underline" onClick={() => setDrawn(n => n + ROWS_PAGE * 10)}>عرض المزيد</button>
              </td></tr>
            )}
            {!loading && shown.length === 0 && (
              <tr><td colSpan={columnCount} className="px-3 py-10 text-center text-sm text-slate-500">
                لا توجد مستندات «{current.label}» في هذه الفترة. <button type="button" className="font-semibold text-primary underline" onClick={() => onAdd(current.id)}>{current.addLabel}</button>
              </td></tr>
            )}
          </tbody>
          {moneyShown.length > 0 && shown.length > 0 && (
            <tfoot className="sticky bottom-0 bg-slate-100 font-bold">
              <tr>
                {sumCells(<>الإجمالي ({shown.length})</>, totals, "px-3 py-2", true)}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}
