import { useState, type ReactNode } from "react";
import { trpc } from "@/shared/lib/trpc";
import { toast } from "sonner";
import { BORDER, HEAD_BG, INPUT, KIND_COLORS, KIND_LABELS, type PostingKind } from "./postingShared";

/** Choices and preview on one side; the run's progress and results on the other. */

type Grouping = "by_day" | "by_type" | "by_entry";
type OnError = "stop" | "continue";
type PeriodDocument = { type: PostingKind; table: "purchase" | "sale"; id: number; number: string; day: string; party: string; total: number };
type Preview = { documents: PeriodDocument[]; excluded: Array<PeriodDocument & { reason: string }> };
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
  stoppedAt: PeriodDocument | null;
};

const MAX_ROWS = 500;
const ACTION = "px-4 py-1.5 rounded font-semibold border border-stone-300 bg-white text-slate-700 disabled:opacity-40";
const localDate = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const today = () => localDate(new Date());
const monthStart = () => today().slice(0, 8) + "01";
const keyOf = (d: { table: string; id: number }) => `${d.table}:${d.id}`;
const money = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const duration = (ms: number) => {
  const seconds = Math.floor(ms / 1000);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map((n) => String(n).padStart(2, "0")).join(":");
};

/** Prints the results through a hidden frame, so only the report is printed. */
function printResult(result: RunResult, period: string) {
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;width:0;height:0;border:0";
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  const add = (parent: HTMLElement, tag: string, text?: string) => {
    const element = doc.createElement(tag);
    if (text !== undefined) element.textContent = text;
    parent.appendChild(element);
    return element;
  };
  doc.documentElement.dir = "rtl";
  add(doc.head, "style", "body{font:12px Cairo,Tahoma,sans-serif}table{width:100%;border-collapse:collapse}th,td{border:1px solid #999;padding:3px 6px;text-align:right}thead{display:table-header-group}");
  add(doc.body, "h3", result.testOnly ? "نتيجة اختبار الترحيل (لم يُرحَّل شيء)" : "نتيجة ترحيل المستندات");
  add(doc.body, "p", `${period} — الإجمالي ${result.total}، بدون أخطاء ${result.postedCount}، بأخطاء ${result.failed.length}، المدة ${duration(result.durationMs)}`);
  const table = add(doc.body, "table");
  const head = add(add(table, "thead"), "tr");
  ["نوع المستند", "رقم المستند", "التاريخ", "النتيجة", "شرح الخطأ"].forEach((title) => add(head, "th", title));
  const body = add(table, "tbody");
  const row = (d: PeriodDocument, outcome: string, error: string) => {
    const line = add(body, "tr");
    [KIND_LABELS[d.type], d.number, d.day, outcome, error].forEach((value) => add(line, "td", value));
  };
  result.failed.forEach((d) => row(d, "خطأ", d.error));
  result.posted.forEach((d) => row(d, result.testOnly ? "سليم" : "اترحّل", ""));
  frame.contentWindow!.onafterprint = () => frame.remove();
  frame.contentWindow!.focus();
  frame.contentWindow!.print();
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border rounded overflow-hidden min-w-0" style={{ borderColor: BORDER, background: "#fff" }}>
      <h3 className="px-3 py-1.5 font-bold text-white text-[12px]" style={{ background: "#406B93" }}>{title}</h3>
      <div className="p-3">{children}</div>
    </section>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="block text-[11px] font-semibold text-slate-600 mb-0.5">{label}</span>
      {children}
    </label>
  );
}

