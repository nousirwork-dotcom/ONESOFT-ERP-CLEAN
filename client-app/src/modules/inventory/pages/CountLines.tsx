/**
 * The lines of a count, laid out as Odoo's physical inventory: the columns
 * grouped under «الرصيد الدفتري حسب تاريخ اليوم», «… حسب تاريخ الجرد» and «قيمة
 * الفرق», a chooser that shows or hides each column (saved per user as the
 * default view), the count sheet to print, and each item's movements.
 */
import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, History, Printer, RotateCcw, SlidersHorizontal, Pin } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/shared/lib/trpc";
import { Button } from "@/core/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/core/ui/popover";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../../server-app/src/routers/index";

type Count = inferRouterOutputs<AppRouter>["inventoryCount"]["get"];
type Item = Count["items"][number];
type Group = "today" | "date" | "value" | null;
type Column = { key: string; label: string; group: Group; title?: string };

const GROUPS: Record<Exclude<Group, null>, string> = {
  today: "الرصيد الدفتري حسب تاريخ اليوم",
  date: "الرصيد الدفتري حسب تاريخ الجرد",
  value: "قيمة الفرق",
};
/** Every column, in Odoo's order; the item itself is always shown. */
export const COUNT_COLUMNS: Column[] = [
  { key: "shelf", label: "المكان / الرف", group: null },
  { key: "turn", label: "ترتيب الأصناف", group: null },
  { key: "liveToday", label: "الآني", group: "today", title: "الرصيد الآن بكل المستندات، المرحّلة وغير المرحّلة" },
  { key: "postedToday", label: "المرحّل", group: "today", title: "الرصيد الآن بالمستندات المرحّلة فقط" },
  { key: "unit", label: "وحدة القياس", group: null },
  { key: "countDate", label: "تاريخ الجرد", group: null },
  { key: "liveAtDate", label: "الآني", group: "date", title: "الرصيد في آخر يوم الجرد بكل المستندات، والفرق يُحسب منه" },
  { key: "postedAtDate", label: "المرحّل", group: "date", title: "الرصيد في آخر يوم الجرد بالمستندات المرحّلة فقط" },
  { key: "counted", label: "الكمية المحسوبة", group: null },
  { key: "difference", label: "الفرق", group: null },
  { key: "valueCost", label: "بالتكلفة", group: "value" },
  { key: "valueSale", label: "بسعر البيع", group: "value" },
  { key: "note", label: "ملحوظة", group: null },
  { key: "log", label: "السجل", group: null },
];
const DEFAULT_COLUMNS = COUNT_COLUMNS.map((column) => column.key);
/** How the chooser names a column, with its group. */
const fullName = (column: Column) => (column.group && column.group !== "value" ? `الرصيد الدفتري (${column.label}) حسب ${column.group === "today" ? "تاريخ اليوم" : "تاريخ الجرد"}` : column.group === "value" ? `قيمة الفرق ${column.label}` : column.label);

const amount = (value: string | number | null) => Number(value ?? 0).toLocaleString("en-US", { maximumFractionDigits: 3 });
const KINDS: Record<string, string> = {
  sales_invoice: "فاتورة مبيعات", sales_return: "مردود مبيعات", purchase_invoice: "فاتورة مشتريات", purchase_return: "مردود مشتريات",
  stock_voucher: "سند مخزني", inventory_count: "جرد", pos_order: "نقطة البيع",
};

type Props = {
  count: Count;
  items: Item[];
  isDraft: boolean;
  warehouseName: string;
  onCounted: (item: Item, value: string) => void;
  onNote: (item: Item, value: string) => void;
};

