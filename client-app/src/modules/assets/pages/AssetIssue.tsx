import { useState } from "react";
import { CalendarClock } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { FormSection, FormTitle, ListTable } from "@/shared/components/FormWindow";
import { trpc, type RouterOutputs } from "@/shared/lib/trpc";
import { AssetDocuments } from "./AssetDocuments";
import { Badge, BranchSelect, DateField, endOfLastMonth, Field, FIELD, GroupSelect, money } from "./parts";

type Issued = RouterOutputs["fixedAssets"]["issueDepreciation"]["issued"];

/**
 * «إصدار مستندات الإهلاك», laid out as the asset file is: a document for each month up to the date,
 * with every asset due in it, from the day after its last depreciation. Issuing again never takes
 * the same days twice. A month with more assets than a document holds has more documents.
 */
export function IssueDepreciation() {
  const utils = trpc.useUtils();
  const [to, setTo] = useState(endOfLastMonth()); const [book, setBook] = useState<number | null>(null); const [note, setNote] = useState(""); const [post, setPost] = useState(true);
  const [group, setGroup] = useState<number | null>(null); const [branch, setBranch] = useState<number | null>(null);
  const [fromCode, setFromCode] = useState(""); const [toCode, setToCode] = useState(""); const [fromAccount, setFromAccount] = useState(""); const [toAccount, setToAccount] = useState("");
  const [size, setSize] = useState(50); const [issued, setIssued] = useState<Issued | null>(null);
  const { data: books } = trpc.documentJournals.list.useQuery({ docTypes: ["asset_depreciation"] }); const chosen = book ?? (books?.length === 1 ? books[0].id : null);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(to);
  const { data, isFetching } = trpc.fixedAssets.dueDepreciation.useQuery({ to, groupId: group ?? undefined, warehouseId: branch ?? undefined, fromAccount, toAccount }, { enabled: valid });
  const issue = trpc.fixedAssets.issueDepreciation.useMutation({
    onSuccess: async r => { setIssued(r.issued); toast.success(`صدر ${r.documents} مستند إهلاك بمبلغ ${money(r.total)}${r.entryNumber ? `، القيود ${r.entryNumber}` : ""}${r.machines ? `. ولم تدخل ${r.machines} آلة إنتاج: تُهلك بمستند إهلاك تُدخل فيه ساعات تشغيلها` : ""}`, { duration: r.machines ? 10_000 : undefined }); await utils.fixedAssets.invalidate(); },
    onError: e => toast.error(e.message),
  });
  const list = (data ?? []).filter(d => (!fromCode || d.code >= fromCode) && (!toCode || d.code <= toCode) && !d.usage);
  const total = list.reduce((s, d) => s + d.amount, 0);
  const months = new Set(list.flatMap(d => { const out: string[] = []; for (let m = d.from.slice(0, 7); m <= d.to.slice(0, 7); m = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 1)).toISOString().slice(0, 7)) out.push(m); return out; })).size;
  const run = () => { setIssued(null); issue.mutate({ to, groupId: group ?? undefined, warehouseId: branch ?? undefined, fromCode, toCode, fromAccount, toAccount, journalId: chosen, size, post, description: note }); };

  return (
    <div dir="rtl" className="mx-auto w-full max-w-5xl overflow-clip rounded-2xl border border-border bg-card shadow-lg">
      <div className="border-b px-6 py-4"><FormTitle icon={CalendarClock} title={<h2 className="text-xl font-semibold leading-none">إصدار مستندات الإهلاك</h2>} hint="مستند لكل شهر حتى التاريخ، بكل الأصول المستحقة فيه، من اليوم التالي لآخر إهلاك لكل أصل. تكرار الإصدار لا يُهلك نفس الأيام مرتين." /></div>
      <div className="space-y-4 px-6 py-5">
        <FormSection title="بيانات الإصدار">
          <Field label="دفتر المستندات" hint={books && !books.length ? "أنشئ دفترًا لمستند الإهلاك من الإعدادات ← دفاتر المستندات" : undefined}><select aria-label="دفتر المستندات" className={FIELD} value={chosen ?? ""} onChange={e => setBook(Number(e.target.value) || null)}><option value="">الدفتر الافتراضي</option>{books?.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
          <DateField label="الإهلاك حتى تاريخ" value={to} onChange={setTo} />
          <Field label="وصف إضافي" wide><Input maxLength={500} placeholder="إهلاك شهر ..." value={note} onChange={e => setNote(e.target.value)} /></Field>
          <label className="flex h-9 items-center gap-2 text-sm"><input type="checkbox" checked={post} onChange={e => setPost(e.target.checked)} />ترحيل المستندات مباشرة</label>
          <Field label="سعة المستند" hint="أقصى عدد أصول في المستند الواحد، والزائد في مستند آخر"><Input type="number" min={1} max={1000} dir="ltr" value={size} onChange={e => setSize(Math.max(1, Math.min(1000, Math.trunc(Number(e.target.value) || 1))))} /></Field>
        </FormSection>
        <FormSection title="نطاق الأصول" hint="الفارغ يعني الكل.">
          <Field label="المجموعة"><GroupSelect value={group} onChange={setGroup} /></Field><Field label="الفرع"><BranchSelect value={branch} onChange={setBranch} /></Field>
          <Field label="من كود أصل"><Input dir="ltr" maxLength={30} value={fromCode} onChange={e => setFromCode(e.target.value.trim())} /></Field><Field label="إلى كود أصل"><Input dir="ltr" maxLength={30} value={toCode} onChange={e => setToCode(e.target.value.trim())} /></Field>
          <Field label="من حساب" hint="كود حساب الأصل"><Input dir="ltr" maxLength={30} value={fromAccount} onChange={e => setFromAccount(e.target.value.trim())} /></Field><Field label="إلى حساب"><Input dir="ltr" maxLength={30} value={toAccount} onChange={e => setToAccount(e.target.value.trim())} /></Field>
        </FormSection>
        <FormSection title="الأصول المستحقة" hint={`${list.length} أصل على ${months} شهر، الإجمالي ${money(total)}. آلات الإنتاج تُهلك من «مستندات الإهلاك الصادرة» ← «مستند إهلاك يدوي»، بإدخال ساعات تشغيلها.`}>
          <div className="col-span-2"><ListTable heads={["الأصل", "القيمة الدفترية", "من", "إلى", "الإهلاك"]} empty={!list.length && (isFetching ? "جاري الحساب..." : "لا يوجد إهلاك مستحق حتى هذا التاريخ")}>
            {list.map(d => <tr key={d.assetId} className="border-t"><td className="p-2"><b className="font-mono">{d.code}</b> {d.name}</td><td className="p-2" dir="ltr">{money(d.bookValue)}</td><td className="p-2">{d.from}</td><td className="p-2">{d.to}</td><td className="p-2 font-semibold" dir="ltr">{money(d.amount)}</td></tr>)}
          </ListTable></div>
        </FormSection>
        {issued && <FormSection title="نتيجة الإصدار">
          <div className="col-span-2"><ListTable heads={["كود الأصل", "الأصل", "الإهلاك", "المستند", "الحالة"]}>
            {issued.flatMap(d => d.lines.map(l => <tr key={`${d.id}-${l.code}`} className="border-t"><td className="p-2 font-mono">{l.code}</td><td className="p-2">{l.name}</td><td className="p-2" dir="ltr">{money(l.amount)}</td><td className="p-2 font-mono">{d.number}</td><td className="p-2"><Badge tone={d.posted ? "ok" : "draft"}>{d.posted ? "مرحّل" : "مسودة"}</Badge></td></tr>))}
          </ListTable></div>
        </FormSection>}
        <FormSection title="مستندات الإهلاك الصادرة" hint="افتح المستند لعرضه أو فك ترحيله. ولآلة إنتاج: «مستند إهلاك يدوي» تُدخل فيه ساعات تشغيلها."><AssetDocuments kind="depreciation" embedded /></FormSection>
      </div>
      <div className="sticky bottom-0 flex items-center gap-2 border-t bg-card px-6 py-3">
        <Button type="button" disabled={!list.length || issue.isPending} onClick={run}>{issue.isPending ? "جاري الإصدار..." : post ? "إصدار وترحيل" : "إصدار مسودة"}</Button>
        <span className="text-sm text-muted-foreground">{list.length} أصل، <b dir="ltr">{money(total)}</b></span>
      </div>
    </div>
  );
}
