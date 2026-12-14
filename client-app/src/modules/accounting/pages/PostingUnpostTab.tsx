import { useState } from "react";
import { trpc } from "@/shared/lib/trpc";
import { toast } from "sonner";
import { HEAD_BG, INPUT, KIND_COLORS, KIND_LABELS, type PostingKind } from "./postingShared";
import { ACTION, CELL, Counters, duration, Field, keyOf, MAX_ROWS, money, Panel, printReport } from "./postingUi";

/**
 * Unposts back to a chosen document: everything posted after it, last first,
 * then the document itself. The documents stay saved.
 */

type Target = { kind: PostingKind; number: string; sameWarehouse: boolean };
type RunDocument = { type: PostingKind; table: string; id: number; number: string; day: string };
type UnpostDocument = RunDocument & { party: string; total: number; blocked: string | null };
type RunResult = {
  runId: string;
  action: "unpost" | "repost";
  total: number;
  done: RunDocument[];
  failed: Array<RunDocument & { error: string }>;
  stoppedByUser: boolean;
  durationMs: number;
};

const OUTCOME = { unpost: "اتفك ترحيله", repost: "اترحّل تاني" };

export default function PostingUnpostTab() {
  const utils = trpc.useUtils();
  const { data: sync } = trpc.sync.status.useQuery();
  const isBranch = sync?.node.role === "branch";
  const [target, setTarget] = useState<Target>({ kind: "sale", number: "", sameWarehouse: true });
  const [preview, setPreview] = useState<UnpostDocument[] | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [active, setActive] = useState<{ runId: string; total: number } | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);

  const finished = (action: RunResult["action"]) => ({
    onSuccess: (data: Omit<RunResult, "action">) => {
      setResult({ ...data, action });
      const text = `${action === "unpost" ? "اتفك ترحيل" : "اترحّل تاني"} ${data.done.length} مستند`;
      if (data.failed.length) toast.error(`${text}، ووقف عند ${data.failed[0].number}`);
      else if (data.stoppedByUser) toast.warning(`${text}، وأوقفته بنفسك`);
      else toast.success(text);
    },
    onError: (e: { message: string }) => { toast.error(e.message); },
    onSettled: () => {
      setActive(null);
      setPreview(null);
      void utils.postingEngine.log.invalidate();
      // An invoice open in another tab shows where it stands now.
      void Promise.all([utils.salesInvoices.invalidate(), utils.purchases.invalidate(), utils.documentTools.invalidate()]);
    },
  });
  const unpost = trpc.dailyPosting.unpostRun.useMutation(finished("unpost"));
  const repost = trpc.dailyPosting.repost.useMutation(finished("repost"));
  const stop = trpc.dailyPosting.stop.useMutation({ onError: (e) => toast.error(e.message) });
  const { data: progress } = trpc.dailyPosting.progress.useQuery({ runId: active?.runId ?? "" }, { enabled: !!active, refetchInterval: 700 });

  const busy = unpost.isPending || repost.isPending;
  const change = (next: Partial<Target>) => { setTarget({ ...target, ...next }); setPreview(null); };
  const documents = preview ?? [];
  const blocked = documents.filter((d) => d.blocked).length;

  const doPreview = async () => {
    if (!target.number.trim()) return toast.error("اكتب رقم المستند");
    setPreviewing(true);
    try {
      setPreview((await utils.dailyPosting.unpostPreview.fetch(target, { staleTime: 0 })).documents as UnpostDocument[]);
      setResult(null);
    } catch (e: any) {
      setPreview(null);
      toast.error(e?.message ?? String(e));
    } finally {
      setPreviewing(false);
    }
  };
  const start = () => {
    if (!window.confirm(`هيتفك ترحيل ${documents.length} مستند، من الآخر لحد ${target.number.trim()}. المستندات نفسها هتفضل محفوظة، وقيودها هتتشال. متابعة؟`)) return;
    const runId = crypto.randomUUID();
    setResult(null);
    setActive({ runId, total: documents.length });
    unpost.mutate({ ...target, runId, expected: documents.length });
  };
  const undo = () => {
    if (!result || !window.confirm(`هيترحّل تاني ${result.done.length} مستند بترتيب ترحيلهم الأصلي. متابعة؟`)) return;
    const newRunId = crypto.randomUUID();
    setActive({ runId: newRunId, total: result.done.length });
    repost.mutate({ runId: result.runId, newRunId });
  };
  const print = () => {
    if (!result) return;
    const row = (d: RunDocument, outcome: string, error: string) => [KIND_LABELS[d.type], d.number, d.day, outcome, error];
    printReport(
      result.action === "unpost" ? "نتيجة إلغاء ترحيل المستندات" : "نتيجة إعادة ترحيل المستندات",
      `الإجمالي ${result.total}، تم ${result.done.length}، بأخطاء ${result.failed.length}، المدة ${duration(result.durationMs)}`,
      [...result.failed.map((d) => row(d, "خطأ", d.error)), ...result.done.map((d) => row(d, OUTCOME[result.action], ""))],
    );
  };

  const done = (progress?.posted ?? 0) + (progress?.failed ?? 0);
  return (
    <div className="grid gap-3 items-start grid-cols-1 lg:grid-cols-2">
      <div className="min-w-0 space-y-3">
        <Panel title="إلغاء الترحيل حتى المستند">
          {isBranch && <p className="mb-2" style={{ color: "#B91C1C" }}>هذا الجهاز سيرفر فرع: إلغاء الترحيل يتم في المركز الرئيسي فقط.</p>}
          <fieldset disabled={busy} className="grid grid-cols-2 gap-x-4 gap-y-2">
            <Field label="نوع المستند">
              <select className={`${INPUT} w-full`} value={target.kind} onChange={(e) => change({ kind: e.target.value as PostingKind })}>
                {(Object.keys(KIND_LABELS) as PostingKind[]).map((kind) => <option key={kind} value={kind}>{KIND_LABELS[kind]}</option>)}
              </select>
            </Field>
            <Field label="رقم المستند">
              <input className={`${INPUT} w-full`} value={target.number} onChange={(e) => change({ number: e.target.value })}
                onKeyDown={(e) => { if (e.key === "Enter") void doPreview(); }} />
            </Field>
            <Field label="النطاق">
              <select className={`${INPUT} w-full`} value={target.sameWarehouse ? "same" : "all"} onChange={(e) => change({ sameWarehouse: e.target.value === "same" })}>
                <option value="same">فرع المستند فقط</option>
                <option value="all">كل الفروع</option>
              </select>
            </Field>
          </fieldset>
          <p className="mt-2 text-[11px] text-slate-600">
            بيفك كل اللي اترحّل بعد المستند ده، من الآخر للأول، وبعدين المستند نفسه. المستندات بتفضل محفوظة وآثارها بتفضل في الرصيد الآني.
          </p>
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <button type="button" onClick={doPreview} disabled={previewing || busy}
              className="px-4 py-1.5 rounded font-semibold text-white disabled:opacity-50" style={{ background: "#406B93" }}>
              {previewing ? "جاري المعاينة..." : "معاينة"}
            </button>
            <button type="button" onClick={start} disabled={!documents.length || !!blocked || busy || isBranch}
              className="px-4 py-1.5 rounded font-semibold text-white disabled:opacity-40" style={{ background: "#B91C1C" }}>
              {unpost.isPending ? "جاري التنفيذ..." : `بدء الإلغاء${preview ? ` (${documents.length})` : ""}`}
            </button>
            <button type="button" className={ACTION} disabled={!active || stop.isPending} onClick={() => active && stop.mutate({ runId: active.runId })}>توقف</button>
            <button type="button" className={ACTION} disabled={busy || result?.action !== "unpost" || !result.done.length || isBranch} onClick={undo}>
              {repost.isPending ? "جاري التراجع..." : "تراجع"}
            </button>
            <button type="button" className={ACTION} disabled={!result} onClick={print}>طباعة</button>
          </div>
        </Panel>

        {preview && (
          <Panel title={`هيتفك ترحيلهم بالترتيب ده (${documents.length})`}>
            <p className="mb-2 text-[12px] font-semibold text-slate-800">{documents.length === 1 ? "لا يوجد مستند رُحّل بعده، فيُلغى ترحيله وحده." : `لإلغاء ترحيل ${target.number.trim()} يُلغى أولًا ترحيل ما رُحّل بعده (${documents.length - 1})، ثم المستند نفسه. الإجمالي: ${documents.length}.`}</p>
            {blocked > 0 && <p className="mb-2 font-semibold" style={{ color: "#B91C1C" }}>فيه {blocked} مستند ممنوع فك ترحيله، فالعملية مش هتبدأ.</p>}
            <div className="overflow-x-auto">
              <table className="w-full text-[11px]">
                <thead style={{ background: HEAD_BG }}>
                  <tr>
                    <th className="w-8 text-center">#</th><th className={CELL}>نوع المستند</th><th className={CELL}>رقم المستند</th>
                    <th className={CELL}>التاريخ</th><th className={CELL}>العميل / المورد</th><th className="px-2 py-1 text-left">الإجمالي</th>
                  </tr>
                </thead>
                <tbody>
                  {documents.slice(0, MAX_ROWS).map((d, i) => (
                    <tr key={keyOf(d)} className="border-b" style={{ borderColor: "var(--tone-F0EDE8)", background: d.blocked ? "#FEF2F2" : undefined }}>
                      <td className="text-center text-slate-400">{i + 1}</td>
                      <td className={`${CELL} font-semibold`} style={{ color: KIND_COLORS[d.type] }}>{KIND_LABELS[d.type]}</td>
                      <td className={`${CELL} font-mono`} dir="ltr">{d.number}</td>
                      <td className={`${CELL} font-mono whitespace-nowrap`}>{d.day}</td>
                      <td className={CELL}>{d.party}{d.blocked && <div style={{ color: "#B91C1C" }}>{d.blocked}</div>}</td>
                      <td className="px-2 py-1 text-left font-mono">{money(d.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {documents.length > MAX_ROWS && <p className="mt-1 text-slate-500">معروض أول {MAX_ROWS} مستند. العدد والإلغاء يشملوا الكل.</p>}
            </div>
          </Panel>
        )}
      </div>

      <Panel title="متابعة الإلغاء والنتائج">
        {active && (
          <div aria-live="polite">
            <Counters items={[["الإجمالي", active.total], ["تم", progress?.posted ?? 0, "#15803D"], ["المتبقي", Math.max(0, active.total - done)], ["المدة", duration(progress?.elapsedMs ?? 0)]]} />
            <div className="h-2 rounded overflow-hidden" style={{ background: "#E7E5E4" }}>
              <div className="h-full" style={{ width: `${(done / active.total) * 100}%`, background: "#15803D", transition: "width .3s" }} />
            </div>
            <p className="mt-2 text-slate-600">المستند الحالي: <span className="font-mono" dir="ltr">{progress?.current}</span></p>
          </div>
        )}
        {!active && !result && <p className="text-slate-500">اكتب رقم المستند واعمل معاينة. حالة التنفيذ والأخطاء هتظهر هنا.</p>}
        {!active && result && (
          <>
            <Counters items={[["الإجمالي", result.total], [OUTCOME[result.action], result.done.length, "#15803D"], ["خطأ", result.failed.length, "#B91C1C"], ["المتبقي", result.total - result.done.length - result.failed.length], ["المدة", duration(result.durationMs)]]} />
            <div className="overflow-x-auto">
              <table className="w-full text-[11px]">
                <thead style={{ background: HEAD_BG }}>
                  <tr><th className={CELL}>نوع المستند</th><th className={CELL}>رقم المستند</th><th className={CELL}>التاريخ</th><th className={CELL}>النتيجة</th><th className={CELL}>شرح الخطأ</th></tr>
                </thead>
                <tbody>
                  {[...result.failed, ...result.done].slice(0, MAX_ROWS).map((d) => {
                    const error = "error" in d ? String(d.error) : null;
                    return (
                      <tr key={keyOf(d)} className="border-b align-top" style={{ borderColor: "var(--tone-F0EDE8)", background: error ? "#FEF2F2" : undefined }}>
                        <td className={`${CELL} font-semibold`} style={{ color: KIND_COLORS[d.type] }}>{KIND_LABELS[d.type]}</td>
                        <td className={`${CELL} font-mono`} dir="ltr">{d.number}</td>
                        <td className={`${CELL} font-mono whitespace-nowrap`}>{d.day}</td>
                        <td className={`${CELL} font-semibold whitespace-nowrap`} style={{ color: error ? "#B91C1C" : "#15803D" }}>{error ? "✗ خطأ" : `✓ ${OUTCOME[result.action]}`}</td>
                        <td className={`${CELL} whitespace-pre-line`}>{error}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Panel>
    </div>
  );
}
