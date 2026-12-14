import { useMemo, useRef, useState } from "react";
import { FileUp, ListTree, X } from "lucide-react";
import { toast } from "sonner";
import * as XLSX from "xlsx";
import { Button } from "@/core/ui/button";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/core/ui/alert-dialog";
import { FormSection, FormWindow, ListTable } from "@/shared/components/FormWindow";
import { buildChart, chartRowsOf, type ChartAccount, type ChartRow } from "@/shared/lib/chartOfAccounts";
import { trpc, type RouterOutputs } from "@/shared/lib/trpc";
import type { AccountRow } from "./AccountCard";

/**
 * Deletes the chart and puts another in its place: from sheets, the program's own,
 * or none. An account with movements or links on it is first given a place in the
 * new one; until each has one, nothing is deleted.
 */
type Source = "file" | "base" | "empty";
const SOURCES: Array<[Source, string, string]> = [
  ["file", "من ملف Excel أو CSV", "فيه عمودا الكود والاسم. ويُقبل ملف المجموعات مع ملف الحسابات."],
  ["base", "الدليل الأساسي للبرنامج", "الدليل الذي تبدأ به الشركات الجديدة."],
  ["empty", "دليل فارغ", "تضيف حساباته بنفسك. متاح ما دام لا شيء يستخدم الحسابات الحالية."],
];
type Plan = RouterOutputs["accounts"]["removeChartPlan"];
const FIELD = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";

