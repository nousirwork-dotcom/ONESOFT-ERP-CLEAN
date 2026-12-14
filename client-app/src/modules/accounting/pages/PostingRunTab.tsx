import { HoldDialog, type HoldDoc } from "@/shared/components/PostingHold";
import { PeriodPresets } from "@/shared/components/PeriodPresets";
import DateSegmentInput from "@/shared/components/DateSegmentInput";
import { useState } from "react";
import { trpc } from "@/shared/lib/trpc";
import { toast } from "sonner";
import { HEAD_BG, INPUT, KIND_COLORS, KIND_LABELS, type PostingKind } from "./postingShared";
import { ACTION, CELL as cell, Counters, duration, Field, keyOf, MAX_ROWS, money, Panel, printReport } from "./postingUi";

/** Choices and preview on one side; the run's progress and results on the other. */

const HOLD = "whitespace-nowrap rounded border border-stone-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 hover:bg-stone-100 disabled:opacity-40";
type Grouping = "by_day" | "by_type" | "by_entry";
type OnError = "stop" | "continue";
type PeriodDocument = { type: PostingKind; table: "purchase" | "sale" | "stock" | "receipt" | "payment" | "entry" | "count"; id: number; number: string; day: string; party: string; total: number };
type Preview = { documents: PeriodDocument[]; excluded: Array<PeriodDocument & { reason: string; onHold: boolean }> };
type RunResult = {
  runId: string;
  testOnly: boolean;
  stoppedByUser: boolean;
  durationMs: number;
  completed: boolean;
  total: number;
  posted: PeriodDocument[];
  postedCount: number;
  failed: Array<PeriodDocument & { error: string }>;
  warnings: Array<PeriodDocument & { warnings: string[] }>;
  stoppedAt: PeriodDocument | null;
};

const localDate = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const today = () => localDate(new Date());
const monthStart = () => today().slice(0, 8) + "01";

function printResult(result: RunResult, period: string) {
  const problems = new Map(result.warnings.map((d) => [keyOf(d), d.warnings.join(" — ")]));
  const row = (d: PeriodDocument, outcome: string, error: string) => [KIND_LABELS[d.type], d.number, d.day, outcome, error];
  printReport(
    result.testOnly ? "نتيجة فحص المستندات (لم يُرحَّل شيء)" : "نتيجة ترحيل المستندات",
    `${period} — الإجمالي ${result.total}، بدون أخطاء ${result.postedCount}، بأخطاء ${result.failed.length}${result.testOnly ? `، نواقص ${result.warnings.length}` : ""}، المدة ${duration(result.durationMs)}`,
    [
      ...result.failed.map((d) => row(d, "خطأ", [d.error, problems.get(keyOf(d))].filter(Boolean).join(" — "))),
      ...result.posted.map((d) => row(d, !result.testOnly ? "اترحّل" : problems.has(keyOf(d)) ? "نواقص" : "سليم", problems.get(keyOf(d)) ?? "")),
    ],
  );
}

