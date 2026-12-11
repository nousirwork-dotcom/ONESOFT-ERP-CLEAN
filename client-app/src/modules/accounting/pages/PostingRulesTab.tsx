import DateSegmentInput from "@/shared/components/DateSegmentInput";
import { Fragment, useEffect, useState } from "react";
import { trpc } from "@/shared/lib/trpc";
import { toast } from "sonner";
import { BORDER, HEAD_BG, INPUT, KIND_COLORS, KIND_LABELS, MODE_LABELS, type PostingMode } from "./postingShared";

/** One rule per document type; a book follows its type unless given an exception. */

const MODES = Object.keys(MODE_LABELS) as PostingMode[];
const MODE_HELP: Record<PostingMode, string> = {
  auto: "يترحّل فور الحفظ. لو الترحيل فشل، المستند يفضل محفوظ والسبب يظهر في السجل.",
  manual: "من زر الترحيل في المستند، أو من مركز الترحيل.",
  periodic: "زر الترحيل في المستند مقفول، والترحيل من هنا بس.",
  disabled: "لا يترحّل من أي مكان.",
};


export default function PostingRulesTab() {
  const utils = trpc.useUtils();
  const { data, error } = trpc.postingEngine.rules.useQuery();
  const [open, setOpen] = useState<string | null>(null);
  const [closedUntil, setClosedUntil] = useState("");
  useEffect(() => { if (data) setClosedUntil(data.settings.closedUntil ?? ""); }, [data?.settings.closedUntil]);

  const options = {
    onSuccess: () => { toast.success("تم الحفظ"); },
    onError: (e: { message: string }) => { toast.error(e.message); },
    onSettled: () => { void utils.postingEngine.rules.invalidate(); },
  };
  const setRule = trpc.postingEngine.setRule.useMutation(options);
  const setBook = trpc.postingEngine.setBook.useMutation(options);
  const setSettings = trpc.postingEngine.setSettings.useMutation(options);
  const setFxAccount = trpc.postingEngine.setFxAccount.useMutation(options);
  const { data: accounts = [] } = trpc.accounts.list.useQuery();

  if (error) return <p className="p-3" style={{ color: "#B91C1C" }}>{error.message}</p>;
  if (!data) return <p className="p-3 text-slate-500">جاري التحميل...</p>;
  const locked = !data.canEdit || setRule.isPending || setBook.isPending || setSettings.isPending;

  return (
    <div className="space-y-3" style={{ maxWidth: 900 }}>
      {!data.canEdit && <p className="text-slate-500">للعرض فقط: تغيير القواعد يحتاج صلاحية مدير.</p>}
      <div className="border rounded overflow-hidden bg-white" style={{ borderColor: BORDER }}>
        <table className="w-full">
          <thead style={{ background: HEAD_BG }}>
            <tr>
              <th className="px-3 py-1.5 text-right">نوع المستند</th>
              <th className="px-3 py-1.5 text-right">طريقة الترحيل</th>
              <th className="px-3 py-1.5 text-center">فك الترحيل</th>
              <th className="px-3 py-1.5 text-right">استثناءات الدفاتر</th>
            </tr>
          </thead>
          <tbody>
            {data.kinds.map((k) => {
              const exceptions = k.books.filter((b) => b.mode || !b.allowUnpost).length;
              return (
                <Fragment key={k.kind}>
                  <tr className="border-t align-top" style={{ borderColor: "var(--tone-EEEAE1)" }}>
                    <td className="px-3 py-2 font-bold" style={{ color: KIND_COLORS[k.kind] }}>{KIND_LABELS[k.kind]}</td>
                    <td className="px-3 py-2">
                      <select className={INPUT} aria-label={`طريقة ترحيل ${KIND_LABELS[k.kind]}`} value={k.mode} disabled={locked}
                        onChange={(e) => setRule.mutate({ kind: k.kind, mode: e.target.value as PostingMode, allowUnpost: k.allowUnpost })}>
                        {MODES.map((m) => <option key={m} value={m}>{MODE_LABELS[m]}</option>)}
                      </select>
                      <div className="text-[11px] text-slate-500 mt-0.5">{MODE_HELP[k.mode]}</div>
                    </td>
                    <td className="px-3 py-2 text-center">
                      <label className="inline-flex items-center gap-1 cursor-pointer">
                        <input type="checkbox" checked={k.allowUnpost} disabled={locked}
                          onChange={() => setRule.mutate({ kind: k.kind, mode: k.mode, allowUnpost: !k.allowUnpost })} />
                        مسموح
                      </label>
                    </td>
                    <td className="px-3 py-2">
                      <button type="button" className="underline text-slate-600" aria-expanded={open === k.kind} onClick={() => setOpen(open === k.kind ? null : k.kind)}>
                        {exceptions ? `${exceptions} من ${k.books.length} دفتر` : `لا يوجد (${k.books.length} دفتر)`}
                      </button>
                    </td>
                  </tr>
                  {open === k.kind && k.books.map((b) => (
                    <tr key={b.id} style={{ background: "#FAF9F6" }}>
                      <td className="px-3 py-1 pr-8">{b.name} <span className="font-mono text-slate-400">{b.code}</span></td>
                      <td className="px-3 py-1">
                        <select className={INPUT} aria-label={`طريقة ترحيل دفتر ${b.name}`} value={b.mode ?? ""} disabled={locked}
                          onChange={(e) => setBook.mutate({ journalId: b.id, mode: (e.target.value || null) as PostingMode | null, allowUnpost: b.allowUnpost })}>
                          <option value="">حسب النوع ({MODE_LABELS[k.mode]})</option>
                          {MODES.map((m) => <option key={m} value={m}>{MODE_LABELS[m]}</option>)}
                        </select>
                      </td>
                      <td className="px-3 py-1 text-center">
                        <label className="inline-flex items-center gap-1 cursor-pointer">
                          <input type="checkbox" checked={b.allowUnpost && k.allowUnpost} disabled={locked || !k.allowUnpost}
                            onChange={() => setBook.mutate({ journalId: b.id, mode: b.mode as PostingMode | null, allowUnpost: !b.allowUnpost })} />
                          مسموح
                        </label>
                      </td>
                      <td />
                    </tr>
                  ))}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="border rounded p-3 bg-white space-y-3" style={{ borderColor: BORDER }}>
        <h3 className="font-bold text-slate-700">شروط الترحيل</h3>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="posting-closed-until" className="font-semibold text-slate-600">الفترة مقفولة حتى</label>
          <span role="group" aria-label="الفترة مغلقة حتى" className="inline-block w-40"><DateSegmentInput value={closedUntil} onChange={setClosedUntil} standalone className="h-9 w-full text-xs" disabled={locked} /></span>
          <button type="button" disabled={locked || closedUntil === (data.settings.closedUntil ?? "")}
            className="px-3 py-1 rounded font-semibold text-white disabled:opacity-40" style={{ background: "#406B93" }}
            onClick={() => setSettings.mutate({ closedUntil: closedUntil || null, requirePostedStock: data.settings.requirePostedStock })}>حفظ</button>
          <span className="text-[11px] text-slate-500">أي مستند بتاريخ اليوم ده أو قبله لا يترحّل ولا يتفك ترحيله. فضّيه لو مفيش قفل.</span>
        </div>
        <label className="flex items-start gap-2 cursor-pointer">
          <input type="checkbox" className="mt-1" checked={data.settings.requirePostedStock} disabled={locked}
            onChange={() => setSettings.mutate({ closedUntil: data.settings.closedUntil, requirePostedStock: !data.settings.requirePostedStock })} />
          <span>
            <strong className="text-slate-600">امنع ترحيل البيع قبل ترحيل مشترياته</strong>
            <span className="block text-[11px] text-slate-500">لو الرصيد المرحّل من الصنف أقل من الكمية المباعة أو المرتجعة للمورد، الترحيل يترفض.</span>
          </span>
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="posting-fx-account" className="font-semibold text-slate-600">حساب فروق العملة</label>
          <select id="posting-fx-account" className={INPUT} style={{ maxWidth: 280 }} disabled={locked || setFxAccount.isPending} value={data.settings.fxAccountId ?? ""}
            onChange={(e) => setFxAccount.mutate({ accountId: Number(e.target.value) || null })}>
            <option value="">غير محدد</option>
            {accounts.filter((a) => a.allowPosting && !a.isParent).map((a) => <option key={a.id} value={a.id}>{a.code} - {a.name}</option>)}
          </select>
          <span className="text-[11px] text-slate-500">لما تحصّل أو تسدد فاتورة بعملة أجنبية وسعرها اتغيّر، الفرق يتسجل فيه.</span>
        </div>
      </div>
    </div>
  );
}