export default function ReplaceChartWindow({ onClose }: { onClose: () => void }) {
  const utils = trpc.useUtils();
  const [source, setSource] = useState<Source>("file");
  const [files, setFiles] = useState<Array<{ name: string; rows: ChartRow[] }>>([]);
  const [chart, setChart] = useState<ChartAccount[]>([]);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [places, setPlaces] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState("");
  const [asking, setAsking] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const looking = useRef(0);
  const planMut = trpc.accounts.removeChartPlan.useMutation();
  const replaceMut = trpc.accounts.removeChart.useMutation();

  const asSent = (now: Source, rows: ChartRow[]) => (now === "file" ? rows : now);
  const look = async (now: Source, list: typeof files) => {
    const turn = ++looking.current;
    setPlan(null); setProblem(""); setPlaces({});
    const rows = list.flatMap(file => file.rows);
    if (now === "file" && !rows.length) { setChart([]); return; }
    try {
      const next = now === "file" ? buildChart(rows) : now === "base" ? await utils.accounts.baseChart.fetch() : [];
      const found = await planMut.mutateAsync({ chart: asSent(now, rows) });
      // Another source was chosen meanwhile.
      if (turn !== looking.current) return;
      setChart(next); setPlan(found);
      setPlaces(Object.fromEntries(found.used.flatMap(one => (one.suggested ? [[String(one.id), one.suggested]] : []))));
    } catch (error) { if (turn === looking.current) setProblem((error as Error).message); }
  };
  const choose = (next: Source) => { setSource(next); void look(next, files); };
  const read = async (chosen: File[]) => {
    const added: typeof files = [];
    for (const file of chosen) {
      try {
        const book = XLSX.read(await file.arrayBuffer(), { codepage: 65001 });
        const rows = book.SheetNames.flatMap(name => chartRowsOf(XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[name], { header: 1, raw: false, defval: "" })) ?? []);
        if (rows.length) added.push({ name: file.name, rows }); else toast.error(`لا يوجد في «${file.name}» عمودا الكود والاسم`);
      } catch { toast.error(`تعذّرت قراءة الملف «${file.name}»`); }
    }
    if (!added.length) return;
    const next = [...files.filter(file => !added.some(one => one.name === file.name)), ...added];
    setFiles(next); await look("file", next);
  };

  const byCode = useMemo(() => [...chart].sort((a, b) => (a.code < b.code ? -1 : 1)), [chart]);
  // What needs a decision comes first: no place found, then a code that means something else.
  const listed = useMemo(() => [...(plan?.used ?? [])].sort((a, b) => Number(!!a.suggested) - Number(!!b.suggested) || Number(b.renamed) - Number(a.renamed)), [plan]);
  const waiting = plan?.used.filter(one => !places[one.id]) ?? [];
  const blocked = source === "empty" && !!plan?.used.length;
  const ready = !!plan && !waiting.length && !blocked;
  const busy = planMut.isPending || replaceMut.isPending;
  const replace = async () => {
    setAsking(false);
    try {
      const done = await replaceMut.mutateAsync({ chart: asSent(source, files.flatMap(file => file.rows)), places });
      toast.success(`تم استبدال الدليل: ${done.accounts} حساب`, { description: done.backup ? `نسخة احتياطية قبل التغيير: ${done.backup}` : undefined, duration: 12_000 });
      await utils.invalidate();
      onClose();
    } catch (error) { toast.error((error as Error).message, { duration: 12_000 }); }
  };

  return (
    <>
      <FormWindow wide icon={ListTree} title="حذف الدليل ووضع دليل آخر" hint="تُحذف الحسابات الحالية ويحل الدليل الجديد محلها، وتبقى القيود بمبالغها على حساباتها الجديدة."
        saving={busy} disabled={!ready} submitLabel="استبدال الدليل" onClose={onClose} onSubmit={() => setAsking(true)}
        footer={<Button type="button" disabled={!ready || busy} onClick={() => setAsking(true)}>{replaceMut.isPending ? "جارٍ الاستبدال..." : "حذف الدليل الحالي ووضع الجديد"}</Button>}>
        <FormSection title="1. الدليل الجديد">
          <div role="radiogroup" aria-label="مصدر الدليل الجديد" className="col-span-2 grid gap-2 md:grid-cols-3">
            {SOURCES.map(([value, label, hint]) => (
              <label key={value} className={`flex cursor-pointer gap-2 rounded-xl border p-3 text-sm ${source === value ? "border-primary bg-primary/5" : "bg-card"}`}>
                <input type="radio" name="chart-source" className="mt-1" checked={source === value} disabled={replaceMut.isPending} onChange={() => choose(value)} />
                <span><b className="block">{label}</b><span className="text-xs leading-5 text-muted-foreground">{hint}</span></span>
              </label>
            ))}
          </div>
          {source === "file" && (
            <div className="col-span-2 flex flex-wrap items-center gap-2">
              <input ref={input} type="file" multiple accept=".xlsx,.xls,.csv" aria-label="ملفات الدليل الجديد" className="hidden" onChange={e => { const chosen = [...(e.target.files ?? [])]; e.target.value = ""; void read(chosen); }} />
              <Button type="button" variant="outline" className="gap-1.5" disabled={busy} onClick={() => input.current?.click()}><FileUp className="h-4 w-4" aria-hidden /> اختيار الملفات</Button>
              {files.map(file => (
                <span key={file.name} className="flex items-center gap-1 rounded-lg border bg-card px-2 py-1 text-xs">{file.name} ({file.rows.length})
                  <button type="button" aria-label={`إزالة ${file.name}`} className="text-muted-foreground hover:text-destructive" onClick={() => { const next = files.filter(one => one !== file); setFiles(next); void look("file", next); }}><X className="h-3.5 w-3.5" /></button>
                </span>
              ))}
            </div>
          )}
          {problem && <p role="alert" className="col-span-2 text-sm text-destructive">{problem}</p>}
          {planMut.isPending && <p className="col-span-2 text-sm text-muted-foreground">جارٍ فحص الحسابات المستخدمة...</p>}
          {plan && <p role="status" className="col-span-2 text-sm">الحالي <b>{plan.now}</b> حساب، والجديد <b>{plan.total}</b>، منها <b>{plan.added}</b> بأكواد جديدة.{plan.following > 0 && <> وتنتقل <b>{plan.following}</b> من حسابات العملاء والموردين والأصول مع حساباتها التجميعية.</>}</p>}
        </FormSection>

        {blocked && <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm leading-6 text-amber-900">{plan!.used.length} حساب عليه حركة أو مرتبط بالدفاتر، فلا يصلح دليل فارغ. اختر ملفًا أو الدليل الأساسي لتنتقل إليه.</p>}
        {!blocked && !!plan?.used.length && (
          <FormSection title={`2. أين تنتقل الحسابات المستخدمة (${plan.used.length})`} hint="لا يُحذف حساب عليه حركة أو ارتباط قبل أن تحدد الحساب الذي يحل محله. راجع ما تغيّر معنى كوده.">
            <div className="col-span-2">
              <ListTable heads={["الحساب الحالي", "يستخدمه", "قيود", "يحل محله"]}>
                {listed.map(one => (
                  <tr key={one.id} className="border-t">
                    <td className="p-2"><span className="font-mono" dir="ltr">{one.code}</span> {one.name}</td>
                    <td className="p-2 text-muted-foreground">{one.uses.join("، ")}</td>
                    <td className="p-2 tabular-nums">{one.entries || ""}</td>
                    <td className="w-[340px] p-2">
                      <select aria-label={`بديل ${one.code} ${one.name}`} aria-invalid={!places[one.id] || undefined} value={places[one.id] ?? ""} disabled={busy} onChange={e => setPlaces(now => ({ ...now, [one.id]: e.target.value }))} className={`${FIELD} ${places[one.id] ? "" : "border-destructive"}`}>
                        <option value="">اختر الحساب البديل...</option>
                        {byCode.map(row => <option key={row.code} value={row.code}>{row.code} - {row.name}{row.isParent ? " (عام)" : ""}</option>)}
                      </select>
                      {one.renamed && <span className="mt-1 block text-[11px] text-amber-800">الكود {one.code} في الدليل الجديد: {chart.find(row => row.code === one.code)?.name}</span>}
                    </td>
                  </tr>
                ))}
              </ListTable>
              {waiting.length > 0 && <p className="mt-2 text-sm text-destructive">بقي {waiting.length} حساب بلا بديل.</p>}
            </div>
          </FormSection>
        )}
      </FormWindow>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent dir="rtl">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-right">حذف دليل الحسابات الحالي؟</AlertDialogTitle>
            <AlertDialogDescription className="text-right leading-7">سيُحذف الدليل الحالي ({plan?.now} حساب) ويحل محله {source === "empty" ? "دليل فارغ" : `دليل من ${plan?.total} حساب`}، وتنتقل القيود والروابط إلى الحسابات البديلة. تُؤخذ نسخة احتياطية أولًا، ولا رجوع عن الحذف إلا باستعادتها.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2 sm:justify-start">
            <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" onClick={() => void replace()}>حذف ووضع الجديد</AlertDialogAction>
            <AlertDialogCancel>رجوع</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/**
 * Deletes one account. One with movements or links on it asks first for the account
 * that takes its place: what is on it moves there, then it is deleted.
 */
export function DeleteAccountDialog({ account, accounts, onDone, onClose }: { account: AccountRow; accounts: AccountRow[]; onDone: () => void; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [moveTo, setMoveTo] = useState(0);
  const { data: usage, error, isLoading } = trpc.accounts.usage.useQuery({ id: account.id }, { staleTime: 0, retry: false });
  const remove = trpc.accounts.delete.useMutation({
    onSuccess: async done => {
      toast.success(done.moved ? `نُقلت حركة الحساب ${account.code} إلى الحساب البديل، ثم حُذف` : `تم حذف الحساب ${account.code}`);
      await utils.invalidate();
      onDone();
    },
    onError: e => toast.error(e.message, { duration: 10_000 }),
  });
  const isUsed = !!usage?.uses.length;
  // A gathering account is replaced by one that gathers, and one with entries by one that takes them; its neighbours come first.
  const choices = accounts.filter(row => row.id !== account.id && (account.isParent ? row.isParent : !row.isParent && row.allowPosting !== false)).sort((a, b) => Number(b.parentId === account.parentId) - Number(a.parentId === account.parentId) || Number(b.accountType === account.accountType) - Number(a.accountType === account.accountType) || (a.code < b.code ? -1 : 1));
  return (
    <AlertDialog open onOpenChange={open => { if (!open && !remove.isPending) onClose(); }}>
      <AlertDialogContent dir="rtl">
        <AlertDialogHeader>
          <AlertDialogTitle className="text-right">حذف الحساب {account.code} - {account.name}</AlertDialogTitle>
          <AlertDialogDescription className="text-right leading-7">
            {isLoading ? "جارٍ فحص حركة الحساب..." : error ? error.message : usage!.refused ? usage!.refused
              : isUsed ? <>على الحساب {usage!.entries > 0 && <b className="text-foreground">{usage!.entries} حركة</b>}{usage!.entries > 0 && usage!.links.length > 0 && "، وهو "}{usage!.links.length > 0 && <>مستخدم في: {usage!.links.join("، ")}</>}. اختر الحساب الذي يحل محله أولًا، فتنتقل إليه كلها ثم يُحذف.</>
              : "لا حركة على الحساب ولا ارتباط، وسيُحذف من الدليل."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {isUsed && !usage!.refused && (
          <label className="grid gap-1 text-sm">الحساب البديل
            <select value={moveTo || ""} disabled={remove.isPending} onChange={e => setMoveTo(Number(e.target.value))} className={FIELD}>
              <option value="">اختر الحساب البديل...</option>
              {choices.map(row => <option key={row.id} value={row.id}>{row.code} - {row.name}</option>)}
            </select>
          </label>
        )}
        <AlertDialogFooter className="gap-2 sm:justify-start">
          <Button type="button" variant="destructive" disabled={!usage || !!usage.refused || (isUsed && !moveTo) || remove.isPending} onClick={() => remove.mutate({ id: account.id, ...(isUsed && { moveTo }) })}>
            {remove.isPending ? "جارٍ الحذف..." : isUsed ? "نقل الحركة ثم الحذف" : "حذف الحساب"}
          </Button>
          <AlertDialogCancel disabled={remove.isPending}>رجوع</AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