export default function PostingRunTab() {
  const utils = trpc.useUtils();
  const { data: warehouses = [] } = trpc.warehouses.list.useQuery();
  const { data: sync } = trpc.sync.status.useQuery();
  const isBranch = sync?.node.role === "branch";

  const [fromDate, setFromDate] = useState(monthStart());
  const [toDate, setToDate] = useState(today());
  const [warehouseId, setWarehouseId] = useState<number | "">("");
  const [grouping, setGrouping] = useState<Grouping>("by_day");
  const [onError, setOnError] = useState<OnError>("stop");
  const [fromNumber, setFromNumber] = useState("");
  const [toNumber, setToNumber] = useState("");
  const [pickDocuments, setPickDocuments] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [order, setOrder] = useState(() => (Object.keys(KIND_LABELS) as PostingKind[]).map((type) => ({ type, included: true })));
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [active, setActive] = useState<{ runId: string; total: number } | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);
  const [holding, setHolding] = useState<{ doc: HoldDoc; held: boolean } | null>(null);
  // The period the shown result belongs to; the fields may change after it.
  const [printedPeriod, setPrintedPeriod] = useState("");

  const typeOrder = order.filter((o) => o.included).map((o) => o.type);
  const input = {
    fromDate, toDate, grouping, typeOrder,
    ...(fromNumber.trim() ? { fromNumber: fromNumber.trim() } : {}),
    ...(toNumber.trim() ? { toNumber: toNumber.trim() } : {}),
    ...(warehouseId === "" ? {} : { warehouseId: Number(warehouseId) }),
  };

  const run = trpc.dailyPosting.run.useMutation({
    onSuccess: (data) => {
      setResult(data as RunResult);
      // After a test the previewed list is still what a real run would post.
      if (!data.testOnly) changed();
      if (data.testOnly) toast[data.completed ? "success" : "error"](`الفحص: ${data.failed.length} مستند لن يترحّل، و${data.warnings.length} فيه نواقص`);
      else if (data.stoppedByUser) toast.warning(`أوقفت الترحيل بعد ${data.postedCount} مستند`);
      else if (data.completed) toast.success(`تم ترحيل ${data.postedCount} مستند`);
      else toast.error(data.stoppedAt ? `توقف الترحيل بعد ${data.postedCount} مستند` : `اترحّل ${data.postedCount} وفشل ${data.failed.length}`);
    },
    onError: (e) => toast.error(e.message),
    onSettled: () => {
      setActive(null);
      void utils.postingEngine.log.invalidate();
    },
  });
  const stop = trpc.dailyPosting.stop.useMutation({ onError: (e) => toast.error(e.message) });
  const undo = trpc.dailyPosting.undo.useMutation({
    onSuccess: (data) => {
      if (data.stoppedAt) {
        toast.error(`التراجع وقف عند ${data.stoppedAt.number}. اتفك ترحيل ${data.undone} والباقي ${data.remaining}`, { description: data.stoppedAt.error, duration: 15000 });
      } else {
        toast.success(`تم التراجع: اتفك ترحيل ${data.undone} مستند`);
        setResult(null);
      }
      changed();
      void utils.postingEngine.log.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const { data: progress } = trpc.dailyPosting.progress.useQuery(
    { runId: active?.runId ?? "" },
    { enabled: !!active, refetchInterval: 700 },
  );

  const changed = () => { setPreview(null); setPicked(new Set()); };
  const move = (index: number, delta: number) => {
    const next = [...order];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    setOrder(next);
    changed();
  };

  const doPreview = async () => {
    if (!typeOrder.length) return toast.error("اختر نوع مستند واحد على الأقل");
    if (!fromDate || !toDate) return toast.error("حدد الفترة");
    if (fromDate > toDate) return toast.error("تاريخ البداية بعد تاريخ النهاية");
    setPreviewing(true);
    try {
      setPreview(await utils.dailyPosting.preview.fetch(input, { staleTime: 0 }) as Preview);
      setPicked(new Set());
      setResult(null);
    } catch (e: any) {
      toast.error(e?.message ?? String(e));
    } finally {
      setPreviewing(false);
    }
  };

  const documents = preview?.documents ?? [];
  const chosen = pickDocuments ? documents.filter((d) => picked.has(keyOf(d))) : documents;
  const problemsOf = (key: string) => result?.warnings.find((d) => keyOf(d) === key)?.warnings ?? [];
  const start = (testOnly: boolean) => {
    if (!chosen.length) return;
    if (!testOnly && !window.confirm(`سيتم ترحيل ${chosen.length} مستند بالترتيب المعروض. متابعة؟`)) return;
    const runId = crypto.randomUUID();
    setResult(null);
    setPrintedPeriod(`من ${fromDate} إلى ${toDate}`);
    setActive({ runId, total: chosen.length });
    run.mutate({
      ...input, runId, testOnly,
      // A check goes through every document to show all the problems at once.
      onError: testOnly ? "continue" : onError,
      // Exactly what was previewed: a document saved since then waits for the next run.
      only: chosen.map((d) => ({ table: d.table, id: d.id })),
    });
  };
  const pick = (key: string) => {
    const next = new Set(picked);
    if (!next.delete(key)) next.add(key);
    setPicked(next);
  };

  // The real sequence for the chosen method and type order.
  const names = typeOrder.map((type) => KIND_LABELS[type]).join(" ← ");
  const sequence = !typeOrder.length ? "" : grouping === "by_day"
    ? `${fromDate}: ${names}، وبعدين اليوم اللي بعده بنفس الترتيب، لحد ${toDate}.`
    : grouping === "by_type"
      ? `من ${fromDate} إلى ${toDate}: ${names}. كل نوع يخلص للفترة كلها قبل اللي بعده.`
      : "اللي اتحفظ الأول يترحّل الأول، مهما كان نوعه أو تاريخه.";
  const busy = run.isPending || undo.isPending;
  // Errors first, then documents with something missing.
  const resultRows = result ? [...result.failed, ...[...result.posted].sort((a, b) => Number(!!problemsOf(keyOf(b)).length) - Number(!!problemsOf(keyOf(a)).length))] : [];
  const done = (progress?.posted ?? 0) + (progress?.failed ?? 0);
  return (
    <div className="grid gap-3 items-start grid-cols-1 lg:grid-cols-2">
      <div className="min-w-0 space-y-3">
        <Panel title="اختيار المستندات">
          {isBranch && (
            <p className="mb-2 p-2 rounded" style={{ background: "#FEF2F2", border: "1px solid #FECACA", color: "#B91C1C" }}>
              هذا الجهاز سيرفر فرع: الترحيل يتم في المركز الرئيسي فقط.
            </p>
          )}
          <fieldset disabled={busy} className="grid grid-cols-2 gap-x-4 gap-y-2">
            <Field label="الفرع / المخزن">
              <select className={`${INPUT} w-full`} value={warehouseId} onChange={(e) => { setWarehouseId(e.target.value === "" ? "" : Number(e.target.value)); changed(); }}>
                <option value="">الكل</option>
                {(warehouses as any[]).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </Field>
            <Field label="طريقة الترحيل">
              <select className={`${INPUT} w-full`} value={grouping} onChange={(e) => { setGrouping(e.target.value as Grouping); changed(); }}>
                <option value="by_day">يوم بيوم: مشتريات اليوم ثم مبيعاته</option>
                <option value="by_type">الفترة كلها: كل المشتريات ثم كل المبيعات</option>
                <option value="by_entry">بترتيب الإدخال: حسب وقت الحفظ</option>
              </select>
            </Field>
            <Field label="من تاريخ"><DateSegmentInput value={fromDate} onChange={(v) => { setFromDate(v); changed(); }} standalone className="h-9 w-full text-xs" /></Field>
            <Field label="إلى تاريخ"><DateSegmentInput value={toDate} onChange={(v) => { setToDate(v); changed(); }} standalone className="h-9 w-full text-xs" /></Field>
            <div className="col-span-2 flex items-end"><PeriodPresets from={fromDate} to={toDate} onPick={(from, to) => { setFromDate(from); setToDate(to); changed(); }} /></div>
            <Field label="من مستند رقم"><input className={`${INPUT} w-full`} value={fromNumber} placeholder="الكل" onChange={(e) => { setFromNumber(e.target.value); changed(); }} /></Field>
            <Field label="إلى مستند رقم"><input className={`${INPUT} w-full`} value={toNumber} placeholder="الكل" onChange={(e) => { setToNumber(e.target.value); changed(); }} /></Field>
            <div className="col-span-2">
              <span className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                {grouping === "by_entry" ? "أنواع المستندات" : `أنواع المستندات وترتيب ترحيلها ${grouping === "by_day" ? "داخل كل يوم" : "للفترة كلها"}`}
              </span>
              {order.map((o, i) => (
                <div key={o.type} className="flex items-center gap-2 px-2 py-0.5 border-b" style={{ borderColor: "var(--tone-EEEAE1)", opacity: o.included ? 1 : 0.5 }}>
                  <span className="w-4 text-center font-bold text-slate-400">{!o.included ? "–" : grouping === "by_entry" ? "" : typeOrder.indexOf(o.type) + 1}</span>
                  <label className="flex-1 flex items-center gap-2 font-semibold cursor-pointer" style={{ color: KIND_COLORS[o.type] }}>
                    <input type="checkbox" checked={o.included}
                      onChange={() => { setOrder(order.map((x, n) => (n === i ? { ...x, included: !x.included } : x))); changed(); }} />
                    {KIND_LABELS[o.type]}
                  </label>
                  <button type="button" className="px-1.5 rounded border text-slate-600 disabled:opacity-30" disabled={i === 0 || grouping === "by_entry"} onClick={() => move(i, -1)} aria-label={`تقديم ${KIND_LABELS[o.type]}`}>▲</button>
                  <button type="button" className="px-1.5 rounded border text-slate-600 disabled:opacity-30" disabled={i === order.length - 1 || grouping === "by_entry"} onClick={() => move(i, 1)} aria-label={`تأخير ${KIND_LABELS[o.type]}`}>▼</button>
                </div>
              ))}
            </div>
            {sequence && <p className="col-span-2 px-2 py-1 rounded text-[11px] text-slate-700" style={{ background: "var(--tone-F7F4EC)" }}><strong>هيترحّل كده:</strong> {sequence}</p>}
            <Field label="عند حدوث خطأ">
              <select className={`${INPUT} w-full`} value={onError} onChange={(e) => setOnError(e.target.value as OnError)}>
                <option value="stop">توقف عند حدوث خطأ</option>
                <option value="continue">سجّل الخطأ وكمّل</option>
              </select>
            </Field>
            <label className="flex items-center gap-2 self-end pb-1 font-semibold text-slate-600 cursor-pointer">
              <input type="checkbox" checked={pickDocuments} onChange={() => { setPickDocuments(!pickDocuments); setPicked(new Set()); }} />
              مستندات محددة
            </label>
          </fieldset>
          {onError === "continue" && (
            <p className="mt-2 text-[11px]" style={{ color: "#9A3412" }}>
              لو فاتورة مشتريات فشلت والترحيل كمّل، المبيعات اللي بعدها هتتحسب بمتوسط تكلفة من غيرها.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <button type="button" onClick={doPreview} disabled={previewing || busy}
              className="px-4 py-1.5 rounded font-semibold text-white disabled:opacity-50" style={{ background: "#406B93" }}>
              {previewing ? "جاري المعاينة..." : "معاينة"}
            </button>
            <button type="button" onClick={() => start(true)} disabled={!chosen.length || busy || isBranch} className={ACTION}
              title="يعرض كل مشاكل المستندات قبل الترحيل، من غير ما يرحّل حاجة">فحص المستندات</button>
            <button type="button" onClick={() => start(false)} disabled={!chosen.length || busy || isBranch}
              className="px-4 py-1.5 rounded font-semibold text-white disabled:opacity-40" style={{ background: "#15803D" }}>
              {run.isPending ? "جاري التنفيذ..." : `بدء الترحيل${preview ? ` (${chosen.length})` : ""}`}
            </button>
            <button type="button" disabled={!active || stop.isPending} className={ACTION} onClick={() => active && stop.mutate({ runId: active.runId })}>توقف</button>
            <button type="button" disabled={busy || !result || result.testOnly || !result.postedCount || isBranch} className={ACTION}
              onClick={() => { if (result && window.confirm(`هيتفك ترحيل المستندات اللي رحّلتها العملية دي (${result.postedCount})، من الآخر للأول. متابعة؟`)) undo.mutate({ runId: result.runId }); }}>
              {undo.isPending ? "جاري التراجع..." : "تراجع"}
            </button>
            <button type="button" disabled={!result} className={ACTION} onClick={() => result && printResult(result, printedPeriod)}>طباعة</button>
          </div>
        </Panel>

        {preview && (
          <Panel title={`مستندات بانتظار الترحيل (${documents.length})`}>
            {documents.length === 0 ? <p className="text-slate-500">لا توجد مستندات جاهزة للترحيل في هذه الفترة.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full text-[11px]">
                  <thead style={{ background: HEAD_BG }}>
                    <tr>
                      {pickDocuments && (
                        <th className="w-8"><input type="checkbox" aria-label="اختيار كل المستندات" checked={picked.size === documents.length}
                          onChange={() => setPicked(picked.size === documents.length ? new Set() : new Set(documents.map(keyOf)))} /></th>
                      )}
                      <th className="w-8 text-center">#</th><th className={cell}>نوع المستند</th><th className={cell}>رقم المستند</th>
                      <th className={cell}>التاريخ</th><th className={cell}>العميل / المورد / السبب</th><th className="px-2 py-1 text-left">الإجمالي</th><th className={cell}><span className="sr-only">تعليق الترحيل</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {documents.slice(0, MAX_ROWS).map((d, i) => (
                      <tr key={keyOf(d)} className="border-b" style={{ borderColor: "var(--tone-F0EDE8)" }}>
                        {pickDocuments && <td className="text-center"><input type="checkbox" aria-label={`اختيار ${d.number}`} checked={picked.has(keyOf(d))} onChange={() => pick(keyOf(d))} /></td>}
                        <td className="text-center text-slate-400">{i + 1}</td>
                        <td className={`${cell} font-semibold`} style={{ color: KIND_COLORS[d.type] }}>{KIND_LABELS[d.type]}</td>
                        <td className={`${cell} font-mono`} dir="ltr">{d.number || d.id}</td>
                        <td className={`${cell} font-mono whitespace-nowrap`}>{d.day}</td>
                        <td className={cell}>{d.party}</td>
                        <td className="px-2 py-1 text-left font-mono">{money(d.total)}</td>
                        <td className={cell}><button type="button" disabled={busy || isBranch} className={HOLD} aria-label={`تعليق ترحيل ${d.number}`} onClick={() => setHolding({ doc: d, held: false })}>تعليق</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {documents.length > MAX_ROWS && <p className="mt-1 text-slate-500">معروض أول {MAX_ROWS} مستند. الأعداد والترحيل يشملوا الكل.</p>}
              </div>
            )}
          </Panel>
        )}

        {!!preview?.excluded.length && (
          <Panel title={`مستبعد من الترحيل (${preview.excluded.length})`}>
            <p className="mb-2 text-slate-500">مستندات لا يرحّلها المركز. لا تُحسب أخطاء ولا توقف الترحيل.</p>
            <table className="w-full text-[11px]">
              <thead style={{ background: HEAD_BG }}><tr><th className={cell}>رقم المستند</th><th className={cell}>التاريخ</th><th className={cell}>السبب</th><th className={cell}><span className="sr-only">فك التعليق</span></th></tr></thead>
              <tbody>
                {preview.excluded.slice(0, MAX_ROWS).map((d) => (
                  <tr key={keyOf(d)} className="border-b" style={{ borderColor: "var(--tone-F0EDE8)" }}>
                    <td className={`${cell} font-mono`} dir="ltr">{d.number || d.id}</td>
                    <td className={`${cell} font-mono whitespace-nowrap`}>{d.day}</td>
                    <td className={cell}>{d.reason}</td>
                    <td className={cell}>{d.onHold && <button type="button" disabled={busy || isBranch} className={HOLD} aria-label={`فك تعليق ${d.number}`} onClick={() => setHolding({ doc: d, held: true })}>فك التعليق</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        )}
      </div>

      {holding && <HoldDialog {...holding} onDone={() => void doPreview()} onClose={() => setHolding(null)} />}
      <Panel title="متابعة الترحيل والنتائج">
        {active && (
          <div aria-live="polite">
            <Counters items={[["الإجمالي", active.total], ["تم بنجاح", progress?.posted ?? 0, "#15803D"], ["فشل", progress?.failed ?? 0, "#B91C1C"], ["المتبقي", Math.max(0, active.total - done)], ["المدة", duration(progress?.elapsedMs ?? 0)]]} />
            <div className="h-2 rounded overflow-hidden" style={{ background: "#E7E5E4" }}>
              <div className="h-full" style={{ width: `${(done / active.total) * 100}%`, background: "#15803D", transition: "width .3s" }} />
            </div>
            <p className="mt-2 text-slate-600">{stop.isSuccess && stop.variables?.runId === active.runId ? "هيقف بعد المستند الحالي..." : "المستند الحالي:"} <span className="font-mono" dir="ltr">{progress?.current}</span></p>
          </div>
        )}
        {!active && !result && <p className="text-slate-500">اعمل معاينة، وبعدين «فحص المستندات» عشان تشوف المشاكل، أو «بدء الترحيل». حالة التنفيذ والأخطاء هتظهر هنا.</p>}
        {result && (
          <>
            <Counters items={[["الإجمالي", result.total], ...(result.testOnly
              ? [["سليم", result.total - resultRows.filter((d) => "error" in d || problemsOf(keyOf(d)).length).length, "#15803D"], ["نواقص", result.warnings.length, "#92400E"]] as Array<[string, number, string]>
              : [["تم بنجاح", result.postedCount, "#15803D"]] as Array<[string, number, string]>), ["خطأ", result.failed.length, "#B91C1C"], ["المتبقي", result.total - result.postedCount - result.failed.length], ["المدة", duration(result.durationMs)]]} />
            {result.testOnly && <p className="mb-2 font-semibold text-slate-700">ده فحص فقط: مفيش أي مستند اترحّل. «خطأ» يمنع الترحيل، و«نواقص» ما تمنعوش بس لازم تتراجع.</p>}
            {result.stoppedByUser && <p className="mb-2 font-semibold" style={{ color: "#9A3412" }}>وقّفته بنفسك. المستندات اللي اترحّلت فضلت مرحّلة.</p>}
            {result.stoppedAt && <p className="mb-2 font-semibold" style={{ color: "#B91C1C" }}>الترحيل وقف عند أول خطأ. صلّح السبب، واعمل معاينة، ورحّل الباقي.</p>}
            <div className="overflow-x-auto">
              <table className="w-full text-[11px]">
                <thead style={{ background: HEAD_BG }}>
                  <tr><th className={cell}>نوع المستند</th><th className={cell}>رقم المستند</th><th className={cell}>التاريخ</th><th className={cell}>النتيجة</th><th className={cell}>المشاكل</th></tr>
                </thead>
                <tbody>
                  {resultRows.slice(0, MAX_ROWS).map((d) => {
                    const error = "error" in d ? String(d.error) : null;
                    const problems = problemsOf(keyOf(d));
                    return (
                      <tr key={keyOf(d)} className="border-b align-top" style={{ borderColor: "var(--tone-F0EDE8)", background: error ? "#FEF2F2" : problems.length ? "#FFFBEB" : undefined }}>
                        <td className={`${cell} font-semibold`} style={{ color: KIND_COLORS[d.type] }}>{KIND_LABELS[d.type]}</td>
                        <td className={`${cell} font-mono`} dir="ltr">{d.number || d.id}</td>
                        <td className={`${cell} font-mono whitespace-nowrap`}>{d.day}</td>
                        <td className={`${cell} font-semibold whitespace-nowrap`} style={{ color: error ? "#B91C1C" : problems.length ? "#92400E" : "#15803D" }}>{error ? "✗ خطأ" : problems.length ? "! نواقص" : result.testOnly ? "✓ سليم" : "✓ اترحّل"}</td>
                        <td className={cell}>
                          {error && <div className="whitespace-pre-line" style={{ color: "#B91C1C" }}>{error}</div>}
                          {problems.map((problem) => <div key={problem} style={{ color: "#92400E" }}>• {problem}</div>)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {result.failed.length + result.posted.length > MAX_ROWS && <p className="mt-1 text-slate-500">معروض أول {MAX_ROWS} نتيجة. الباقي في تبويب السجل.</p>}
          </>
        )}
      </Panel>
    </div>
  );
}
