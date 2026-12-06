import { useState } from "react";
import { trpc } from "@/shared/lib/trpc";
import { toast } from "sonner";

/**
 * Posting center: posts every unposted document of a period, in an order the
 * user controls (server: routers/dailyPosting.ts).
 *   by day  — day by day; inside each day, the types in the chosen order.
 *   by type — the whole period one type at a time, in the chosen order.
 * It stops at the first document that cannot be posted.
 */

type DocType = "purchase" | "purchase_return" | "sale" | "sales_return";
type Grouping = "by_day" | "by_type";

const TYPE_LABELS: Record<DocType, string> = {
  purchase: "فواتير المشتريات",
  purchase_return: "مردودات المشتريات",
  sale: "فواتير المبيعات",
  sales_return: "مردودات المبيعات",
};

const TYPE_COLORS: Record<DocType, string> = {
  purchase: "#1D4ED8",
  purchase_return: "#7C3AED",
  sale: "#15803D",
  sales_return: "#C2410C",
};

type PeriodDocument = { type: DocType; table: "purchase" | "sale"; id: number; number: string; day: string };
type RunResult = {
  completed: boolean;
  posted: PeriodDocument[];
  postedCount: number;
  remaining: number;
  stoppedAt: (PeriodDocument & { error: string }) | null;
};

const today = () => new Date().toISOString().slice(0, 10);
const monthStart = () => today().slice(0, 8) + "01";