function Counters({ items }: { items: Array<[string, number | string, string?]> }) {
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-1 px-3 py-2 rounded border mb-2" style={{ background: "#F7F4EC", borderColor: BORDER }}>
      {items.map(([label, value, color]) => (
        <span key={label} className="text-slate-600">{label}: <strong style={{ color }}>{value}</strong></span>
      ))}
    </div>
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
  const [testOnly, setTestOnly] = useState(false);
  const [fromNumber, setFromNumber] = useState("");
  const [toNumber, setToNumber] = useState("");
  const [pickDocuments, setPickDocuments] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [order, setOrder] = useState<Array<{ type: PostingKind; included: boolean }>>([
    { type: "purchase", included: true },
    { type: "purchase_return", included: true },
    { type: "sale", included: true },
    { type: "sales_return", included: true },
  ]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [active, setActive] = useState<{ runId: string; total: number } | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);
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
      if (data.testOnly) toast[data.completed ? "success" : "error"](`اختبار فقط: ${data.postedCount} سليم، ${data.failed.length} فيه خطأ`);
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
  const start = () => {
    if (!chosen.length) return;
    if (!testOnly && !window.confirm(`سيتم ترحيل ${chosen.length} مستند بالترتيب المعروض. متابعة؟`)) return;
    const runId = crypto.randomUUID();
    setResult(null);
    setPrintedPeriod(`من ${fromDate} إلى ${toDate}`);
    setActive({ runId, total: chosen.length });
    run.mutate({
      ...input, onError, runId, testOnly,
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
  const cell = "px-2 py-1 text-right";
  const done = (progress?.posted ?? 0) + (progress?.failed ?? 0);
  return (
    <div className="grid gap-3 items-start grid-cols-1 lg:grid-cols-2">
      <div className="min-w-0 space-y-3">
        <Panel title="اختيار المستندات">
          {isBranch && (
            <p className="mb-2 p-2 rounded" style={{ background: "#FEF2F2", border: "1px solid #FECACA", color: "#B91C1C" }}>
              هذا الجهاز سيرفر فرع: الترحيل يتم في المركز فقط.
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
            <Field label="من تاريخ"><input type="date" className={`${INPUT} w-full`} value={fromDate} onChange={(e) => { setFromDate(e.target.value); changed(); }} /></Field>
            <Field label="إلى تاريخ"><input type="date" className={`${INPUT} w-full`} value={toDate} onChange={(e) => { setToDate(e.target.value); changed(); }} /></Field>
            <Field label="من مستند رقم"><input className={`${INPUT} w-full`} value={fromNumber} placeholder="الكل" onChange={(e) => { setFromNumber(e.target.value); changed(); }} /></Field>
            <Field label="إلى مستند رقم"><input className={`${INPUT} w-full`} value={toNumber} placeholder="الكل" onChange={(e) => { setToNumber(e.target.value); changed(); }} /></Field>
            <div className="col-span-2">
              <span className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                {grouping === "by_entry" ? "أنواع المستندات" : `أنواع المستندات وترتيب ترحيلها ${grouping === "by_day" ? "داخل كل يوم" : "للفترة كلها"}`}
              </span>
              {order.map((o, i) => (
                <div key={o.type} className="flex items-center gap-2 px-2 py-0.5 border-b" style={{ borderColor: "#EEEAE1", opacity: o.included ? 1 : 0.5 }}>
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
            {sequence && <p className="col-span-2 px-2 py-1 rounded text-[11px] text-slate-700" style={{ background: "#F7F4EC" }}><strong>هيترحّل كده:</strong> {sequence}</p>}
            <Field label="عند حدوث خطأ">
              <select className={`${INPUT} w-full`} value={onError} onChange={(e) => setOnError(e.target.value as OnError)}>
                <option value="stop">توقف عند حدوث خطأ</option>
                <option value="continue">سجّل الخطأ وكمّل</option>
              </select>
            </Field>
            <div className="self-end space-y-1">
            <label className="flex items-center gap-2 font-semibold text-slate-600 cursor-pointer">
              <input type="checkbox" checked={testOnly} onChange={() => setTestOnly(!testOnly)} />
              اختبار البيانات فقط
            </label>
            <label className="flex items-center gap-2 font-semibold text-slate-600 cursor-pointer">
              <input type="checkbox" checked={pickDocuments} onChange={() => { setPickDocuments(!pickDocuments); setPicked(new Set()); }} />
              مستندات محددة
            </label>
            </div>
          </fieldset>
          {testOnly && (
            <p className="mt-2 text-[11px] text-slate-600">
              بيجرّب ترحيل كل مستند لوحده ويقولك الأخطاء، من غير ما يرحّل أو يغيّر حاجة. ما بيفحصش شرط «امنع ترحيل البيع قبل ترحيل مشترياته».
            </p>
          )}
          {onError === "continue" && !testOnly && (
            <p className="mt-2 text-[11px]" style={{ color: "#9A3412" }}>
              لو فاتورة مشتريات فشلت والترحيل كمّل، المبيعات اللي بعدها هتتحسب بمتوسط تكلفة من غيرها.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <button type="button" onClick={doPreview} disabled={previewing || busy}
              className="px-4 py-1.5 rounded font-semibold text-white disabled:opacity-50" style={{ background: "#406B93" }}>
              {previewing ? "جاري المعاينة..." : "معاينة"}
            </button>
            <button type="button" onClick={start} disabled={!chosen.length || busy || isBranch}
              className="px-4 py-1.5 rounded font-semibold text-white disabled:opacity-40" style={{ background: "#15803D" }}>
              {run.isPending ? "جاري التنفيذ..." : `${testOnly ? "بدء الاختبار" : "بدء الترحيل"}${preview ? ` (${chosen.length})` : ""}`}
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
                      <th className={cell}>التاريخ</th><th className={cell}>العميل / المورد</th><th className="px-2 py-1 text-left">الإجمالي</th>
                    </tr>
                  </thead>
                  <tbody>
                    {documents.slice(0, MAX_ROWS).map((d, i) => (
                      <tr key={keyOf(d)} className="border-b" style={{ borderColor: "#F0EDE8" }}>
                        {pickDocuments && <td className="text-center"><input type="checkbox" aria-label={`اختيار ${d.number}`} checked={picked.has(keyOf(d))} onChange={() => pick(keyOf(d))} /></td>}
                        <td className="text-center text-slate-400">{i + 1}</td>
                        <td className={`${cell} font-semibold`} style={{ color: KIND_COLORS[d.type] }}>{KIND_LABELS[d.type]}</td>
                        <td className={`${cell} font-mono`} dir="ltr">{d.number || d.id}</td>
                        <td className={`${cell} font-mono whitespace-nowrap`}>{d.day}</td>
                        <td className={cell}>{d.party}</td>
                        <td className="px-2 py-1 text-left font-mono">{money(d.total)}</td>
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
              <thead style={{ background: HEAD_BG }}><tr><th className={cell}>رقم المستند</th><th className={cell}>التاريخ</th><th className={cell}>السبب</th></tr></thead>
              <tbody>
                {preview.excluded.slice(0, MAX_ROWS).map((d) => (
                  <tr key={keyOf(d)} className="border-b" style={{ borderColor: "#F0EDE8" }}>
                    <td className={`${cell} font-mono`} dir="ltr">{d.number || d.id}</td>
                    <td className={`${cell} font-mono whitespace-nowrap`}>{d.day}</td>
                    <td className={cell}>{d.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        )}
      </div>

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
        {!active && !result && <p className="text-slate-500">اعمل معاينة، وبعدين اضغط «بدء الترحيل». حالة التنفيذ والأخطاء هتظهر هنا.</p>}
        {result && (
          <>
            <Counters items={[["الإجمالي", result.total], [result.testOnly ? "سليم" : "تم بنجاح", result.postedCount, "#15803D"], ["فشل", result.failed.length, "#B91C1C"], ["المتبقي", result.total - result.postedCount - result.failed.length], ["المدة", duration(result.durationMs)]]} />
            {result.testOnly && <p className="mb-2 font-semibold text-slate-700">ده اختبار فقط: مفيش أي مستند اترحّل.</p>}
            {result.stoppedByUser && <p className="mb-2 font-semibold" style={{ color: "#9A3412" }}>وقّفته بنفسك. المستندات اللي اترحّلت فضلت مرحّلة.</p>}
            {result.stoppedAt && <p className="mb-2 font-semibold" style={{ color: "#B91C1C" }}>{result.testOnly ? "الاختبار وقف عند أول خطأ. اختار «سجّل الخطأ وكمّل» عشان تشوف كل الأخطاء مرة واحدة." : "الترحيل وقف عند أول خطأ. صلّح السبب، واعمل معاينة، ورحّل الباقي."}</p>}
            <div className="overflow-x-auto">
              <table className="w-full text-[11px]">
                <thead style={{ background: HEAD_BG }}>
                  <tr><th className={cell}>نوع المستند</th><th className={cell}>رقم المستند</th><th className={cell}>التاريخ</th><th className={cell}>النتيجة</th><th className={cell}>سبب الخطأ</th></tr>
                </thead>
                <tbody>
                  {[...result.failed, ...result.posted].slice(0, MAX_ROWS).map((d) => {
                    const error = "error" in d ? String(d.error) : null;
                    return (
                      <tr key={keyOf(d)} className="border-b align-top" style={{ borderColor: "#F0EDE8", background: error ? "#FEF2F2" : undefined }}>
                        <td className={`${cell} font-semibold`} style={{ color: KIND_COLORS[d.type] }}>{KIND_LABELS[d.type]}</td>
                        <td className={`${cell} font-mono`} dir="ltr">{d.number || d.id}</td>
                        <td className={`${cell} font-mono whitespace-nowrap`}>{d.day}</td>
                        <td className={`${cell} font-semibold whitespace-nowrap`} style={{ color: error ? "#B91C1C" : "#15803D" }}>{error ? "✗ خطأ" : result.testOnly ? "✓ سليم" : "✓ اترحّل"}</td>
                        <td className={`${cell} whitespace-pre-line`}>{error}</td>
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
