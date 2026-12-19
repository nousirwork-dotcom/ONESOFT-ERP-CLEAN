/**
 * A report as printed pages, after Aswaq's report preview: the company and the
 * report's title at the top of each page, a box with the print time, the period,
 * the page number and the user, the table, and the footer line. The same HTML is
 * shown in the preview and sent to the printer, so what is seen is what prints.
 */

export type ReportLook = "elegant" | "plain";
export type ReportFont = "small" | "normal" | "large";
export type ReportColumn = { key: string; label: string; kind?: string };
export type ReportDoc = {
  company: string;
  title: string;
  subtitle?: string;
  footer?: string;
  user?: string;
  from?: string;
  to?: string;
  /** The filters chosen, in a line under the title. */
  summary?: string;
  /** The options chosen in the filter window, printed at the top of every page as Aswaq does: label and value. */
  options?: Array<[string, string]>;
  columns: ReportColumn[];
  rows: Array<Record<string, unknown>>;
  total?: Record<string, unknown>;
  notes?: string[];
  look: ReportLook;
  font: ReportFont;
  /** «بدون ألوان»: black on white, nothing coloured. */
  mono: boolean;
  /** The rows open their details on a click (on screen only). */
  clickable?: boolean;
};

const NUMERIC = new Set(["money", "qty", "pct"]);
const esc = (value: unknown) => String(value ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function cellText(kind: string | undefined, value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value !== "number") return String(value);
  // A negative figure in brackets, as accountants write it.
  if (value < 0 && kind !== "date") { const shown = cellText(kind, -value); return shown && !/^[0.,%]+$/.test(shown) ? `(${shown})` : shown; }
  if (kind === "money") return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (kind === "pct") return `${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;
  if (kind === "qty") return value.toLocaleString("en-US", { maximumFractionDigits: 4 });
  return String(value);
}

const FONT_PX: Record<ReportFont, number> = { small: 10, normal: 11.5, large: 13 };
/** Rows a page holds at each size, portrait; a landscape page holds fewer. */
const ROWS: Record<ReportFont, number> = { small: 44, normal: 36, large: 30 };

const MM = 3.7795;
/**
 * The table's width at a font size, in pixels, from what its cells hold: the
 * figures stay on one line, the names wrap within a bound, the headings wrap.
 */
function tableWidth(columns: ReportColumn[], rows: Array<Record<string, unknown>>, px: number) {
  const ch = px * 0.52;
  return columns.reduce((sum, c) => {
    const numeric = NUMERIC.has(c.kind ?? "");
    let longest = 0;
    for (const r of rows) { const t = cellText(c.kind, r[c.key]); if (t.length > longest) longest = t.length; }
    const words = Math.max(...c.label.split(/\s+/).map((w) => w.length));
    const text = numeric ? longest : Math.min(longest, 34);
    return sum + Math.max(Math.max(text, words, 4) * ch + 14, numeric ? 18 * MM : 0);
  }, 0);
}
/** The page's way and font: upright when the table fits, sideways when not, the font smaller when even that is too narrow. */
export function pageLayout(columns: ReportColumn[], rows: Array<Record<string, unknown>> = [], font: ReportFont = "normal") {
  const want = FONT_PX[font];
  // Upright first, as Aswaq's: a smaller font before the page turns sideways.
  for (const px of [want, 10.5, 9.5]) if (px <= want && tableWidth(columns, rows, px) <= 190 * MM) return { landscape: false, px };
  for (const px of [want, 10.5, 9.5, 8.5]) if (px <= want && tableWidth(columns, rows, px) <= 277 * MM) return { landscape: true, px };
  return { landscape: true, px: 8 };
}
export const isLandscape = (columns: ReportColumn[], rows: Array<Record<string, unknown>> = [], font: ReportFont = "normal") => pageLayout(columns, rows, font).landscape;
/** A page's width on screen at 100%, in pixels. */
export const pageWidthPx = (columns: ReportColumn[], rows: Array<Record<string, unknown>> = [], font: ReportFont = "normal") => (isLandscape(columns, rows, font) ? 297 : 210) * MM;

/** The whole document; `zoom` scales it on screen only. */
export function reportHtml(doc: ReportDoc, zoom = 1): { html: string; pages: number } {
  const layout = pageLayout(doc.columns, doc.rows, doc.font);
  const landscape = layout.landscape;
  // Thirty-five rows to an upright page, as the user set; a sideways page holds twenty.
  const perPage = landscape ? 20 : 35;
  const lines = doc.rows.map((row, i) => ({ row, i }));
  const chunks: Array<typeof lines> = [];
  for (let i = 0; i < lines.length; i += perPage) chunks.push(lines.slice(i, i + perPage));
  if (!chunks.length) chunks.push([]);
  const now = new Date();
  const printed = `${now.toLocaleDateString("en-CA")} ${now.toTimeString().slice(0, 5)}`;
  const color = !doc.mono;
  const serial = (c: ReportColumn) => c.key === "n" || c.label === "م";
  const head = `<tr>${doc.columns.map((c) => `<th class="${NUMERIC.has(c.kind ?? "") ? "n" : serial(c) ? "s" : ""}">${esc(c.label)}</th>`).join("")}</tr>`;
  const cell = (c: ReportColumn, row: Record<string, unknown>) => {
    const value = row[c.key];
    const cls = [NUMERIC.has(c.kind ?? "") ? "n" : serial(c) ? "s" : "", color && typeof value === "number" && value < 0 ? "neg" : "", color && value === "غير مرحّل" ? "unp" : ""].filter(Boolean).join(" ");
    return `<td class="${cls}">${esc(cellText(c.kind, value))}</td>`;
  };
  const body = (rows: typeof lines) => rows.map(({ row, i }) => {
    const kind = row._kind as string | undefined;
    if (kind === "group") return `<tr class="grp"><td colspan="${doc.columns.length}">${esc(doc.columns.map((c) => row[c.key]).find(Boolean))}</td></tr>`;
    const cls = [kind === "subtotal" ? "sub" : kind === "opening" ? "open" : kind === "bold" ? "sub" : "", doc.clickable && row._open !== false ? "go" : ""].filter(Boolean).join(" ");
    return `<tr class="${cls}"${doc.clickable && row._open !== false ? ` data-i="${i}"` : ""}>${doc.columns.map((c) => cell(c, row)).join("")}</tr>`;
  }).join("");
  const pages = chunks.map((rows, i) => {
    const last = i === chunks.length - 1;
    return `<section class="page" id="p${i + 1}"><div class="wrap">
  <header>
    <div class="titles">
      <div class="company">${esc(doc.company)}</div>
      <div class="title">${esc(doc.title)}</div>
      ${doc.subtitle ? `<div class="subtitle">${esc(doc.subtitle)}</div>` : ""}
      ${!doc.options?.length && doc.summary ? `<div class="summary">${esc(doc.summary)}</div>` : ""}
    </div>
    <table class="box">
      <tr><td colspan="2" class="c">${esc(printed)}</td></tr>
      ${doc.from ? `<tr><th>من</th><td>${esc(doc.from)}</td></tr>` : ""}
      ${doc.to ? `<tr><th>${doc.from ? "إلى" : "حتى"}</th><td>${esc(doc.to)}</td></tr>` : ""}
      <tr><th>صفحة</th><td>${i + 1} / ${chunks.length}</td></tr>
      ${doc.user ? `<tr><td colspan="2" class="c">${esc(doc.user)}</td></tr>` : ""}
    </table>
  </header>
  ${doc.options?.length ? `<div class="opts">${doc.options.map(([k, v]) => `<div><b>${esc(k)}</b> ${esc(v)}</div>`).join("")}</div>` : ""}
  <table class="list"><thead>${head}</thead><tbody>${rows.length ? body(rows) : `<tr><td colspan="${doc.columns.length}" class="c">لا توجد حركات خلال هذه الفترة</td></tr>`}</tbody>
  ${last && doc.total ? `<tfoot><tr>${doc.columns.map((c) => cell(c, doc.total!)).join("")}</tr></tfoot>` : ""}</table>
  ${last && doc.notes?.length ? `<div class="notes">${doc.notes.map(esc).join("<br>")}</div>` : ""}
  </div>
  ${doc.footer ? `<footer>${esc(doc.footer)}</footer>` : ""}
</section>`;
  }).join("");
  const px = layout.px;
  const elegant = doc.look === "elegant";
  const w = landscape ? "297mm" : "210mm"; const h = landscape ? "210mm" : "297mm";
  const css = `
@page{size:A4 ${landscape ? "landscape" : "portrait"};margin:0}
*{box-sizing:border-box}
body{margin:0;font:${px}px Cairo,'Segoe UI',Tahoma,Arial,sans-serif;color:${color ? "#1e293b" : "#000"}}
.page{width:${w};height:${h};padding:12mm 10mm 14mm;position:relative;background:#fff;overflow:hidden;break-after:page}
.page:last-child{break-after:auto}
header{display:flex;justify-content:space-between;align-items:flex-start;gap:8mm;margin-bottom:5mm}
.titles{flex:1;text-align:center}
.company{font-weight:800;font-size:1.3em;color:${color ? "#1F3A5F" : "#000"}}
.title{display:inline-block;font-weight:700;font-size:1.1em;margin-top:1.5mm;padding:1mm 5mm;border-radius:999px;background:${color ? "#E8F0F8" : "#fff"};color:${color ? "#2F5B8A" : "#000"}}
.subtitle{margin-top:1mm}
.summary{margin-top:1mm;font-size:.9em;color:${color ? "#444" : "#000"}}
.box{border-collapse:separate;border-spacing:0;font-size:.88em;min-width:42mm;border:1px solid ${color ? "#D6DEE8" : "#000"};border-radius:6px;padding:1mm 0;background:${color ? "#F8FAFC" : "#fff"}}
.opts{display:grid;grid-template-columns:repeat(3,1fr);gap:1mm 6mm;border:1px solid ${color ? "#E2E8F0" : "#000"};border-radius:6px;background:${color ? "#F8FAFC" : "#fff"};padding:2mm 3mm;margin:-2mm 0 3mm;font-size:.92em}
.opts div{display:flex;gap:2mm;align-items:baseline}
.opts b{flex-shrink:0;white-space:nowrap;min-width:22mm;color:${color ? "#475569" : "#000"};font-weight:600}
.box th,.box td{padding:1px 6px;text-align:right;border:0}
.box th{font-weight:700;width:12mm}
.c{text-align:center!important}
.wrap{display:table;margin:0 auto;min-width:60%;max-width:100%}
.list{width:100%;border-collapse:collapse}
.list th,.list td{border:1px solid ${elegant && color ? "#DDE3EA" : "#000"};padding:${elegant ? "3px 6px" : "1px 4px"};text-align:right;white-space:nowrap}
.list th{white-space:normal;vertical-align:middle}
.list td:not(.n){white-space:normal;max-width:70mm}
.list th{background:${elegant && color ? "#406B93" : "#fff"};color:${elegant && color ? "#fff" : "#000"};font-weight:700;border-color:${elegant && color ? "#406B93" : "#000"}}
.list td.n,.list th.n{text-align:center!important;direction:ltr;min-width:18mm}
.list td.s,.list th.s{text-align:center!important;min-width:11mm}
.list tfoot td{font-weight:800;background:${elegant && color ? "#E8F0F8" : "#fff"};color:${elegant && color ? "#1F3A5F" : "#000"};border-top:2px solid ${elegant && color ? "#406B93" : "#000"}}
${elegant && color ? ".list tbody tr:nth-child(even) td{background:#F5F8FB}" : ""}
.grp td{font-weight:700;background:${elegant && color ? "#EAF1F8" : "#fff"};color:${elegant && color ? "#2F5B8A" : "#000"}}
.sub td{font-weight:700;background:${elegant && color ? "#F1F5F9" : "#fff"}}
.open td{color:${color ? "#555" : "#000"}}
.neg{color:${color ? "#b91c1c" : "#000"}}
.unp{color:${color ? "#92400e" : "#000"}}
.notes{margin-top:3mm;font-size:.85em;color:${color ? "#555" : "#000"}}
footer{position:absolute;bottom:6mm;left:10mm;right:10mm;text-align:center;font-size:.88em;border-top:1px solid ${color ? "#CBD5E1" : "#000"};padding-top:1mm;color:${color ? "#64748b" : "#000"}}
@media screen{.list tr.go{cursor:pointer}.list tr.go:hover td{background:#DCEAF7!important}html{background:#EEF2F6}body{padding:16px 0;zoom:${zoom}}.page{margin:0 auto 16px;border-radius:6px;box-shadow:0 4px 18px rgba(15,23,42,.12)}}`;
  return { html: `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>${esc(doc.title)}</title><style>${css}</style></head><body>${pages}</body></html>`, pages: chunks.length };
}