export default function PostingCenterPage() {
  const utils = trpc.useUtils();
  const { data: warehouses = [] } = trpc.warehouses.list.useQuery();
  const { data: sync } = trpc.sync.status.useQuery();
  const isBranch = sync?.node.role === "branch";

  const [fromDate, setFromDate] = useState(monthStart());
  const [toDate, setToDate] = useState(today());
  const [warehouseId, setWarehouseId] = useState<number | "">("");
  const [grouping, setGrouping] = useState<Grouping>("by_day");
  const [order, setOrder] = useState<Array<{ type: DocType; included: boolean }>>([
    { type: "purchase", included: true },
    { type: "purchase_return", included: true },
    { type: "sale", included: true },
    { type: "sales_return", included: true },
  ]);
  const [preview, setPreview] = useState<PeriodDocument[] | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [result, setResult] = useState<RunResult | null>(null);

  const typeOrder = order.filter((o) => o.included).map((o) => o.type);
  const input = {
    fromDate,
    toDate,
    grouping,
    typeOrder,
    ...(warehouseId === "" ? {} : { warehouseId: Number(warehouseId) }),
  };

  const run = trpc.dailyPosting.run.useMutation({
    onSuccess: (data) => {
      setResult(data as RunResult);
      setPreview(null);
      if (data.completed) toast.success(`تم ترحيل ${data.postedCount} مستند`);
      else toast.error(`توقف الترحيل بعد ${data.postedCount} مستند`);
    },
    onError: (e) => toast.error(e.message),
  });

  const move = (index: number, delta: number) => {
    const next = [...order];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    setOrder(next);
    setPreview(null);
  };

  const toggle = (index: number) => {
    setOrder(order.map((o, i) => (i === index ? { ...o, included: !o.included } : o)));
    setPreview(null);
  };

  const doPreview = async () => {
    if (!typeOrder.length) return toast.error("اختر نوع مستند واحد على الأقل");
    if (fromDate > toDate) return toast.error("تاريخ البداية بعد تاريخ النهاية");
    setPreviewing(true);
    setResult(null);
    try {
      const data = await utils.dailyPosting.preview.fetch(input);
      setPreview(data.documents as PeriodDocument[]);
    } catch (e: any) {
      toast.error(e?.message ?? String(e));
    } finally {
      setPreviewing(false);
    }
  };

  const doRun = () => {
    if (!preview?.length) return;
    if (!window.confirm(`سيتم ترحيل ${preview.length} مستند بالترتيب المعروض. متابعة؟`)) return;
    run.mutate(input);
  };

  const postedKeys = new Set((result?.posted ?? []).map((d) => `${d.table}:${d.id}`));
  const stoppedKey = result?.stoppedAt ? `${result.stoppedAt.table}:${result.stoppedAt.id}` : null;

  return (
    <div className="p-4" style={{ fontFamily: "'Cairo', Tahoma, Arial, sans-serif", fontSize: 12, direction: "rtl", maxWidth: 980 }}>
      <div className="mb-3">
        <h2 className="text-[15px] font-bold text-slate-800">مركز الترحيل</h2>
        <p className="text-[11px] text-slate-400 mt-0.5">
          ترحيل كل المستندات المحفوظة غير المرحّلة في فترة، بالترتيب اللي تحدده. متوسط التكلفة يتحسب وقت الترحيل، فالترتيب بيأثر على تكلفة المبيعات.
        </p>
      </div>

      {isBranch && (
        <div className="mb-3 p-3 rounded text-[11px]" style={{ background: "#FEF2F2", border: "1px solid #FECACA", color: "#B91C1C" }}>
          هذا الجهاز سيرفر فرع: الترحيل يتم في المركز فقط. تقدر تعاين، لكن الترحيل هيترفض.
        </div>
      )}

      <div className="grid gap-3" style={{ gridTemplateColumns: "1fr 1fr" }}>
        {/* Period and scope */}
        <div className="border rounded p-3" style={{ borderColor: "#DDD8CE", background: "#fff" }}>
          <div className="text-[11px] font-bold text-slate-600 mb-2">الفترة والفرع</div>
          <div className="flex items-center gap-2 mb-2">
            <label className="w-14 text-slate-500">من</label>
            <input type="date" className="classic-input" value={fromDate} onChange={(e) => { setFromDate(e.target.value); setPreview(null); }} />
            <label className="w-8 text-slate-500 text-center">إلى</label>
            <input type="date" className="classic-input" value={toDate} onChange={(e) => { setToDate(e.target.value); setPreview(null); }} />
          </div>
          <div className="flex items-center gap-2 mb-3">
            <label className="w-14 text-slate-500">المخزن</label>
            <select className="classic-input flex-1" value={warehouseId} onChange={(e) => { setWarehouseId(e.target.value === "" ? "" : Number(e.target.value)); setPreview(null); }}>
              <option value="">كل المخازن</option>
              {(warehouses as any[]).map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
          </div>
          <div className="text-[11px] font-bold text-slate-600 mb-1">طريقة الترحيل</div>
          <label className="flex items-start gap-2 mb-1 cursor-pointer">
            <input type="radio" checked={grouping === "by_day"} onChange={() => { setGrouping("by_day"); setPreview(null); }} className="mt-1" />
            <span>
              <strong>حسب اليوم</strong>
              <span className="block text-[10px] text-slate-400">يوم ورا يوم، وجوه كل يوم الأنواع بالترتيب المحدد. البيع ياخد متوسط مشتريات يومه.</span>
            </span>
          </label>
          <label className="flex items-start gap-2 cursor-pointer">
            <input type="radio" checked={grouping === "by_type"} onChange={() => { setGrouping("by_type"); setPreview(null); }} className="mt-1" />
            <span>
              <strong>حسب النوع</strong>
              <span className="block text-[10px] text-slate-400">كل نوع للفترة كلها، بالترتيب المحدد (مثلًا مشتريات الشهر كلها ثم مبيعاته). البيع ياخد متوسط مشتريات الفترة.</span>
            </span>
          </label>
        </div>

        {/* Type order */}
        <div className="border rounded p-3" style={{ borderColor: "#DDD8CE", background: "#fff" }}>
          <div className="text-[11px] font-bold text-slate-600 mb-2">
            ترتيب أنواع المستندات {grouping === "by_day" ? "(جوه كل يوم)" : "(للفترة كلها)"}
          </div>
          {order.map((o, i) => (
            <div key={o.type} className="flex items-center gap-2 mb-1 px-2 py-1 rounded"
              style={{ background: o.included ? "#F8FAFC" : "#F5F5F4", border: "1px solid #E7E5E4", opacity: o.included ? 1 : 0.55 }}>
              <span className="w-5 text-center font-bold text-slate-400">{o.included ? typeOrder.indexOf(o.type) + 1 : "–"}</span>
              <input type="checkbox" checked={o.included} onChange={() => toggle(i)} />
              <span className="flex-1 font-semibold" style={{ color: TYPE_COLORS[o.type] }}>{TYPE_LABELS[o.type]}</span>
              <button type="button" className="px-1.5 rounded border text-slate-600 disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)} title="لأعلى">▲</button>
              <button type="button" className="px-1.5 rounded border text-slate-600 disabled:opacity-30" disabled={i === order.length - 1} onClick={() => move(i, 1)} title="لأسفل">▼</button>
            </div>
          ))}
          <p className="text-[10px] text-slate-400 mt-1">الأنواع غير المعلَّمة لا تُرحَّل. جوه النوع الواحد: بالتاريخ ثم بترتيب الحفظ.</p>
        </div>
      </div>

      <div className="flex items-center gap-2 my-3">
        <button type="button" onClick={doPreview} disabled={previewing}
          className="px-4 py-1.5 rounded font-semibold text-white disabled:opacity-50" style={{ background: "#406B93" }}>
          {previewing ? "جاري المعاينة..." : "معاينة"}
        </button>
        <button type="button" onClick={doRun} disabled={!preview?.length || run.isPending || isBranch}
          className="px-4 py-1.5 rounded font-semibold text-white disabled:opacity-40" style={{ background: "#15803D" }}>
          {run.isPending ? "جاري الترحيل..." : `ترحيل${preview ? ` (${preview.length})` : ""}`}
        </button>
        {preview && <span className="text-[11px] text-slate-500">{preview.length ? `${preview.length} مستند بانتظار الترحيل` : "لا توجد مستندات غير مرحّلة في هذه الفترة"}</span>}
      </div>

      {result && (
        <div className="mb-3 p-3 rounded text-[11px]"
          style={result.completed
            ? { background: "#F0FDF4", border: "1px solid #BBF7D0", color: "#166534" }
            : { background: "#FEF2F2", border: "1px solid #FECACA", color: "#B91C1C" }}>
          {result.completed
            ? <>تم ترحيل <strong>{result.postedCount}</strong> مستند بنجاح.</>
            : <>
                توقف الترحيل بعد <strong>{result.postedCount}</strong> مستند. المتبقي: <strong>{result.remaining}</strong>.
                <div className="mt-1">
                  المستند: <strong>{TYPE_LABELS[result.stoppedAt!.type]} {result.stoppedAt!.number}</strong> بتاريخ {result.stoppedAt!.day}
                </div>
                <div className="mt-0.5 whitespace-pre-line">السبب: {result.stoppedAt!.error}</div>
              </>}
        </div>
      )}

      {(preview?.length || result) ? (
        <div className="border rounded overflow-hidden" style={{ borderColor: "#DDD8CE" }}>
          <table className="w-full text-[11px]">
            <thead>
              <tr style={{ background: "#F2F0EC", borderBottom: "1px solid #DDD8CE" }}>
                <th className="px-3 py-1.5 w-10 text-center">#</th>
                <th className="px-3 py-1.5 text-right">النوع</th>
                <th className="px-3 py-1.5 text-right">رقم المستند</th>
                <th className="px-3 py-1.5 text-right w-28">التاريخ</th>
                <th className="px-3 py-1.5 text-center w-28">الحالة</th>
              </tr>
            </thead>
            <tbody>
              {(preview ?? [...(result?.posted ?? []), ...(result?.stoppedAt ? [result.stoppedAt] : [])]).map((d, i) => {
                const key = `${d.table}:${d.id}`;
                const status = postedKeys.has(key) ? "posted" : key === stoppedKey ? "stopped" : "waiting";
                return (
                  <tr key={key} style={{ background: status === "stopped" ? "#FEF2F2" : i % 2 === 0 ? "#fff" : "#FAFAF9", borderBottom: "1px solid #F0EDE8" }}>
                    <td className="px-3 py-1 text-center text-slate-400">{i + 1}</td>
                    <td className="px-3 py-1 font-semibold" style={{ color: TYPE_COLORS[d.type] }}>{TYPE_LABELS[d.type]}</td>
                    <td className="px-3 py-1 font-mono">{d.number || `#${d.id}`}</td>
                    <td className="px-3 py-1 font-mono">{d.day}</td>
                    <td className="px-3 py-1 text-center">
                      {status === "posted" && <span style={{ color: "#15803D" }}>✓ اترحّل</span>}
                      {status === "stopped" && <span style={{ color: "#B91C1C" }}>✗ وقف هنا</span>}
                      {status === "waiting" && <span className="text-slate-400">في الانتظار</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
