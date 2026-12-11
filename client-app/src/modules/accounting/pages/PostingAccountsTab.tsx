import { trpc } from "@/shared/lib/trpc";
import { toast } from "sonner";
import { BORDER, HEAD_BG, INPUT } from "./postingShared";
import { CELL } from "./postingUi";

/** The accounts each document book posts to. Without them its documents cannot make an entry. */

const FIELDS: Record<string, string> = {
  purchase: "المشتريات", supplier: "الموردين", cash: "الصندوق", tax: "الضريبة", discount: "الخصم",
  sales: "المبيعات", customer: "العملاء", inventory: "المخزون", cost: "تكلفة المبيعات",
};
const TYPES: Record<string, string> = {
  purchase_invoice: "دفاتر فواتير المشتريات", purchase_return: "دفاتر مردود المشتريات",
  sales_invoice: "دفاتر فواتير المبيعات", sales_return: "دفاتر مردود المبيعات",
  stock_receipt_items: "دفاتر توريد المخزون", stock_issue_items: "دفاتر صرف المخزون", inventory_count: "دفاتر الجرد",
};
const NOTES: Record<string, string> = {
  sales_invoice: "لو محدد «روابط الحسابات» في الدفتر نفسه، فهي اللي بتشتغل بدل دول.",
  sales_return: "لو محدد «روابط الحسابات» في الدفتر نفسه، فهي اللي بتشتغل بدل دول.",
  stock_receipt_items: "«المشتريات» لتوريد المشتريات والتوريد اليدوي، و«تكلفة المبيعات» لمردود المبيعات.",
  inventory_count: "«تكلفة المبيعات» هنا هي حساب فروق الجرد.",
};

export default function PostingAccountsTab() {
  const utils = trpc.useUtils();
  const { data, error } = trpc.postingEngine.bookAccounts.useQuery();
  const { data: accounts = [] } = trpc.accounts.list.useQuery();
  const save = trpc.postingEngine.setBookAccount.useMutation({
    onSuccess: () => { toast.success("تم الحفظ"); },
    onError: (e) => { toast.error(e.message); },
    onSettled: () => { void utils.postingEngine.bookAccounts.invalidate(); },
  });
  if (error) return <p style={{ color: "#B91C1C" }}>{error.message}</p>;
  if (!data) return <p className="text-slate-500">جاري التحميل...</p>;
  const postable = accounts.filter((a) => a.allowPosting && !a.isParent);
  const locked = !data.canEdit || save.isPending;
  const picker = (label: string, value: number | null, empty: string, onChange: (id: number | null) => void) => (
    <select className={`${INPUT} w-full`} aria-label={label} disabled={locked} value={value ?? ""} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">{empty}</option>
      {postable.map((a) => <option key={a.id} value={a.id}>{a.code} - {a.name}</option>)}
    </select>
  );

  return (
    <div className="space-y-4">
      <p className="text-slate-600">
        الحسابات اللي كل دفتر بيرحّل عليها. اختار من صف «كل الدفاتر» عشان تحدد نفس الحساب لكل دفاتر النوع مرة واحدة.
        {!data.canEdit && " للعرض فقط: التغيير يحتاج صلاحية مدير."}
      </p>
      {data.types.map((group) => (
        <section key={group.type} className="border rounded overflow-x-auto bg-white" style={{ borderColor: BORDER }}>
          <h3 className="px-3 py-1.5 font-bold">{TYPES[group.type] ?? group.type} {NOTES[group.type] && <span className="font-normal text-[11px] text-slate-500">{NOTES[group.type]}</span>}</h3>
          <table className="w-full" style={{ tableLayout: "fixed", minWidth: 760 }}>
            <thead style={{ background: HEAD_BG }}><tr><th className={CELL}>الدفتر</th>{group.fields.map((field) => <th key={field} className={CELL}>{FIELDS[field]}</th>)}</tr></thead>
            <tbody>
              {group.books.length > 1 && (
                <tr style={{ background: "#FAF9F6" }}>
                  <td className={`${CELL} font-semibold`}>كل الدفاتر</td>
                  {group.fields.map((field) => <td key={field} className={CELL}>
                    {picker(`${FIELDS[field]} لكل ${TYPES[group.type]}`, null, "اختر للكل...", (accountId) => {
                      if (!accountId) return;
                      const replaced = group.books.filter((b) => b.accounts[field] && b.accounts[field] !== accountId).length;
                      if (replaced && !window.confirm(`${replaced} دفتر متحدد له حساب مختلف وهيتغيّر. متابعة؟`)) return;
                      save.mutate({ journalIds: group.books.map((b) => b.id), field, accountId });
                    })}
                  </td>)}
                </tr>
              )}
              {group.books.map((book) => (
                <tr key={book.id} className="border-t" style={{ borderColor: "var(--tone-F0EDE8)" }}>
                  <td className={CELL}>{book.name} <span className="font-mono text-slate-400">{book.code}</span></td>
                  {group.fields.map((field) => <td key={field} className={CELL}>
                    {picker(`${FIELDS[field]} ${book.name}`, book.accounts[field] ?? null, "غير محدد", (accountId) => save.mutate({ journalIds: [book.id], field, accountId }))}
                  </td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </div>
  );
}
