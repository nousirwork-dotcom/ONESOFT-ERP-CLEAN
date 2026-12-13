import { useMemo, useState } from "react";
import { Send } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/core/ui/input";
import { FormSection, FormWindow } from "@/shared/components/FormWindow";
import { Field, FIELD } from "@/modules/assets/pages/parts";
import DateSegmentInput from "@/shared/components/DateSegmentInput";
import { trpc } from "@/shared/lib/trpc";
import type { OwnedTable } from "@/shared/components/OwnershipBar";

/**
 * «نقل الملكية» on a branch server (design §5.3): hands over to the head office the
 * branch's documents of one kind, by book, period and number range, after showing
 * how many. The head office is the only destination.
 */
const KINDS: Array<[OwnedTable, string]> = [
  ["sale", "فواتير المبيعات ومرتجعاتها"],
  ["purchase", "فواتير المشتريات ومرتجعاتها"],
  ["receipt", "سندات القبض"],
  ["payment", "سندات الصرف"],
  ["stock", "سندات المخزون"],
  ["entry", "القيود"],
  ["count", "الجرد"],
];

export default function HandoverWindow({ onClose }: { onClose: () => void }) {
  const utils = trpc.useUtils();
  const [table, setTable] = useState<OwnedTable>("sale");
  const [journalId, setJournalId] = useState<number | null>(null);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [fromNumber, setFromNumber] = useState("");
  const [toNumber, setToNumber] = useState("");
  const { data: all = [] } = trpc.sync.pendingHandover.useQuery({ table });
  const { data: chosen = [], isFetching } = trpc.sync.pendingHandover.useQuery({
    table, journalId: journalId ?? undefined, fromDate: fromDate || undefined, toDate: toDate || undefined,
    fromNumber: fromNumber || undefined, toNumber: toNumber || undefined,
  });
  const books = useMemo(() => [...new Map(all.filter((d) => d.journalId).map((d) => [d.journalId!, d.book])).entries()], [all]);
  const handOver = trpc.sync.transferToHeadOffice.useMutation({
    onSuccess: async (r) => {
      toast.success(`سُلِّم ${r.transferred} مستند للمركز الرئيسي`);
      await Promise.all([utils.sync.pendingHandover.invalidate(), utils.sync.ownership.invalidate(), utils.sync.status.invalidate()]);
      onClose();
    },
    onError: (e) => toast.error(e.message),
  });
  const submit = () => {
    if (!chosen.length) return toast.info("لا توجد مستندات بهذه الشروط");
    if (!window.confirm(`تسليم ${chosen.length} مستند للمركز الرئيسي؟ لن تُعدَّل بعدها من الفرع.`)) return;
    handOver.mutate({ table, ids: chosen.map((d) => d.id) });
  };

  return (
    <FormWindow wide icon={Send} title="نقل الملكية للمركز الرئيسي" submitLabel="تسليم"
      hint="يسلّم مستندات الفرع التي لم تُسلَّم بعد. بعد التسليم يراجعها المركز الرئيسي ويرحّلها، ويراها الفرع ويطبعها فقط."
      saving={handOver.isPending} disabled={!chosen.length} onClose={onClose} onSubmit={submit}>
      <FormSection title="المستندات">
        <Field label="نوع المستند">
          <select aria-label="نوع المستند" className={FIELD} value={table} onChange={(e) => { setTable(e.target.value as OwnedTable); setJournalId(null); }}>
            {KINDS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </Field>
        <Field label="الدفتر">
          <select aria-label="الدفتر" className={FIELD} value={journalId ?? ""} onChange={(e) => setJournalId(Number(e.target.value) || null)}>
            <option value="">كل الدفاتر</option>
            {books.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </Field>
        <Field label="من تاريخ"><DateSegmentInput value={fromDate} onChange={setFromDate} standalone /></Field>
        <Field label="إلى تاريخ"><DateSegmentInput value={toDate} onChange={setToDate} standalone /></Field>
        <Field label="من رقم"><Input dir="ltr" maxLength={100} value={fromNumber} onChange={(e) => setFromNumber(e.target.value)} /></Field>
        <Field label="إلى رقم"><Input dir="ltr" maxLength={100} value={toNumber} onChange={(e) => setToNumber(e.target.value)} /></Field>
      </FormSection>
      <FormSection title={isFetching ? "جاري العدّ..." : `سيُسلَّم ${chosen.length} مستند من ${all.length} لم تُسلَّم بعد`}>
        <div className="max-h-48 overflow-auto rounded border bg-white" style={{ gridColumn: "1 / -1" }}>
          <table className="w-full text-[11px]">
            <thead><tr data-ui="grid-head"><th className="px-2 py-1 text-right">الرقم</th><th className="px-2 py-1 text-right">التاريخ</th><th className="px-2 py-1 text-right">الدفتر</th><th className="px-2 py-1 text-right">موعد التسليم التلقائي</th></tr></thead>
            <tbody>
              {chosen.slice(0, 200).map((d) => (
                <tr key={d.id} className="border-t">
                  <td className="px-2 py-0.5 font-mono" dir="ltr">{d.number}</td><td className="px-2 py-0.5">{d.day}</td><td className="px-2 py-0.5">{d.book}</td>
                  <td className="px-2 py-0.5">{d.dueAt ? new Date(d.dueAt).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" }) : "يدوي"}</td>
                </tr>
              ))}
              {!chosen.length && <tr><td colSpan={4} className="px-2 py-3 text-center text-slate-400">لا توجد مستندات بهذه الشروط</td></tr>}
            </tbody>
          </table>
          {chosen.length > 200 && <p className="px-2 py-1 text-[10px] text-slate-400">يُعرض أول 200، ويُسلَّم الكل.</p>}
        </div>
      </FormSection>
    </FormWindow>
  );
}
