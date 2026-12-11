import { useEffect, useState } from "react";
import { trpc } from "@/shared/lib/trpc";
import { toast } from "sonner";

/**
 * Sync and branches (server: routers/sync.ts, migrations 0100 and 0101).
 * This device's role, which device owns each warehouse (and its books), and
 * the change queue. Sending the queue to the center comes with the sync service.
 */

type Role = "standalone" | "center" | "branch";

const ROLES: Array<{ id: Role; label: string; hint: string }> = [
  { id: "standalone", label: "مستقل", hint: "قاعدة واحدة من غير فروع. لا يتم تسجيل تغييرات للمزامنة." },
  { id: "center", label: "مركز", hint: "يستقبل بيانات الفروع ويرحّلها. لا يحفظ ولا يعدّل في دفاتر مخازن مملوكة لفرع." },
  { id: "branch", label: "سيرفر فرع", hint: "يحفظ مستندات مخازنه بس، والترحيل يتم في المركز. شغال حتى لو النت فاصل." },
];

const TABLE_LABELS: Record<string, string> = {
  sales_invoices: "فواتير المبيعات",
  sales_invoice_items: "سطور المبيعات",
  sales_invoice_payments: "مدفوعات المبيعات",
  purchase_invoices: "فواتير المشتريات",
  purchase_invoice_items: "سطور المشتريات",
  document_relations: "روابط المستندات",
  stock_vouchers: "سندات المخزون",
  stock_voucher_items: "سطور سندات المخزون",
  journal_entries: "القيود",
  journal_entry_lines: "سطور القيود",
  pending_account_movements: "حركات حسابات آنية",
  pending_stock_movements: "حركات مخزون آنية",
  unpost_audit: "سجل إلغاء الترحيل",
  receipt_vouchers: "سندات القبض",
  payment_vouchers: "سندات الصرف",
  vouchers: "السندات",
};

const fmt = (value: string | null) => (value ? new Date(value).toLocaleString("ar-EG") : "—");

