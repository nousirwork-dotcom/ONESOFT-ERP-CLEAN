import { useState } from "react";
import { CalendarClock } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { FormSection, FormWindow, ListTable } from "@/shared/components/FormWindow";
import { trpc, type RouterOutputs } from "@/shared/lib/trpc";
import { AssetDocuments } from "./AssetDocuments";
import { Badge, BranchSelect, DateField, endOfLastMonth, Field, FIELD, GroupSelect, money } from "./parts";

type Issued = RouterOutputs["fixedAssets"]["issueDepreciation"]["issued"];

/** An asset picked from the assets, by its code. */
function AssetCodeSelect({ label, value, onChange }: { label: string; value: string; onChange: (code: string) => void }) {
  const { data } = trpc.fixedAssets.list.useQuery({}, { staleTime: 60_000 }); const assets = [...(data ?? [])].filter(a => !a.disposedOn).sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }));
  return <select aria-label={label} className={FIELD} value={value} onChange={e => onChange(e.target.value)}><option value="">الكل</option>{assets.map(a => <option key={a.id} value={a.code}>{a.code} - {a.name}</option>)}</select>;
}
/** An account picked from the chart, by its code: the accounts that carry assets, or else every posting account. */
function AccountCodeSelect({ label, value, onChange }: { label: string; value: string; onChange: (code: string) => void }) {
  const { data } = trpc.accounts.list.useQuery(undefined, { staleTime: 60_000 }); const posting = (data ?? []).filter(a => !a.isParent);
  const assetsOnly = posting.filter(a => /asset/i.test(String((a as { accountType?: string }).accountType ?? ""))); const accounts = (assetsOnly.length ? assetsOnly : posting).sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }));
  return <select aria-label={label} className={FIELD} value={value} onChange={e => onChange(e.target.value)}><option value="">الكل</option>{accounts.map(a => <option key={a.id} value={a.code}>{a.code} - {a.name}</option>)}</select>;
}

/** «إصدار مستندات الإهلاك»: the depreciation documents, and «إصدار مستند إهلاك» opening the issuing window. */
export function IssueDepreciation() {
  const [issuing, setIssuing] = useState(false);
  return <>{issuing && <IssueWindow onClose={() => setIssuing(false)} />}<AssetDocuments kind="depreciation" issue={<Button type="button" onClick={() => setIssuing(true)}><CalendarClock className="ml-1 h-4 w-4" />إصدار مستند إهلاك</Button>} /></>;
}

/**
 * The issuing window, as the asset file's: a document for each month up to the date, with every asset
 * due in it, from the day after its last depreciation. Issuing again never takes the same days twice.
 * A month with more assets than a document holds has more documents.
 */
function IssueWindow({ onClose }: { onClose: () => void }) {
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
    <FormWindow wide icon={CalendarClock} title="إصدار مستندات الإهلاك" hint="مستند لكل شهر حتى التاريخ، بكل الأصول المستحقة فيه، من اليوم التالي لآخر إهلاك لكل أصل. تكرار الإصدار لا يُهلك نفس الأيام مرتين." saving={issue.isPending} disabled={!list.length} submitLabel={post ? "إصدار وترحيل" : "إصدار مسودة"} onClose={onClose} onSubmit={run}
      footer={<><Button type="button" disabled={!list.length || issue.isPending} onClick={run}>{issue.isPending ? "جاري الإصدار..." : post ? "إصدار وترحيل" : "إصدار مسودة"}</Button><span className="text-sm text-muted-foreground">{list.length} أصل على {months} شهر، الإجمالي <b dir="ltr">{money(total)}</b></span></>}>
        <FormSection title="بيانات الإصدار">
          <Field label="دفتر المستندات" hint={books && !books.length ? "أنشئ دفترًا لمستند الإهلاك من الإعدادات ← دفاتر المستندات" : undefined}><select aria-label="دفتر المستندات" className={FIELD} value={chosen ?? ""} onChange={e => setBook(Number(e.target.value) || null)}><option value="">الدفتر الافتراضي</option>{books?.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
          <DateField label="الإهلاك حتى تاريخ" value={to} onChange={setTo} />
          <Field label="وصف إضافي" wide><Input maxLength={500} placeholder="إهلاك شهر ..." value={note} onChange={e => setNote(e.target.value)} /></Field>
          <label className="flex h-9 items-center gap-2 text-sm"><input type="checkbox" checked={post} onChange={e => setPost(e.target.checked)} />ترحيل المستندات مباشرة</label>
          <Field label="سعة المستند" hint="أقصى عدد أصول في المستند الواحد، والزائد في مستند آخر"><Input type="number" min={1} max={1000} dir="ltr" value={size} onChange={e => setSize(Math.max(1, Math.min(1000, Math.trunc(Number(e.target.value) || 1))))} /></Field>
        </FormSection>
        <FormSection title="نطاق الأصول" hint="الفارغ يعني الكل.">
          <Field label="المجموعة"><GroupSelect value={group} onChange={setGroup} /></Field><Field label="الفرع"><BranchSelect value={branch} onChange={setBranch} /></Field>
          <Field label="من أصل"><AssetCodeSelect label="من أصل" value={fromCode} onChange={setFromCode} /></Field><Field label="إلى أصل"><AssetCodeSelect label="إلى أصل" value={toCode} onChange={setToCode} /></Field>
          <Field label="من حساب" hint="حساب الأصل"><AccountCodeSelect label="من حساب" value={fromAccount} onChange={setFromAccount} /></Field><Field label="إلى حساب"><AccountCodeSelect label="إلى حساب" value={toAccount} onChange={setToAccount} /></Field>
        </FormSection>
        <FormSection title="الأصول المستحقة" hint="آلات الإنتاج تُهلك بـ«مستند إهلاك يدوي» تُدخل فيه ساعات تشغيلها.">
          <div className="col-span-2"><ListTable heads={["الأصل", "القيمة الدفترية", "من", "إلى", "الإهلاك"]} empty={!list.length && (isFetching ? "جاري الحساب..." : "لا يوجد إهلاك مستحق حتى هذا التاريخ")}>
            {list.map(d => <tr key={d.assetId} className="border-t"><td className="p-2"><b className="font-mono">{d.code}</b> {d.name}</td><td className="p-2" dir="ltr">{money(d.bookValue)}</td><td className="p-2">{d.from}</td><td className="p-2">{d.to}</td><td className="p-2 font-semibold" dir="ltr">{money(d.amount)}</td></tr>)}
          </ListTable></div>
        </FormSection>
        {issued && <FormSection title="نتيجة الإصدار">
          <div className="col-span-2"><ListTable heads={["كود الأصل", "الأصل", "الإهلاك", "المستند", "الحالة"]}>
            {issued.flatMap(d => d.lines.map(l => <tr key={`${d.id}-${l.code}`} className="border-t"><td className="p-2 font-mono">{l.code}</td><td className="p-2">{l.name}</td><td className="p-2" dir="ltr">{money(l.amount)}</td><td className="p-2 font-mono">{d.number}</td><td className="p-2"><Badge tone={d.posted ? "ok" : "draft"}>{d.posted ? "مرحّل" : "مسودة"}</Badge></td></tr>))}
          </ListTable></div>
        </FormSection>}
    </FormWindow>
  );
}
