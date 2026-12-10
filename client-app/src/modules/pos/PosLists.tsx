import { useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { withNote } from "@/shared/lib/posSettings";
import { trpc } from "@/shared/lib/trpc";
import { Box, money, useUnsaved } from "./parts";

/** The organization's lists, as the till reads them: kept for a day, so the till still has them offline. */
export const usePosLists = () => trpc.pos.lists.useQuery(undefined, { staleTime: 60_000, gcTime: 86_400_000 });

/** «نماذج الملاحظات»: the ready notes, in the order the till shows them. */
export function NotesForm({ onClose }: { onClose: () => void }) {
  const { data } = usePosLists(); const [typed, setTyped] = useState<string[] | null>(null); const notes = typed ?? data?.notes ?? [];
  return <ListForm title="نماذج الملاحظات" hint="ملاحظات جاهزة يختارها الكاشير بضغطة في ملاحظة الصنف وملاحظة المطبخ والملاحظة الداخلية وملاحظة العميل، بدل كتابتها."
    rows={notes} setRows={setTyped} changed={typed !== null} onClose={onClose} blank="" save={rows => ({ notes: rows.map(r => r.trim()) })}
    cell={(value, put, i) => <Input aria-label={`الملاحظة ${i + 1}`} maxLength={100} value={value} onChange={e => put(e.target.value)} />} />;
}

/** «العملات المعدنية والأوراق النقدية»: the ones a drawer is counted by. */
export function CashForm({ onClose }: { onClose: () => void }) {
  const { data } = usePosLists(); const [typed, setTyped] = useState<number[] | null>(null); const values = typed ?? data?.denominations ?? [];
  return <ListForm title="العملات المعدنية والأوراق النقدية" hint="الفئات التي يعدّ بها الكاشير النقد عند فتح الكاشير وإغلاقه: يكتب عدد كل فئة ويجمعها البرنامج."
    rows={values} setRows={setTyped} changed={typed !== null} onClose={onClose} blank={0} save={rows => ({ denominations: [...rows].sort((a, b) => a - b) })}
    cell={(value, put, i) => <Input aria-label={`الفئة ${i + 1}`} type="number" min={0.01} step="0.01" dir="ltr" value={value || ""} onChange={e => put(Number(e.target.value))} />} />;
}

function ListForm<T>({ title, hint, rows, setRows, changed, onClose, blank, save, cell }: { title: string; hint: string; rows: T[]; setRows: (rows: T[] | null) => void; changed: boolean; onClose: () => void; blank: T; save: (rows: T[]) => { notes?: string[]; denominations?: number[] }; cell: (value: T, put: (value: T) => void, i: number) => React.ReactNode }) {
  const utils = trpc.useUtils(); useUnsaved(changed);
  const saving = trpc.pos.saveLists.useMutation({ onSuccess: async () => { toast.success("تم الحفظ"); await utils.pos.lists.invalidate(); setRows(null); }, onError: e => toast.error(e.message) });
  const move = (i: number, by: number) => { const next = [...rows]; [next[i], next[i + by]] = [next[i + by], next[i]]; setRows(next); };
  return <div className="mx-auto max-w-2xl space-y-4">
    <div><h2 className="text-lg font-semibold">{title}</h2><p className="text-sm text-muted-foreground">{hint}</p></div>
    <div className="space-y-2 rounded-xl border bg-card p-4">
      {rows.length === 0 && <p className="text-sm text-muted-foreground">لا توجد عناصر.</p>}
      {rows.map((value, i) => <div key={i} className="flex items-center gap-2">
        <span className="w-6 text-center text-xs text-muted-foreground">{i + 1}</span>
        <div className="flex-1">{cell(value, next => setRows(rows.map((one, k) => (k === i ? next : one))), i)}</div>
        <Button type="button" size="icon" variant="ghost" aria-label="تحريك لأعلى" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-4 w-4" /></Button>
        <Button type="button" size="icon" variant="ghost" aria-label="تحريك لأسفل" disabled={i === rows.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-4 w-4" /></Button>
        <Button type="button" size="icon" variant="ghost" aria-label={`حذف ${i + 1}`} onClick={() => setRows(rows.filter((_, k) => k !== i))}><Trash2 className="h-4 w-4 text-destructive" /></Button>
      </div>)}
      <Button type="button" variant="outline" size="sm" onClick={() => setRows([...rows, blank])}><Plus className="h-4 w-4" />إضافة</Button>
    </div>
    <div className="flex gap-2"><Button type="button" disabled={!changed || saving.isPending} onClick={() => saving.mutate(save(rows))}>{saving.isPending ? "جاري الحفظ..." : "حفظ"}</Button><Button type="button" variant="outline" onClick={onClose}>رجوع</Button></div>
  </div>;
}

/** The ready notes under a note field: a press adds one to what is written. */
export function NotePicks({ value, onPick }: { value: string; onPick: (text: string) => void }) {
  const { data } = usePosLists(); if (!data?.notes.length) return null;
  return <div className="flex flex-wrap gap-1.5" role="group" aria-label="ملاحظات جاهزة">{data.notes.map(note => <button key={note} type="button" className="rounded-full border border-primary/40 bg-primary/5 px-3 py-1 text-sm text-primary hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring" onClick={() => onPick(withNote(value, note))}>{note}</button>)}</div>;
}

/** Counting the drawer by its banknotes and coins: the total goes in the amount field. */
export function CashCount({ onDone, onClose }: { onDone: (total: number) => void; onClose: () => void }) {
  const { data } = usePosLists(); const [counts, setCounts] = useState<Record<string, number>>({});
  const total = Math.round((data?.denominations ?? []).reduce((sum, v) => sum + v * (counts[v] || 0), 0) * 100) / 100;
  return <Box title="عدّ النقد بالفئات" onClose={onClose} foot={<><Button type="button" onClick={() => onDone(total)}>اعتماد {money(total)}</Button><Button type="button" variant="outline" onClick={() => setCounts({})}>تصفير</Button><Button type="button" variant="outline" onClick={onClose}>إلغاء</Button></>}>
    <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">{[...(data?.denominations ?? [])].reverse().map((v, i) => <label key={v} className="flex items-center gap-2 text-sm"><span dir="ltr" className="w-14 text-left font-semibold">{v < 1 ? v.toFixed(2) : v}</span><span className="text-muted-foreground">×</span>
      <Input autoFocus={i === 0} aria-label={`عدد فئة ${v}`} type="number" min={0} step={1} dir="ltr" className="h-9" value={counts[v] || ""} onChange={e => setCounts(now => ({ ...now, [v]: Math.max(0, Math.floor(Number(e.target.value) || 0)) }))} /></label>)}</div>
    <p className="text-left text-base">الإجمالي <b dir="ltr">{money(total)}</b></p>
  </Box>;
}

/** «عدّ بالفئات» beside a cash amount: opens the count, and its total becomes the amount. */
export function CountButton({ onTotal }: { onTotal: (total: number) => void }) {
  const [open, setOpen] = useState(false);
  return <><Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>عدّ بالفئات</Button>{open && <CashCount onClose={() => setOpen(false)} onDone={total => { onTotal(total); setOpen(false); }} />}</>;
}