export default function CountLines({ count, items, isDraft, warehouseName, onCounted, onNote }: Props) {
  const utils = trpc.useUtils();
  const prefs = trpc.uiPrefs.get.useQuery(undefined, { staleTime: 60_000 });
  const savePrefs = trpc.uiPrefs.save.useMutation({ onSuccess: () => void utils.uiPrefs.get.invalidate() });
  const changePlace = trpc.inventoryCount.changePlace.useMutation({ onError: (e) => toast.error(e.message), onSettled: () => void utils.inventoryCount.get.invalidate() });
  const [shown, setShown] = useState<string[]>(DEFAULT_COLUMNS);
  const [movementsOf, setMovementsOf] = useState<Item | null>(null);
  useEffect(() => {
    const saved = (prefs.data?.prefs as { countColumns?: string[] } | undefined)?.countColumns;
    if (saved?.length) setShown(saved.filter((key) => DEFAULT_COLUMNS.includes(key)));
  }, [prefs.data]);
  // The columns shown, in the order the user put them.
  const columns = useMemo(() => shown.map((key) => COUNT_COLUMNS.find((column) => column.key === key)).filter((column): column is Column => !!column), [shown]);
  /** A hidden column comes back at the end; the order of the others stays. */
  const toggle = (key: string) => setShown((current) => (current.includes(key) ? current.filter((k) => k !== key) : [...current, key]));
  /** Moves a shown column one place before (-1) or after (+1). */
  const move = (key: string, by: -1 | 1) => setShown((current) => {
    const at = current.indexOf(key); const to = at + by;
    if (at < 0 || to < 0 || to >= current.length) return current;
    const next = [...current]; [next[at], next[to]] = [next[to], next[at]]; return next;
  });
  /** The chooser's list: the shown in their order, then the hidden. */
  const listed = [...columns, ...COUNT_COLUMNS.filter((column) => !shown.includes(column.key))];

  const day = count.countDate ?? "";
  const costOf = (i: Item) => (count.isPosted ? Number(i.unitCost) : i.currentCost);
  const atCost = (i: Item) => Number(i.difference) * costOf(i);
  const atSale = (i: Item) => Number(i.difference) * i.salePrice;
  const signed = (value: number) => <span dir="ltr" className={value > 0 ? "text-emerald-700" : value < 0 ? "text-red-700" : ""}>{value > 0 ? "+" : ""}{amount(value)}</span>;
  const place = (item: Item, change: { shelf?: string; order?: number | null }) => {
    if (item.productId && count.warehouseId) changePlace.mutate({ productId: item.productId, warehouseId: count.warehouseId, ...change });
  };

  const cell = (column: Column, item: Item) => {
    const difference = Number(item.difference);
    switch (column.key) {
      case "shelf": return <input key={item.shelf} className="count-note count-place" defaultValue={item.shelf} maxLength={60} placeholder="المكان" aria-label={`مكان ${item.productName}`}
        onBlur={(e) => { if (e.target.value.trim() !== item.shelf) place(item, { shelf: e.target.value }); }} />;
      case "turn": return <input key={item.turn ?? ""} className="count-input count-turn" inputMode="numeric" defaultValue={item.turn ?? ""} aria-label={`ترتيب ${item.productName}`}
        onBlur={(e) => { const v = e.target.value.trim(); const next = v === "" ? null : Math.max(0, Math.floor(Number(v))); if (v !== "" && !Number.isFinite(next)) { e.target.value = String(item.turn ?? ""); return; } if (next !== item.turn) place(item, { order: next }); }} />;
      case "liveToday": return <span className={item.liveQuantity !== Number(item.systemQuantity) ? "count-live-moved" : undefined}>{amount(item.liveQuantity)}</span>;
      case "postedToday": return amount(item.postedToday);
      case "unit": return item.unit;
      case "countDate": return <span className="font-mono whitespace-nowrap">{day}</span>;
      case "liveAtDate": return amount(item.systemQuantity);
      case "postedAtDate": return <span className={item.postedAtDate !== Number(item.systemQuantity) ? "count-live-moved" : undefined}>{amount(item.postedAtDate)}</span>;
      case "counted": return isDraft
        ? <input key={item.actualQuantity} type="text" inputMode="decimal" aria-label={`الكمية المحسوبة ${item.productName}`} defaultValue={Number(item.actualQuantity)} className="count-input"
            onBlur={(e) => { const v = e.target.value.trim(); if (v === "" || !(Number(v) >= 0)) e.target.value = String(Number(item.actualQuantity)); else if (Number(v) !== Number(item.actualQuantity)) onCounted(item, v); }} />
        : amount(item.actualQuantity);
      case "difference": return <>{signed(difference)}{difference !== 0 && <span className="count-kind">{difference > 0 ? "زيادة" : "عجز"}</span>}</>;
      case "valueCost": return difference ? signed(atCost(item)) : "";
      case "valueSale": return difference ? signed(atSale(item)) : "";
      case "note": return isDraft
        ? <input key={item.note ?? ""} type="text" maxLength={500} aria-label={`ملحوظة ${item.productName}`} defaultValue={item.note ?? ""} className="count-note"
            onBlur={(e) => { if (e.target.value.trim() !== (item.note ?? "")) onNote(item, e.target.value); }} />
        : item.note;
      case "log": return item.productId ? <button type="button" className="count-log" onClick={() => setMovementsOf(item)}><History className="h-3.5 w-3.5" /> السجل</button> : null;
      default: return null;
    }
  };
  const numeric = new Set(["liveToday", "postedToday", "liveAtDate", "postedAtDate", "counted", "difference", "valueCost", "valueSale", "turn"]);

  // The header: a grouped column sits under its group's title; the others span both rows.
  const headTop: Array<{ key: string; label: string; span: number; rows: number; title?: string }> = [];
  for (const column of [{ key: "product", label: "المنتج", group: null } as Column, ...columns]) {
    const last = headTop[headTop.length - 1];
    if (column.group && last?.key === `group:${column.group}`) last.span += 1;
    else if (column.group) headTop.push({ key: `group:${column.group}`, label: GROUPS[column.group], span: 1, rows: 1 });
    else headTop.push({ key: column.key, label: column.label, span: 1, rows: 2, title: column.title });
  }

  const totalCost = items.reduce((sum, i) => sum + atCost(i), 0);
  const totalSale = items.reduce((sum, i) => sum + atSale(i), 0);
  const saveDefault = () => savePrefs.mutate({ countColumns: shown }, { onSuccess: () => toast.success("اتحفظ العرض، وهيفتح معاك كده كل مرة") });
  const resetDefault = () => { setShown(DEFAULT_COLUMNS); savePrefs.mutate({ countColumns: DEFAULT_COLUMNS }); };

  /** The count sheet: the lines shown, in their order, with the columns shown. Hide the balances for a blind sheet. */
  const printSheet = () => {
    const printable = columns.filter((column) => column.key !== "log");
    const escape = (text: unknown) => String(text ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]!));
    const text = (column: Column, item: Item) => {
      switch (column.key) {
        case "shelf": return item.shelf; case "turn": return item.turn ?? ""; case "unit": return item.unit; case "countDate": return day;
        case "liveToday": return amount(item.liveQuantity); case "postedToday": return amount(item.postedToday);
        case "liveAtDate": return amount(item.systemQuantity); case "postedAtDate": return amount(item.postedAtDate);
        // A draft is counted on the sheet: its box is left to be written in.
        case "counted": return isDraft ? "" : amount(item.actualQuantity);
        case "difference": return isDraft ? "" : amount(item.difference);
        case "valueCost": return isDraft || !Number(item.difference) ? "" : amount(atCost(item));
        case "valueSale": return isDraft || !Number(item.difference) ? "" : amount(atSale(item));
        case "note": return item.note ?? "";
        default: return "";
      }
    };
    const blind = !printable.some((column) => ["liveToday", "postedToday", "liveAtDate", "postedAtDate"].includes(column.key));
    const html = `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>ورقة جرد ${escape(count.countNumber)}</title>
<style>body{font-family:Tahoma,Arial,sans-serif;margin:16px;color:#000}h1{font-size:18px;margin:0 0 4px}p{margin:0 0 10px;font-size:12px}
table{width:100%;border-collapse:collapse;font-size:12px}th,td{border:1px solid #444;padding:5px 6px;text-align:right}th{background:#eee}
td.box{min-width:90px}td.n{text-align:left;direction:ltr}.sign{margin-top:28px;display:flex;justify-content:space-between;font-size:12px}</style></head><body>
<h1>ورقة جرد ${escape(count.countNumber)}${blind ? " (عمياء)" : ""}</h1>
<p>المخزن: ${escape(warehouseName)} — تاريخ الجرد: ${escape(day)} — عدد الأصناف: ${items.length}</p>
<table><thead><tr><th>م</th><th>المنتج</th>${printable.map((column) => `<th>${escape(fullName(column))}</th>`).join("")}</tr></thead><tbody>
${items.map((item, index) => `<tr><td>${index + 1}</td><td>${escape(item.productCode ? `[${item.productCode}] ` : "")}${escape(item.productName)}</td>${printable.map((column) => `<td class="${column.key === "counted" ? "box" : numeric.has(column.key) ? "n" : ""}">${escape(text(column, item))}</td>`).join("")}</tr>`).join("")}
</tbody></table><div class="sign"><span>اسم القائم بالعد: ..................</span><span>التوقيع: ..................</span><span>المراجع: ..................</span></div></body></html>`;
    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;width:0;height:0;border:0;left:0;bottom:0";
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    doc.open(); doc.write(html); doc.close();
    setTimeout(() => { frame.contentWindow?.focus(); frame.contentWindow?.print(); setTimeout(() => frame.remove(), 1000); }, 150);
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={printSheet} title="يطبع الأسطر الظاهرة بنفس الترتيب والأعمدة الظاهرة الآن (أخفِ أعمدة الرصيد لورقة جرد عمياء)"><Printer className="h-4 w-4" /> طباعة ورقة الجرد</Button>
        <Button size="sm" variant="ghost" onClick={saveDefault} disabled={savePrefs.isPending} title="الأعمدة الظاهرة الآن تفتح معك في كل مرة، من أي جهاز"><Pin className="h-4 w-4" /> حفظ كعرض افتراضي</Button>
        <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={resetDefault} title="يرجّع الأعمدة الأصلية"><RotateCcw className="h-4 w-4" /> العرض الأصلي</Button>
      </div>
      <div className="count-table-wrap">
        <table className="count-table">
          <thead>
            <tr>
              {headTop.map((head) => <th key={head.key} colSpan={head.span} rowSpan={head.rows} title={head.title} className={head.rows === 1 ? "count-group" : undefined}>{head.label}</th>)}
              <th rowSpan={2} className="count-chooser-cell">
                <Popover>
                  <PopoverTrigger asChild>
                    <button type="button" className="count-chooser" aria-label="إظهار أو إخفاء الأعمدة" title="إظهار أو إخفاء الأعمدة"><SlidersHorizontal className="h-4 w-4" /></button>
                  </PopoverTrigger>
                  <PopoverContent align="end" className="w-72 p-1" dir="rtl">
                    <div className="max-h-80 overflow-y-auto" role="group" aria-label="أعمدة الجرد">
                      {listed.map((column) => {
                        const at = shown.indexOf(column.key);
                        return (
                          <div key={column.key} className="flex items-center gap-1 rounded px-2 py-1 text-[12px] hover:bg-muted">
                            <label className="flex flex-1 cursor-pointer items-center gap-2">
                              <input type="checkbox" checked={at >= 0} onChange={() => toggle(column.key)} />
                              {fullName(column)}
                            </label>
                            {at >= 0 && <>
                              <button type="button" aria-label={`${fullName(column)}: قبل`} title="مكانه قبل" disabled={at === 0} onClick={() => move(column.key, -1)} className="rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground disabled:opacity-30"><ArrowUp className="h-3.5 w-3.5" /></button>
                              <button type="button" aria-label={`${fullName(column)}: بعد`} title="مكانه بعد" disabled={at === shown.length - 1} onClick={() => move(column.key, 1)} className="rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground disabled:opacity-30"><ArrowDown className="h-3.5 w-3.5" /></button>
                            </>}
                          </div>
                        );
                      })}
                    </div>
                  </PopoverContent>
                </Popover>
              </th>
            </tr>
            <tr>{columns.filter((column) => column.group).map((column) => <th key={column.key} title={column.title}>{column.label}</th>)}</tr>
          </thead>
          <tbody>
            {!items.length && <tr><td colSpan={columns.length + 2} className="count-empty">لا توجد أصناف</td></tr>}
            {items.map((item) => (
              <tr key={item.id} className={Number(item.difference) ? "count-diff" : undefined}>
                <td className="count-product">{item.productCode && <span className="count-code">[{item.productCode}]</span>} {item.productName}</td>
                {columns.map((column) => <td key={column.key} className={numeric.has(column.key) ? "num" : undefined}>{cell(column, item)}</td>)}
                <td />
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>الإجمالي ({items.length} صنف، منها {items.filter((i) => Number(i.difference) !== 0).length} بفرق)</td>
              {columns.map((column) => <td key={column.key} className="num">{column.key === "valueCost" ? signed(totalCost) : column.key === "valueSale" ? signed(totalSale) : ""}</td>)}
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
      {movementsOf && count.warehouseId && <Movements item={movementsOf} warehouseId={count.warehouseId} warehouseName={warehouseName} countDate={day} onClose={() => setMovementsOf(null)} />}
    </div>
  );
}

/** «كشف حركة الصنف» in the count's warehouse. */
function Movements({ item, warehouseId, warehouseName, countDate, onClose }: { item: Item; warehouseId: number; warehouseName: string; countDate: string; onClose: () => void }) {
  const { data, isLoading, error } = trpc.inventoryCount.movements.useQuery({ productId: item.productId!, warehouseId });
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto" dir="rtl">
        <DialogHeader><DialogTitle>كشف حركة الصنف: {item.productName} — {warehouseName}</DialogTitle></DialogHeader>
        {error && <p className="text-sm text-destructive">{error.message}</p>}
        {isLoading ? <p className="text-sm text-muted-foreground">جاري التحميل...</p> : data && (
          <table className="count-table">
            <thead><tr><th>التاريخ</th><th>المستند</th><th>الرقم</th><th>وارد</th><th>صادر</th><th>الرصيد</th><th>الحالة</th></tr></thead>
            <tbody>
              <tr><td colSpan={5}>رصيد سابق</td><td className="num">{amount(data.opening)}</td><td /></tr>
              {data.lines.map((line) => (
                <tr key={line.id} className={line.date > countDate ? "count-after" : undefined}>
                  <td className="font-mono">{line.date}</td><td>{KINDS[line.kind] ?? line.kind}</td><td className="font-mono">{line.number}</td>
                  <td className="num">{line.quantity > 0 ? amount(line.quantity) : ""}</td><td className="num">{line.quantity < 0 ? amount(-line.quantity) : ""}</td>
                  <td className="num">{amount(line.balance)}</td><td>{line.posted ? "مرحّل" : "غير مرحّل"}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td colSpan={5}>الرصيد الآن</td><td className="num">{amount(data.live)}</td><td /></tr></tfoot>
          </table>
        )}
        <p className="text-xs text-muted-foreground">الحركات اللي بعد تاريخ الجرد ({countDate}) بلون باهت: مش داخلة في رصيد تاريخ الجرد.</p>
      </DialogContent>
    </Dialog>
  );
}
