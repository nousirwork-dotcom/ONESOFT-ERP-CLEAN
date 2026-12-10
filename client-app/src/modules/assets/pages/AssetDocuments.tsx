import { AssetSchedule } from "./AssetReports";
import { PeriodPresets } from "@/shared/components/PeriodPresets";
import { Fragment, useState, type ReactNode } from "react";
import { CalendarRange, CheckCircle2, FileText, Pencil, Plus, Printer, Trash2, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { FormSection, FormWindow, ListTable, type FormRecords } from "@/shared/components/FormWindow";
import DateSegmentInput from "@/shared/components/DateSegmentInput";
import { trpc } from "@/shared/lib/trpc";
import { AccountSelect, Badge, BranchSelect, Card, DateField, endOfLastMonth, Field, FIELD, GroupSelect, KIND_NAMES, money, Page, printReport, today, type Asset, type DocKind } from "./parts";

const failed = (e: { message: string }) => toast.error(e.message);
type Line = { assetId: number; code: string; name: string; amount: number; newLifeMonths: number | null; newSalvage: number | null; newStartDate?: string | null; newMethod?: "straight" | "declining" | null; newBasis?: "day" | "month" | "usage" | null; hours?: number | null; additionLifeMonths?: number | null; newRate?: number | null; note: string; from?: string | null; to?: string | null };
type Draft = { id?: number; journalId?: number | null; kind: DocKind; date: string; warehouseId: number | null; description: string; counterAccountId: number | null; proceeds: number; lines: Line[]; posted?: boolean; number?: string; entryNumber?: string | null };

const HINTS: Record<DocKind, string> = {
  properties: "يغيّر إهلاك الأصل من تاريخه: العمر الافتراضي، أو تاريخ بداية الإهلاك، أو قيمته كخردة، والطريقة القسط الثابت أو المتناقص، وحساب الإهلاك باليوم أو بالشهر. ويغيّر تكلفته أيضًا (إضافة أو تخفيض)، تغيير التكلفة يُقيَّد على حساب الأصل مقابل الحساب الذي تختاره.",
  depreciation: "يحسب إهلاك الأصول المختارة حتى تاريخ المستند، من اليوم التالي لآخر إهلاك لكل أصل، ويُقيَّد على مصروف الإهلاك ومجمعه.",
  disposal: "يُخرج الأصل من الدفاتر ببيعه أو إتلافه: يُقفل تكلفته ومجمع إهلاكه، ويُثبت الثمن والربح أو الخسارة. رحّل إهلاكه حتى تاريخ التخلص أولًا.",
};

const METHODS: Record<string, string> = { straight: "القسط الثابت", declining: "القسط المتناقص" };
const BASES: Record<string, string> = { day: "باليوم", month: "بالشهر", usage: "بساعات التشغيل" };

/** «جدول إهلاك الأصل» from a document: one of its assets, in full. */
function ScheduleWindow({ assets, assetId, onPick, onClose }: { assets: Asset[]; assetId: number; onPick: (id: number) => void; onClose: () => void }) {
  const asset = assets.find(a => a.id === assetId);
  return <div role="dialog" aria-modal="true" aria-label="جدول إهلاك الأصل" dir="rtl" className="fixed inset-0 z-[9500] flex items-center justify-center bg-black/40 p-4" onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
    <div className="flex max-h-full w-full max-w-4xl flex-col rounded-2xl bg-card shadow-2xl">
      <div className="flex items-center gap-3 border-b px-5 py-3"><h2 className="flex-1 font-semibold">جدول إهلاك الأصل</h2>
        {assets.length > 1 && <select aria-label="الأصل" className={`${FIELD} !w-72`} value={assetId} onChange={e => onPick(Number(e.target.value))}>{assets.map(a => <option key={a.id} value={a.id}>{a.code} - {a.name}</option>)}</select>}
        <Button type="button" size="icon" variant="ghost" aria-label="إغلاق" autoFocus onClick={onClose}><X className="h-5 w-5" /></Button></div>
      <div className="flex-1 overflow-auto p-5">{asset ? <><p className="mb-3 font-semibold"><span className="font-mono">{asset.code}</span> {asset.name}</p><AssetSchedule asset={asset} /></> : <p className="text-sm text-muted-foreground">الأصل غير موجود.</p>}</div>
    </div>
  </div>;
}

/** One document: its head, its assets, and what it does once posted. */
function DocumentWindow({ start, records, onNew, onClose }: { start: Draft; records?: FormRecords; onNew?: () => void; onClose: () => void }) {
  const utils = trpc.useUtils(); const [doc, setDoc] = useState(start); const set = (values: Partial<Draft>) => setDoc(now => ({ ...now, ...values }));
  const { data: assets } = trpc.fixedAssets.list.useQuery({});
  const { data: due } = trpc.fixedAssets.dueDepreciation.useQuery({ to: doc.date, assetIds: doc.lines.map(l => l.assetId), except: doc.id }, { enabled: doc.kind !== "disposal" && !doc.posted && doc.lines.length > 0 && /^\d{4}-\d{2}-\d{2}$/.test(doc.date) });
  const refresh = async () => { await utils.fixedAssets.invalidate(); };
  const save = trpc.fixedAssets.saveDocument.useMutation({ onError: failed });
  const post = trpc.fixedAssets.post.useMutation({ onError: failed }); const unpost = trpc.fixedAssets.unpost.useMutation({ onError: failed });
  const [adding, setAdding] = useState(""); const [viewing, setViewing] = useState<number | null>(null);
  const free = (assets ?? []).filter(a => !a.disposedOn && !doc.lines.some(l => l.assetId === a.id));
  /** An asset's line; a properties document starts from what the asset is now, to be changed where it changes. */
  const lineFor = (a: Asset): Line => ({ assetId: a.id, code: a.code, name: a.name, amount: doc.kind === "disposal" ? a.bookValue : 0, newLifeMonths: null, newSalvage: null, note: "",
    ...(doc.kind === "properties" ? { newMethod: a.method, newBasis: a.basis, newRate: a.method === "declining" ? a.rate : null, newLifeMonths: a.lifeMonths, newStartDate: a.startDate, newSalvage: a.salvage } : {}) });
  const add = (id: number) => { const a = assets?.find(x => x.id === id); if (!a) return; set({ lines: [...doc.lines, lineFor(a)] }); setAdding(""); };
  const addAllDue = () => set({ lines: [...doc.lines, ...free.map(lineFor)] });
  /** What is missing before the document may be saved, said for its asset and field; "" when nothing is. */
  const missing = (): string => {
    if (!doc.description.trim()) return "أدخل البيان";
    if (!doc.lines.length) return "أضف أصلًا واحدًا على الأقل";
    if (doc.kind !== "properties") return "";
    for (const l of doc.lines) {
      const what = !l.newMethod ? "طريقة الإهلاك" : !l.newBasis ? "حساب الإهلاك" : l.newMethod === "declining" && !l.newRate ? "النسبة السنوية" : !l.newLifeMonths ? "العمر الافتراضي" : !l.newStartDate || !/^\d{4}-\d{2}-\d{2}$/.test(l.newStartDate) ? "تاريخ بداية الإهلاك" : l.newSalvage === null || l.newSalvage === undefined || Number.isNaN(l.newSalvage) ? "قيمة الأصل كخردة" : "";
      if (what) return `أدخل ${what} للأصل ${l.code}`;
    }
    if (doc.lines.some(l => l.amount) && !doc.counterAccountId) return "اختر الحساب المقابل لتغيير القيمة";
    return "";
  };
  const line = (i: number, values: Partial<Line>) => set({ lines: doc.lines.map((l, x) => (x === i ? { ...l, ...values } : l)) });
  /** A machine's share follows the hours typed, as the server will count it: what is left over the normal hours left. */
  const amountOf = (l: Line) => { if (doc.kind !== "depreciation" || doc.posted) return l.amount; const d = due?.find(x => x.assetId === l.assetId); if (!d) return 0; const u = d.usage; if (!u) return d.amount; if (u.last) return u.left; return l.hours && u.normalLeft > 0 ? Math.min(u.left, Math.round(((u.left * l.hours) / u.normalLeft) * 100) / 100) : 0; };
  const total = doc.lines.reduce((s, l) => s + amountOf(l), 0);
  const store = async () => { const gap = missing(); if (gap) { toast.error(gap); throw new Error(gap); } const r = await save.mutateAsync({ id: doc.id, kind: doc.kind, date: doc.date, warehouseId: doc.warehouseId, description: doc.description, counterAccountId: doc.counterAccountId, proceeds: doc.proceeds, journalId: doc.id ? undefined : book, lines: doc.lines.map(({ assetId, amount, newLifeMonths, newSalvage, newStartDate, newMethod, newBasis, newRate, hours, additionLifeMonths, note }) => ({ assetId, amount, newLifeMonths, newSalvage, newStartDate: newStartDate ?? null, newMethod: newMethod ?? null, newBasis: newBasis ?? null, newRate: newRate ?? null, hours: hours ?? null, additionLifeMonths: amount > 0 ? additionLifeMonths ?? null : null, note })) }); set({ id: r.id }); await refresh(); return r.id; };
  const busy = save.isPending || post.isPending || unpost.isPending; const locked = !!doc.posted;
  const { data: books } = trpc.documentJournals.list.useQuery({ docTypes: [`asset_${doc.kind}`] }); const book = doc.journalId ?? (books?.length === 1 ? books[0].id : null);
  /** A new document's number, as its book will give it on saving. */
  const coming = (() => { const b = books?.find(x => x.id === book) ?? books?.[0]; if (!b) return ""; const seq = Math.min(b.currentSeq ? Math.max(b.currentSeq + (b.increment || 1), b.firstNumber) : b.firstNumber, b.lastNumber); return `${b.numberPrefix ?? ""}${b.includeYear ? `${new Date().getFullYear()}-` : ""}${String(seq).padStart(b.numDigits || 1, "0")}`; })();
  return (
    <FormWindow wide records={records ? { ...records, current: doc.id ?? null } : undefined} onNew={onNew} icon={FileText} title={`${KIND_NAMES[doc.kind]}${doc.number ? ` ${doc.number}` : ""}`} hint={HINTS[doc.kind]} saving={busy} disabled={locked} submitLabel="حفظ مسودة" onClose={onClose}
      onSubmit={() => void store().then(() => toast.success("تم حفظ المستند")).catch(() => undefined)}
      footer={<>
        {!locked && <Button type="button" variant="secondary" disabled={busy || !doc.lines.length} onClick={() => void store().then(id => post.mutateAsync({ id })).then(r => { toast.success(r.entryNumber ? `تم الترحيل، القيد ${r.entryNumber}` : "تم الترحيل"); return refresh(); }).then(onClose).catch(() => undefined)}><CheckCircle2 className="ml-1 h-4 w-4" />حفظ وترحيل</Button>}
        {locked && doc.id && <Button type="button" variant="outline" disabled={busy} onClick={() => { const reason = window.prompt("سبب فك الترحيل") ?? ""; void unpost.mutateAsync({ id: doc.id!, reason }).then(() => { toast.success("تم فك الترحيل"); set({ posted: false, entryNumber: null }); return refresh(); }).catch(() => undefined); }}><Undo2 className="ml-1 h-4 w-4" />فك الترحيل</Button>}
        {doc.entryNumber && <span className="text-sm text-muted-foreground">القيد: <b dir="ltr">{doc.entryNumber}</b></span>}
      </>}>
      {locked && <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">المستند مرحّل. لتعديله فك الترحيل أولًا.</p>}
      <FormSection title="بيانات المستند">
        <Field label="رقم المستند" hint={doc.number ? undefined : "يُعطى عند الحفظ"}><Input readOnly dir="ltr" className="bg-muted/40 text-right font-mono" aria-label="رقم المستند" value={doc.number || coming} /></Field>
        <Field label="الدفتر" hint={books && !books.length ? "أنشئ دفترًا لهذا المستند من إعدادات النظام ← دفاتر المستندات" : undefined}><select aria-label="الدفتر" className={FIELD} disabled={locked || !!doc.id} value={book ?? ""} onChange={e => set({ journalId: Number(e.target.value) || null })}><option value="">الدفتر الافتراضي{books?.[0] ? ` (${books[0].name})` : ""}</option>{books?.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
        <DateField label={doc.kind === "depreciation" ? "إهلاك حتى تاريخ" : "التاريخ"} value={doc.date} onChange={date => !locked && set({ date })} />
        <Field label="الفرع"><BranchSelect value={doc.warehouseId} onChange={warehouseId => !locked && set({ warehouseId })} empty="بدون فرع" /></Field>
        {doc.kind !== "depreciation" && <Field label={doc.kind === "disposal" ? "الحساب المستلم للثمن" : "الحساب المقابل لتغيير القيمة"} hint={doc.kind === "disposal" ? "صندوق أو بنك أو حساب المشتري" : "صندوق أو بنك أو مورد"}><AccountSelect label="الحساب المقابل" value={doc.counterAccountId} onChange={counterAccountId => !locked && set({ counterAccountId })} /></Field>}
        {doc.kind === "disposal" && <Field label="ثمن البيع" hint="صفر عند الإتلاف"><Input type="number" min={0} step="0.01" dir="ltr" disabled={locked} value={doc.proceeds || ""} onChange={e => set({ proceeds: Number(e.target.value) })} /></Field>}
        <Field label="البيان" wide><Input maxLength={500} disabled={locked} value={doc.description} onChange={e => set({ description: e.target.value })} /></Field>
      </FormSection>
      <div className="space-y-2">
        {(!locked || doc.lines.length > 0) && <div className="flex flex-wrap items-center gap-2">{!locked && <select aria-label="إضافة أصل" className={`${FIELD} !w-80`} value={adding} onChange={e => add(Number(e.target.value))}><option value="">إضافة أصل...</option>{free.map(a => <option key={a.id} value={a.id}>{a.code} - {a.name}</option>)}</select>}{!locked && doc.kind === "depreciation" && free.length > 0 && <Button type="button" variant="outline" size="sm" onClick={addAllDue}>كل الأصول</Button>}<Button type="button" variant="outline" size="sm" disabled={!doc.lines.length} onClick={() => setViewing(doc.lines[doc.lines.length - 1]?.assetId ?? null)}><CalendarRange className="h-4 w-4" />جدول إهلاك الأصل</Button></div>}
        {viewing && <ScheduleWindow assets={(assets ?? []).filter(a => doc.lines.some(l => l.assetId === a.id))} assetId={viewing} onPick={setViewing} onClose={() => setViewing(null)} />}
        <ListTable heads={doc.kind === "properties" ? ["الأصل", "طريقة الإهلاك", "حساب الإهلاك", "النسبة السنوية %", "العمر الافتراضي (شهر)", "تاريخ بداية الإهلاك", "قيمة الأصل كخردة", "تغيير التكلفة (+/-)", "ملاحظة", ""] : doc.kind === "depreciation" ? ["الأصل", "من", "إلى", "ساعات التشغيل", "الإهلاك", ""] : ["الأصل", "القيمة الدفترية", "ملاحظة", ""]} empty={!doc.lines.length && "أضف الأصول التي يخصها المستند."}>
          {doc.lines.map((l, i) => { const d = due?.find(x => x.assetId === l.assetId); const a = assets?.find(x => x.id === l.assetId); const changes = doc.kind === "properties"; return (<Fragment key={l.assetId}>
            {changes && <tr className="border-t bg-slate-100/80 text-xs dark:bg-white/5"><td className="p-2 align-top" rowSpan={2}><b className="font-mono">{l.code}</b> {l.name}<span className="mt-1 block text-[11px] font-normal text-muted-foreground">الصف الأول الحالي، والثاني التغيير</span></td>
              {a ? [METHODS[a.method], BASES[a.basis], a.method === "declining" ? `${a.rate}%` : "-", a.lifeMonths, a.startDate, money(a.salvage), money(a.cost)].map((v, k) => <td key={k} className="p-2 text-slate-600 dark:text-slate-300" dir={k >= 2 ? "ltr" : undefined}>{v}</td>) : <td colSpan={7} />}<td colSpan={2} className="p-2 text-[11px] text-muted-foreground">الحالي</td></tr>}
            <tr className={changes ? "" : "border-t"}>{!changes && <td className="p-2"><b className="font-mono">{l.code}</b> {l.name}</td>}
              {doc.kind === "properties" && <><td className="p-2"><select aria-label={`طريقة إهلاك ${l.code}`} className="h-8 w-32 rounded-md border border-input bg-background px-1.5 text-xs" disabled={locked} value={l.newMethod ?? ""} onChange={e => line(i, { newMethod: (e.target.value || null) as Line["newMethod"] })}><option value="">بدون تغيير</option><option value="straight">القسط الثابت</option><option value="declining">القسط المتناقص</option></select></td><td className="p-2"><select aria-label={`حساب إهلاك ${l.code}`} className="h-8 w-28 rounded-md border border-input bg-background px-1.5 text-xs" disabled={locked} value={l.newBasis ?? ""} onChange={e => line(i, { newBasis: (e.target.value || null) as Line["newBasis"] })}><option value="">بدون تغيير</option><option value="day">باليوم</option><option value="month">بالشهر</option><option value="usage">بساعات التشغيل</option></select></td><td className="p-2"><Input type="number" min={0.01} max={100} step="0.01" dir="ltr" className="h-8 w-24" disabled={locked} placeholder="بدون تغيير" value={l.newRate ?? ""} onChange={e => line(i, { newRate: e.target.value ? Number(e.target.value) : null })} /></td><td className="p-2"><Input type="number" min={1} max={1200} dir="ltr" className="h-8" disabled={locked} placeholder="بدون تغيير" value={l.newLifeMonths ?? ""} onChange={e => line(i, { newLifeMonths: e.target.value ? Number(e.target.value) : null })} /></td><td className="p-2"><div className="w-36"><DateSegmentInput value={l.newStartDate ?? ""} onChange={v => line(i, { newStartDate: v || null })} standalone disabled={locked} className="!h-8 w-full text-xs" /></div></td><td className="p-2"><Input type="number" min={0} step="0.01" dir="ltr" className="h-8" disabled={locked} placeholder="بدون تغيير" value={l.newSalvage ?? ""} onChange={e => line(i, { newSalvage: e.target.value === "" ? null : Number(e.target.value) })} /></td><td className="min-w-32 p-2"><Input type="number" step="0.01" dir="ltr" className="h-8" disabled={locked} placeholder="بدون" aria-label={`تغيير تكلفة ${l.code}`} value={l.amount || ""} onChange={e => line(i, { amount: Number(e.target.value) })} />{l.amount > 0 && <label className="mt-1 block text-[11px] text-muted-foreground">إهلاك الإضافة<select aria-label={`إهلاك إضافة ${l.code}`} className="mt-0.5 h-7 w-full rounded-md border border-input bg-background px-1 text-xs" disabled={locked} value={l.additionLifeMonths ? "own" : "with"} onChange={e => line(i, { additionLifeMonths: e.target.value === "own" ? l.additionLifeMonths || 12 : null })}><option value="with">مع الأصل</option><option value="own">مستقل بعمر</option></select>{!!l.additionLifeMonths && <Input type="number" min={1} max={1200} dir="ltr" className="mt-0.5 h-7 text-xs" disabled={locked} aria-label={`عمر إضافة ${l.code} بالشهور`} placeholder="شهر" value={l.additionLifeMonths} onChange={e => line(i, { additionLifeMonths: Math.max(1, Math.min(1200, Math.trunc(Number(e.target.value) || 1))) })} />}</label>}</td><td className="p-2"><Input className="h-8" maxLength={300} disabled={locked} value={l.note} onChange={e => line(i, { note: e.target.value })} /></td></>}
              {doc.kind === "depreciation" && <><td className="p-2">{locked ? l.from : d?.from ?? "-"}</td><td className="p-2">{locked ? l.to : d?.to ?? "-"}</td>
                <td className="p-2">{locked ? (l.hours ?? "-") : d?.usage ? <div className="space-y-0.5"><Input type="number" min={0} max={d.usage.most} step="0.01" dir="ltr" className="h-8 w-28" aria-label={`ساعات تشغيل ${l.code}`} placeholder={d.usage.last ? "آخر فترة" : "ساعات"} value={l.hours ?? ""} onChange={e => line(i, { hours: e.target.value === "" ? null : Math.max(0, Number(e.target.value)) })} />
                  <p className="text-[11px] text-muted-foreground">الطبيعي {d.usage.normal} ساعة{l.hours !== null && l.hours !== undefined && l.hours < d.usage.normal ? `، وقت ضائع ${Math.round((d.usage.normal - l.hours) * 100) / 100} ساعة` : ""}</p></div> : "-"}</td>
                <td className="p-2 font-semibold" dir="ltr">{locked || d ? money(amountOf(l)) : <span className="text-xs text-amber-700">لا إهلاك مستحق</span>}</td></>}
              {doc.kind === "disposal" && <><td className="p-2" dir="ltr">{money(l.amount)}</td><td className="p-2"><Input className="h-8" maxLength={300} disabled={locked} value={l.note} onChange={e => line(i, { note: e.target.value })} /></td></>}
              <td className="p-2">{!locked && <Button type="button" size="icon" variant="ghost" aria-label={`إزالة ${l.name}`} onClick={() => set({ lines: doc.lines.filter((_, x) => x !== i) })}><X className="h-4 w-4" /></Button>}</td></tr>
          </Fragment>); })}
        </ListTable>
        {doc.lines.length > 0 && doc.kind !== "properties" && <p className="text-left text-sm">{doc.kind === "disposal" ? <>القيمة الدفترية <b dir="ltr">{money(total)}</b>، والنتيجة <b dir="ltr" className={doc.proceeds - total >= 0 ? "text-emerald-700" : "text-red-700"}>{doc.proceeds - total >= 0 ? "ربح" : "خسارة"} {money(Math.abs(doc.proceeds - total))}</b></> : <>إجمالي الإهلاك <b dir="ltr">{money(total)}</b></>}</p>}
      </div>
      {doc.id && !locked && <EntryPreview id={doc.id} />}
    </FormWindow>
  );
}

/** What the saved draft would post, line by line. */
function EntryPreview({ id }: { id: number }) {
  const [shown, setShown] = useState(false); const { data, error, isFetching, refetch } = trpc.fixedAssets.previewEntry.useQuery({ id }, { enabled: shown, retry: false, staleTime: 0 });
  if (!shown) return <Button type="button" variant="outline" size="sm" onClick={() => setShown(true)}>معاينة القيد</Button>;
  return (
    <section className="space-y-2"><div className="flex items-center justify-between"><h3 className="text-sm font-semibold">القيد الذي سيُرحَّل</h3><Button type="button" variant="ghost" size="sm" disabled={isFetching} onClick={() => void refetch()}>تحديث</Button></div>
      {error ? <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{error.message}</p> : (
        <ListTable heads={["كود الحساب", "الاسم", "مدين", "دائن", "م.ت"]} empty={!data?.length && (isFetching ? "جاري الحساب..." : "لا قيد لهذا المستند")}>
          {data?.map((l, i) => <tr key={i} className="border-t"><td className="p-2 font-mono">{l.code}</td><td className="p-2">{l.name}</td><td className="p-2" dir="ltr">{l.debit ? money(l.debit) : ""}</td><td className="p-2" dir="ltr">{l.credit ? money(l.credit) : ""}</td><td className="p-2">{l.costCenter}</td></tr>)}
          {!!data?.length && <tr className="border-t-2 bg-muted font-bold"><td className="p-2" colSpan={2}>الإجمالي</td><td className="p-2" dir="ltr">{money(data.reduce((s, l) => s + l.debit, 0))}</td><td className="p-2" dir="ltr">{money(data.reduce((s, l) => s + l.credit, 0))}</td><td /></tr>}
        </ListTable>)}
    </section>);
}

/** A kind of document: its list, and a new one. */
export function AssetDocuments({ kind }: { kind: DocKind }) {
  const utils = trpc.useUtils(); const { data, isLoading } = trpc.fixedAssets.documents.useQuery({ kind }); const [open, setOpen] = useState<Draft | null>(null);
  const remove = trpc.fixedAssets.removeDocument.useMutation({ onSuccess: () => { toast.success("تم حذف المستند"); void utils.fixedAssets.invalidate(); }, onError: failed });
  const load = async (id: number) => { const d = await utils.fixedAssets.document.fetch({ id }); setOpen({ ...d, lines: d.lines.map(l => ({ ...l })) }); };
  const blank = (): Draft => ({ kind, date: kind === "depreciation" ? endOfLastMonth() : today(), warehouseId: null, description: "", counterAccountId: null, proceeds: 0, lines: [] });
  return (
    <Page>
      {open && <DocumentWindow key={`${open.id ?? "new"}`} start={open} records={{ ids: (data ?? []).map(d => d.id), onOpen: id => void load(id) }} onNew={() => setOpen(blank())} onClose={() => setOpen(null)} />}
      <div className="flex items-center justify-between"><h1 className="!text-xl font-bold">{KIND_NAMES[kind]}</h1><Button onClick={() => setOpen(blank())}><Plus className="ml-1 h-4 w-4" />مستند جديد</Button></div>
      <p className="text-sm text-muted-foreground">{HINTS[kind]}</p>
      <ListTable heads={["الرقم", "التاريخ", "البيان", "الفرع", "الأصول", kind === "disposal" ? "الثمن" : "المبلغ", "القيد", "الحالة", ""]} empty={!data?.length && (isLoading ? "جاري التحميل..." : "لا توجد مستندات بعد")}>
        {data?.map(d => <tr key={d.id} className="cursor-pointer border-t hover:bg-muted/40" onDoubleClick={() => void load(d.id)}>
          <td className="p-2 font-mono">{d.number}</td><td className="p-2">{d.date}</td><td className="p-2">{d.description}</td><td className="p-2">{d.warehouse}</td><td className="p-2">{d.assets}</td><td className="p-2" dir="ltr">{money(kind === "disposal" ? d.proceeds : d.total)}</td><td className="p-2 font-mono">{d.entryNumber ?? ""}</td>
          <td className="p-2"><Badge tone={d.posted ? "ok" : "draft"}>{d.posted ? "مرحّل" : "مسودة"}</Badge></td>
          <td className="p-2"><div className="flex gap-1"><Button size="icon" variant="ghost" aria-label={`فتح ${d.number}`} onClick={() => void load(d.id)}><Pencil className="h-4 w-4" /></Button>{!d.posted && <Button size="icon" variant="ghost" className="text-destructive" aria-label={`حذف ${d.number}`} onClick={() => { if (window.confirm(`حذف المستند ${d.number}؟`)) remove.mutate({ id: d.id }); }}><Trash2 className="h-4 w-4" /></Button>}</div></td></tr>)}
      </ListTable>
    </Page>
  );
}

/** «إصدار مستندات الإهلاك»: what every asset owes up to a day, in one document. */
export function IssueDepreciation() {
  const utils = trpc.useUtils(); const [to, setTo] = useState(endOfLastMonth()); const [group, setGroup] = useState<number | null>(null); const [branch, setBranch] = useState<number | null>(null); const [post, setPost] = useState(true); const [fromCode, setFromCode] = useState(""); const [toCode, setToCode] = useState(""); const [note, setNote] = useState("");
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(to);
  const { data, isFetching } = trpc.fixedAssets.dueDepreciation.useQuery({ to, groupId: group ?? undefined, warehouseId: branch ?? undefined }, { enabled: valid });
  const issue = trpc.fixedAssets.issueDepreciation.useMutation({ onSuccess: async r => { toast.success(`صدر ${r.documents} مستند إهلاك (${r.months.join("، ")}) بمبلغ ${money(r.total)}${r.entryNumber ? `، القيود ${r.entryNumber}` : ""}${r.machines ? `. ولم تدخل ${r.machines} آلة إنتاج: تُهلك بمستند إهلاك تُدخل فيه ساعات تشغيلها` : ""}`, { duration: r.machines ? 10_000 : undefined }); await utils.fixedAssets.invalidate(); }, onError: failed });
  const list = (data ?? []).filter(d => (!fromCode || d.code >= fromCode) && (!toCode || d.code <= toCode)); const total = list.reduce((s, d) => s + d.amount, 0); const months = new Set(list.flatMap(d => { const out: string[] = []; for (let m = d.from.slice(0, 7); m <= d.to.slice(0, 7); m = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 1)).toISOString().slice(0, 7)) out.push(m); return out; })).size;
  return (
    <Page>
      <h1 className="!text-xl font-bold">إصدار مستندات الإهلاك</h1>
      <p className="text-sm text-muted-foreground">يُصدر مستند إهلاك لكل شهر حتى التاريخ، بكل الأصول المستحقة فيه، من اليوم التالي لآخر إهلاك لكل أصل. تكرار الإصدار لا يُهلك نفس الأيام مرتين.</p>
      <Card><div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <DateField label="الإهلاك حتى تاريخ" value={to} onChange={setTo} /><Field label="المجموعة"><GroupSelect value={group} onChange={setGroup} /></Field><Field label="الفرع"><BranchSelect value={branch} onChange={setBranch} /></Field>
        <label className="flex h-9 items-center gap-2 text-sm"><input type="checkbox" checked={post} onChange={e => setPost(e.target.checked)} />ترحيل المستندات مباشرة</label>
        <Field label="من كود أصل"><Input dir="ltr" maxLength={30} value={fromCode} onChange={e => setFromCode(e.target.value.trim())} /></Field><Field label="إلى كود أصل"><Input dir="ltr" maxLength={30} value={toCode} onChange={e => setToCode(e.target.value.trim())} /></Field><Field label="وصف إضافي" wide><Input maxLength={500} placeholder="إهلاك شهر ..." value={note} onChange={e => setNote(e.target.value)} /></Field>
      </div></Card>
      <ListTable heads={["الأصل", "القيمة الدفترية", "من", "إلى", "الإهلاك"]} empty={!list.length && (isFetching ? "جاري الحساب..." : "لا يوجد إهلاك مستحق حتى هذا التاريخ")}>
        {list.map(d => <tr key={d.assetId} className="border-t"><td className="p-2"><b className="font-mono">{d.code}</b> {d.name}</td><td className="p-2" dir="ltr">{money(d.bookValue)}</td><td className="p-2">{d.from}</td><td className="p-2">{d.to}</td><td className="p-2 font-semibold" dir="ltr">{money(d.amount)}</td></tr>)}
      </ListTable>
      <div className="flex items-center justify-between"><p className="text-sm">{list.length} أصل على {months} شهر، الإجمالي <b dir="ltr">{money(total)}</b></p><Button disabled={!list.length || issue.isPending} onClick={() => issue.mutate({ to, groupId: group ?? undefined, warehouseId: branch ?? undefined, fromCode, toCode, post, description: note })}>{issue.isPending ? "جاري الإصدار..." : post ? "إصدار وترحيل" : "إصدار مسودة"}</Button></div>
    </Page>
  );
}

/** «الأرصدة الافتتاحية»: what assets had depreciated before the program. */
export function AssetOpening() {
  const utils = trpc.useUtils(); const { data: assets } = trpc.fixedAssets.list.useQuery({}); const [date, setDate] = useState(endOfLastMonth()); const [typed, setTyped] = useState<Record<number, string>>({});
  const save = trpc.fixedAssets.saveOpening.useMutation({ onSuccess: async () => { toast.success("تم حفظ الأرصدة الافتتاحية"); setTyped({}); await utils.fixedAssets.invalidate(); }, onError: failed });
  const rows = Object.entries(typed).map(([id, value]) => ({ assetId: Number(id), accumulated: Number(value) || 0 }));
  return (
    <Page>
      <h1 className="!text-xl font-bold">الأرصدة الافتتاحية للأصول الثابتة</h1>
      <p className="text-sm text-muted-foreground">مجمع إهلاك كل أصل حتى تاريخ بداية العمل بالبرنامج. يُكمل الإهلاك بعده من اليوم التالي. الرصيد الافتتاحي لا يُنشئ قيدًا: قيده في سند القيد الافتتاحي.</p>
      <Card><div className="grid grid-cols-1 gap-3 sm:grid-cols-3"><DateField label="الأرصدة حتى تاريخ" value={date} onChange={setDate} /></div></Card>
      <ListTable heads={["الأصل", "تاريخ بدء الإهلاك", "التكلفة", "مجمع الإهلاك الافتتاحي", "القيمة الدفترية"]} empty={!assets?.length && "لا توجد أصول"}>
        {assets?.filter(a => !a.disposedOn).map(a => { const value = typed[a.id] ?? ""; const accumulated = value === "" ? a.accumulated : Number(value); return (
          <tr key={a.id} className="border-t"><td className="p-2"><b className="font-mono">{a.code}</b> {a.name}</td><td className="p-2">{a.startDate}</td><td className="p-2" dir="ltr">{money(a.cost)}</td>
            <td className="p-2"><Input type="number" min={0} step="0.01" dir="ltr" className="h-8 w-40" placeholder={money(a.accumulated)} value={value} onChange={e => setTyped(now => ({ ...now, [a.id]: e.target.value }))} /></td><td className="p-2" dir="ltr">{money(a.cost - accumulated)}</td></tr>
        ); })}
      </ListTable>
      <div className="flex justify-end"><Button disabled={!rows.length || save.isPending} onClick={() => save.mutate({ date, rows })}>{save.isPending ? "جاري الحفظ..." : `حفظ ${rows.length || ""} رصيد`}</Button></div>
    </Page>
  );
}

/** «تقارير مستندات الأصول الثابتة»: documents of a period, by kind. */
export function AssetDocumentReports() {
  const [from, setFrom] = useState(`${new Date().getFullYear()}-01-01`); const [to, setTo] = useState(today()); const [kind, setKind] = useState<DocKind | "">(""); const [state, setState] = useState("");
  const { data } = trpc.fixedAssets.documents.useQuery({ kind: kind || undefined, from, to }); const { data: org } = trpc.orgs.currentOrg.useQuery();
  const list = (data ?? []).filter(d => !state || (state === "posted") === d.posted);
  const print = () => printReport({ title: "تقرير مستندات الأصول الثابتة", period: `من ${from} إلى ${to}${kind ? ` - ${KIND_NAMES[kind]}` : ""}`, company: String(org?.name ?? ""), heads: ["الرقم", "النوع", "التاريخ", "البيان", "الأصول", "المبلغ", "الثمن", "القيد", "الحالة"], rows: list.map(d => [d.number, d.kindName, d.date, d.description, String(d.assets), d.total, d.proceeds, d.entryNumber ?? "", d.posted ? "مرحّل" : "مسودة"]), totals: ["", `${list.length} مستند`, "", "", "", list.reduce((s, d) => s + d.total, 0), list.reduce((s, d) => s + d.proceeds, 0), "", ""] });
  return (
    <Page>
      <div className="flex items-center justify-between"><h1 className="!text-xl font-bold">تقارير مستندات الأصول الثابتة</h1><Button variant="outline" disabled={!list.length} onClick={print}><Printer className="ml-1 h-4 w-4" />طباعة</Button></div>
      <Card><div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <DateField label="من تاريخ" value={from} onChange={setFrom} /><DateField label="إلى تاريخ" value={to} onChange={setTo} />
        <div className="flex items-end sm:col-span-2 lg:col-span-4"><PeriodPresets from={from} to={to} onPick={(a, b) => { setFrom(a); setTo(b); }} /></div>
        <Field label="نوع المستند"><select aria-label="نوع المستند" className={FIELD} value={kind} onChange={e => setKind(e.target.value as DocKind | "")}><option value="">الكل</option>{(Object.keys(KIND_NAMES) as DocKind[]).map(k => <option key={k} value={k}>{KIND_NAMES[k]}</option>)}</select></Field>
        <Field label="الحالة"><select aria-label="الحالة" className={FIELD} value={state} onChange={e => setState(e.target.value)}><option value="">الكل</option><option value="posted">مرحّل</option><option value="draft">مسودة</option></select></Field>
      </div></Card>
      <ListTable heads={["الرقم", "النوع", "التاريخ", "البيان", "الأصول", "المبلغ", "الثمن", "القيد", "المستخدم", "الحالة"]} empty={!list.length && "لا توجد مستندات في الفترة"}>
        {list.map(d => <tr key={d.id} className="border-t"><td className="p-2 font-mono">{d.number}</td><td className="p-2">{d.kindName}</td><td className="p-2">{d.date}</td><td className="p-2">{d.description}</td><td className="p-2">{d.assets}</td><td className="p-2" dir="ltr">{money(d.total)}</td><td className="p-2" dir="ltr">{money(d.proceeds)}</td><td className="p-2 font-mono">{d.entryNumber ?? ""}</td><td className="p-2">{d.user}</td><td className="p-2"><Badge tone={d.posted ? "ok" : "draft"}>{d.posted ? "مرحّل" : "مسودة"}</Badge></td></tr>)}
      </ListTable>
    </Page>
  );
}
