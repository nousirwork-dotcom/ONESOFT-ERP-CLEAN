import { useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import type { Column, Grid, ItemsTable } from "@/shared/lib/designTables";

const FIELD = "h-8 w-full rounded-md border border-input bg-background px-2 text-xs";
function Window({ title, done, ready, onDone, onClose, children }: { title: string; done: string; ready: boolean; onDone: () => void; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-6" onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <form role="dialog" aria-modal="true" aria-label={title} className="flex max-h-full w-fit max-w-full flex-col gap-4 overflow-auto rounded-2xl bg-card p-5 shadow-2xl" onSubmit={e => { e.preventDefault(); if (ready) onDone(); }}>
        <h2 className="text-base font-semibold">{title}</h2>{children}<div className="flex gap-2"><Button type="submit" disabled={!ready}>{done}</Button><Button type="button" variant="outline" onClick={onClose}>إلغاء</Button></div>
      </form>
    </div>);
}
const Num = ({ label, value, min, max, step = 1, onChange, autoFocus }: { label: string; value: number; min: number; max: number; step?: number; autoFocus?: boolean; onChange: (value: number) => void }) => <label className="block space-y-1 text-xs"><span>{label}</span><Input type="number" dir="ltr" required autoFocus={autoFocus} min={min} max={max} step={step} className="h-8 w-full text-xs" value={Number.isFinite(value) ? value : ""} onChange={e => onChange(e.target.valueAsNumber)} /></label>;
const Tint = ({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) => <label className="block space-y-1 text-xs"><span>{label}</span><input type="color" className="block h-8 w-full rounded border" value={value} onChange={e => onChange(e.target.value)} /></label>;
const inside = (value: number, min: number, max: number) => value >= min && value <= max;

export function GridWindow({ width, onDone, onClose }: { width: number; onDone: (grid: Grid) => void; onClose: () => void }) {
  const [g, setG] = useState<Grid>({ rows: 3, cols: 3, width: Math.round(Math.min(width - 8, 190)), row: 8, head: true, fill: "#F2F2F2", line: 0.2, color: "#c3c7cd" }); const set = (values: Partial<Grid>) => setG(now => ({ ...now, ...values }));
  const ready = Number.isInteger(g.rows) && inside(g.rows, 1, 20) && Number.isInteger(g.cols) && inside(g.cols, 1, 10) && inside(g.width, 10, width) && inside(g.row, 3, 60) && inside(g.line, 0, 3);
  return <Window title="إدراج جدول" done="إدراج" ready={ready} onDone={() => onDone(g)} onClose={onClose}>
    <div className="grid w-80 grid-cols-2 gap-3"><Num autoFocus label="عدد الصفوف" min={1} max={20} value={g.rows} onChange={rows => set({ rows })} /><Num label="عدد الأعمدة" min={1} max={10} value={g.cols} onChange={cols => set({ cols })} /><Num label="عرض الجدول (مم)" min={10} max={Math.floor(width)} value={g.width} onChange={value => set({ width: value })} /><Num label="ارتفاع الصف (مم)" min={3} max={60} step={0.5} value={g.row} onChange={row => set({ row })} /><Num label="سمك الخطوط (مم)" min={0} max={3} step={0.1} value={g.line} onChange={line => set({ line })} /><Tint label="لون الخطوط" value={g.color} onChange={color => set({ color })} />
      <label className="flex items-center gap-2 self-end pb-2 text-xs"><input type="checkbox" checked={g.head} onChange={e => set({ head: e.target.checked })} />صف عناوين مظلل</label>{g.head && <Tint label="لون التظليل" value={g.fill} onChange={fill => set({ fill })} />}</div>
    <p className="max-w-80 text-xs text-muted-foreground">انقر نقرًا مزدوجًا على أي خلية للكتابة فيها أو تقسيمها أو تغيير عرضها.</p>
  </Window>;
}

/** The items' table: which columns, in what order and how wide. */
export function ItemsWindow({ start, page, fields, onDone, onClose }: { start: ItemsTable; page: number; fields: Array<{ code: string; label: string }>; onDone: (table: ItemsTable) => void; onClose: () => void }) {
  const [t, setT] = useState(start); const set = (values: Partial<ItemsTable>) => setT(now => ({ ...now, ...values })); const columns = t.columns; const room = page - (page > 100 ? 20 : 4); const total = Math.round(columns.reduce((sum, c) => sum + (c.width || 0), 0) * 10) / 10;
  const col = (i: number, values: Partial<Column>) => set({ columns: columns.map((c, x) => (x === i ? { ...c, ...values } : c)) }); const move = (i: number, by: number) => { const next = [...columns]; [next[i], next[i + by]] = [next[i + by], next[i]]; set({ columns: next }); };
  const add = () => { const free = fields.find(f => !columns.some(c => c.field === f.code)) ?? fields[0]; set({ columns: [...columns, { field: free.code, title: free.label, width: 20, align: "center" }] }); };
  const fit = () => { let left = room; set({ columns: columns.map((c, i) => { const width = i === columns.length - 1 ? Math.round(left * 10) / 10 : Math.round(((c.width || 10) * room * 10) / total) / 10; left -= width; return { ...c, width }; }) }); };
  const ready = columns.length > 0 && columns.length <= 20 && columns.every(c => inside(c.width, 3, 300)) && total <= page && inside(t.head, 4, 60) && inside(t.row, 3, 60) && inside(t.size, 4, 30); const small = "h-8 w-8 shrink-0";
  return <Window title="جدول الأصناف" done="تطبيق" ready={ready} onDone={() => onDone(t)} onClose={onClose}>
    <table className="text-xs"><thead><tr className="text-right">{["الحقل", "العنوان", "العرض (مم)", "المحاذاة", ""].map((head, i) => <th key={i} className="px-1 pb-1 font-semibold">{head}</th>)}</tr></thead><tbody>{columns.map((c, i) => <tr key={i}>
      <td className="w-48 p-1"><select aria-label={`حقل العمود ${i + 1}`} className={FIELD} value={c.field} onChange={e => { const old = fields.find(f => f.code === c.field)?.label; const label = fields.find(f => f.code === e.target.value)?.label ?? ""; col(i, { field: e.target.value, ...(!c.title || c.title === old ? { title: label } : {}) }); }}>{!fields.some(f => f.code === c.field) && <option value={c.field}>{c.field}</option>}{fields.map(f => <option key={f.code} value={f.code}>{f.label}</option>)}</select></td>
      <td className="w-48 p-1"><textarea aria-label={`عنوان العمود ${i + 1}`} rows={Math.min(3, c.title.split("\n").length)} maxLength={200} className="block w-full resize-none rounded-md border border-input bg-background px-2 py-1.5 text-xs" value={c.title} onChange={e => col(i, { title: e.target.value })} /></td>
      <td className="w-20 p-1"><Input aria-label={`عرض العمود ${i + 1}`} type="number" dir="ltr" required min={3} max={300} step={0.1} className="h-8 text-xs" value={Number.isFinite(c.width) ? c.width : ""} onChange={e => col(i, { width: e.target.valueAsNumber })} /></td>
      <td className="w-20 p-1"><select aria-label={`محاذاة العمود ${i + 1}`} className={FIELD} value={c.align} onChange={e => col(i, { align: e.target.value as Column["align"] })}><option value="right">يمين</option><option value="center">وسط</option><option value="left">يسار</option></select></td>
      <td className="p-1"><div className="flex gap-1"><Button type="button" size="icon" variant="ghost" className={small} aria-label="إلى اليمين" title="إلى اليمين" disabled={!i} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></Button><Button type="button" size="icon" variant="ghost" className={small} aria-label="إلى اليسار" title="إلى اليسار" disabled={i === columns.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></Button><Button type="button" size="icon" variant="ghost" className={`${small} text-destructive`} aria-label="حذف العمود" title="حذف العمود" onClick={() => set({ columns: columns.filter((_, x) => x !== i) })}><Trash2 className="h-4 w-4" /></Button></div></td></tr>)}</tbody></table>
    <div className="flex flex-wrap items-center gap-2 text-xs"><Button type="button" size="sm" variant="outline" className="h-8 text-xs" disabled={!fields.length || columns.length >= 20} onClick={add}><Plus className="ml-1 h-4 w-4" />إضافة عمود</Button><Button type="button" size="sm" variant="outline" className="h-8 text-xs" disabled={!columns.length} onClick={fit}>ملء عرض الصفحة</Button><span className={total > page ? "text-destructive" : "text-muted-foreground"}>المجموع {total} من {page} مم</span></div>
    <div className="grid grid-cols-4 gap-3"><label className="block space-y-1 text-xs"><span>خطوط الجدول</span><select className={FIELD} value={t.rules} onChange={e => set({ rules: e.target.value as ItemsTable["rules"] })}><option value="grid">شبكة كاملة</option><option value="rows">أفقية فقط</option><option value="none">بدون خطوط</option></select></label><Num label="ارتفاع العناوين (مم)" min={4} max={60} step={0.5} value={t.head} onChange={head => set({ head })} /><Num label="ارتفاع السطر (مم)" min={3} max={60} step={0.5} value={t.row} onChange={row => set({ row })} /><Num label="حجم الخط" min={4} max={30} step={0.5} value={t.size} onChange={size => set({ size })} /><Tint label="خلفية العناوين" value={t.fill} onChange={fill => set({ fill })} /><Tint label="لون العناوين" value={t.color} onChange={color => set({ color })} /><Tint label="لون الخطوط" value={t.line} onChange={line => set({ line })} /></div>
    <p className="text-xs text-muted-foreground">يُعاد رسم جدول الأصناف بالكامل، ويمكن التراجع بـ Ctrl+Z.</p>
  </Window>;
}