export default function SyncBranchesPage() {
  const { data, isLoading, refetch, isFetching } = trpc.sync.status.useQuery();
  const [role, setRole] = useState<Role>("standalone");
  const [centerUrl, setCenterUrl] = useState("");
  const [otherFor, setOtherFor] = useState<number | null>(null);
  const [otherNodeId, setOtherNodeId] = useState("");
  const [otherName, setOtherName] = useState("");

  useEffect(() => {
    if (!data) return;
    setRole(data.node.role);
    setCenterUrl(data.node.centerUrl ?? "");
  }, [data]);

  const setRoleMutation = trpc.sync.setRole.useMutation({
    onSuccess: () => { toast.success("تم حفظ دور الجهاز"); refetch(); },
    onError: (e) => toast.error(e.message),
  });
  const setOwner = trpc.sync.setWarehouseOwner.useMutation({
    onSuccess: () => { toast.success("تم تحديث مالك المخزن"); setOtherFor(null); refetch(); },
    onError: (e) => toast.error(e.message),
  });

  if (isLoading || !data) {
    return <div className="p-6 text-center text-slate-400" style={{ fontFamily: "'Cairo', Tahoma, sans-serif" }}>جاري التحميل...</div>;
  }

  const selfId = data.node.nodeId;
  const roleChanged = role !== data.node.role || (role === "branch" && centerUrl !== (data.node.centerUrl ?? ""));

  const saveRole = () => {
    if (role === "branch" && !centerUrl.trim()) return toast.error("اكتب عنوان المركز");
    const warning = role === "branch"
      ? "سيرفر الفرع لا يرحّل، ولا يحفظ إلا في دفاتر مخازنه. متابعة؟"
      : role === "center"
        ? "المركز لن يحفظ أو يعدّل في دفاتر المخازن المملوكة لفروع. متابعة؟"
        : "الجهاز المستقل لا يسجّل تغييرات للمزامنة. متابعة؟";
    if (!window.confirm(warning)) return;
    setRoleMutation.mutate({ role, centerUrl: role === "branch" ? centerUrl.trim() : null });
  };

  const card = { borderColor: "var(--tone-DDD8CE)", background: "#fff" };

  return (
    <div className="p-4" style={{ fontFamily: "'Cairo', Tahoma, Arial, sans-serif", fontSize: 12, direction: "rtl", maxWidth: 980 }}>
      <div className="mb-3 flex items-center">
        <div className="flex-1">
          <h2 className="text-[15px] font-bold text-slate-800">المزامنة والفروع</h2>
          <p className="text-[11px] text-slate-400 mt-0.5">دور الجهاز، وملكية المخازن ودفاترها، وحالة المزامنة مع المركز.</p>
        </div>
        <button type="button" onClick={() => refetch()} disabled={isFetching}
          className="px-3 py-1 rounded border text-slate-600 text-[11px] disabled:opacity-50">
          {isFetching ? "جاري التحديث..." : "تحديث"}
        </button>
      </div>

      <div className="grid gap-3" style={{ gridTemplateColumns: "1fr 1fr" }}>
        {/* Role */}
        <div className="border rounded p-3" style={card}>
          <div className="text-[11px] font-bold text-slate-600 mb-2">دور هذا الجهاز</div>
          {ROLES.map((r) => (
            <label key={r.id} className="flex items-start gap-2 mb-1.5 cursor-pointer">
              <input type="radio" className="mt-1" checked={role === r.id} onChange={() => setRole(r.id)} />
              <span>
                <strong>{r.label}</strong>{data.node.role === r.id && <span className="text-[10px] text-green-700 mr-1">(الحالي)</span>}
                <span className="block text-[10px] text-slate-400">{r.hint}</span>
              </span>
            </label>
          ))}
          {role === "branch" && (
            <div className="flex items-center gap-2 mt-2">
              <label className="text-slate-500 w-24">عنوان المركز</label>
              <input className="classic-input flex-1 font-mono" dir="ltr" placeholder="https://center.example.com"
                value={centerUrl} onChange={(e) => setCenterUrl(e.target.value)} />
            </div>
          )}
          <div className="flex items-center gap-2 mt-3">
            <button type="button" onClick={saveRole} disabled={!roleChanged || setRoleMutation.isPending}
              className="px-4 py-1 rounded font-semibold text-white disabled:opacity-40" style={{ background: "#406B93" }}>
              حفظ الدور
            </button>
            <span className="text-[10px] text-slate-400">{roleChanged ? "الحفظ يحتاج صلاحية مدير" : "اختَر دورًا مختلفًا لتفعيل الحفظ"}</span>
          </div>
          <div className="mt-3 text-[10px] text-slate-500">
            معرّف الجهاز:
            <span className="font-mono mr-1 select-all" dir="ltr">{selfId}</span>
            <button type="button" className="mr-2 underline" onClick={() => { navigator.clipboard?.writeText(selfId); toast.success("تم النسخ"); }}>نسخ</button>
          </div>
        </div>

        {/* Status */}
        <div className="border rounded p-3" style={card}>
          <div className="text-[11px] font-bold text-slate-600 mb-2">حالة المزامنة</div>
          {data.node.role === "standalone" ? (
            <p className="text-[11px] text-slate-500">الجهاز مستقل: لا توجد مزامنة.</p>
          ) : (
            <>
              <div className="grid gap-1.5" style={{ gridTemplateColumns: "auto 1fr" }}>
                <span className="text-slate-500">تغييرات لسه ما اتبعتتش</span>
                <strong style={{ color: data.outbox.pending ? "#C2410C" : "#15803D" }}>{data.outbox.pending.toLocaleString("ar-EG")}</strong>
                <span className="text-slate-500">أقدم تغيير منتظر</span><span>{fmt(data.outbox.oldestPendingAt)}</span>
                <span className="text-slate-500">اتبعت</span><span>{data.outbox.sent.toLocaleString("ar-EG")}</span>
                <span className="text-slate-500">آخر إرسال</span><span>{fmt(data.outbox.lastSentAt)}</span>
                <span className="text-slate-500">فيها خطأ</span>
                <span style={{ color: data.outbox.failing ? "#B91C1C" : undefined }}>{data.outbox.failing.toLocaleString("ar-EG")}</span>
                <span className="text-slate-500">تغييرات مستلمة</span><span>{data.inbox.applied.toLocaleString("ar-EG")}</span>
                <span className="text-slate-500">آخر استلام</span><span>{fmt(data.inbox.lastAppliedAt)}</span>
              </div>
              {!data.serviceAvailable && (
                <div className="mt-2 p-2 rounded text-[10px]" style={{ background: "#FFFBEB", border: "1px solid #FDE68A", color: "#92400E" }}>
                  خدمة الإرسال والاستلام لسه ما اتبنتش: التغييرات بتتسجّل هنا وهتتبعت أول ما الخدمة تشتغل.
                </div>
              )}
              {data.pendingByTable.length > 0 && (
                <div className="mt-2">
                  <div className="text-[10px] font-bold text-slate-500 mb-1">المنتظر حسب الجدول</div>
                  {data.pendingByTable.map((t) => (
                    <div key={t.table} className="flex text-[10px] border-b py-0.5" style={{ borderColor: "var(--tone-F0EDE8)" }}>
                      <span className="flex-1">{TABLE_LABELS[t.table] ?? t.table}</span>
                      <span className="font-mono">{t.pending.toLocaleString("ar-EG")}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Warehouse owners */}
      <div className="border rounded mt-3 overflow-hidden" style={{ borderColor: "var(--tone-DDD8CE)" }}>
        <div className="px-3 py-2 text-[11px] font-bold text-slate-600" style={{ background: "var(--tone-F2F0EC)", borderBottom: "1px solid var(--tone-DDD8CE)" }}>
          ملكية المخازن ودفاترها
          <span className="block font-normal text-[10px] text-slate-400">
            المالك بس هو اللي يحفظ ويعدّل في دفاتر المخزن. على المركز: المخزن اللي من غير مالك تبع المركز. على الفرع: علّم مخازن الفرع «لهذا الجهاز».
          </span>
        </div>
        <table className="w-full text-[11px]">
          <thead>
            <tr style={{ background: "#FAFAF9", borderBottom: "1px solid var(--tone-DDD8CE)" }}>
              <th className="px-3 py-1.5 text-right w-20">الكود</th>
              <th className="px-3 py-1.5 text-right">المخزن</th>
              <th className="px-3 py-1.5 text-right">المالك</th>
              <th className="px-3 py-1.5 text-center w-72"></th>
            </tr>
          </thead>
          <tbody>
            {data.warehouses.map((w, i) => {
              const isSelf = w.ownerNodeId === selfId;
              return (
                <tr key={w.id} style={{ background: i % 2 === 0 ? "#fff" : "#FAFAF9", borderBottom: "1px solid var(--tone-F0EDE8)" }}>
                  <td className="px-3 py-1.5 font-mono">{w.code}</td>
                  <td className="px-3 py-1.5 font-semibold">{w.name}</td>
                  <td className="px-3 py-1.5">
                    {!w.ownerNodeId && <span className="text-slate-400">بدون مالك{data.node.role === "center" ? " (المركز)" : ""}</span>}
                    {isSelf && <span style={{ color: "#15803D" }}>هذا الجهاز</span>}
                    {w.ownerNodeId && !isSelf && (
                      <span>{w.ownerName} <span className="font-mono text-[10px] text-slate-400" dir="ltr">{w.ownerNodeId.slice(0, 8)}…</span></span>
                    )}
                    {otherFor === w.id && (
                      <div className="flex items-center gap-1 mt-1">
                        <input className="classic-input font-mono" dir="ltr" style={{ width: 200 }} placeholder="معرّف جهاز الفرع"
                          value={otherNodeId} onChange={(e) => setOtherNodeId(e.target.value)} />
                        <input className="classic-input" style={{ width: 110 }} placeholder="اسم الفرع"
                          value={otherName} onChange={(e) => setOtherName(e.target.value)} />
                        <button type="button" className="px-2 rounded text-white" style={{ background: "#406B93" }}
                          onClick={() => setOwner.mutate({ warehouseId: w.id, owner: { nodeId: otherNodeId.trim(), name: otherName.trim() } })}>
                          حفظ
                        </button>
                        <button type="button" className="px-2 rounded border" onClick={() => setOtherFor(null)}>إلغاء</button>
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-1.5 text-center whitespace-nowrap">
                    <button type="button" disabled={isSelf || setOwner.isPending} className="px-2 py-0.5 rounded border ml-1 disabled:opacity-30"
                      onClick={() => setOwner.mutate({ warehouseId: w.id, owner: "self" })}>لهذا الجهاز</button>
                    <button type="button" disabled={setOwner.isPending} className="px-2 py-0.5 rounded border ml-1"
                      onClick={() => { setOtherFor(w.id); setOtherNodeId(""); setOtherName(""); }}>جهاز فرع آخر</button>
                    <button type="button" disabled={!w.ownerNodeId || setOwner.isPending} className="px-2 py-0.5 rounded border disabled:opacity-30"
                      onClick={() => setOwner.mutate({ warehouseId: w.id, owner: "none" })}>بدون مالك</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
