import { useEffect, useState } from "react";
import { Network } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/core/ui/input";
import { FormSection, FormWindow } from "@/shared/components/FormWindow";
import { Field } from "@/modules/assets/pages/parts";
import { trpc } from "@/shared/lib/trpc";
import HandoverWindow from "./HandoverWindow";
import { ActivateBranchWindow, BranchKeyWindow } from "./SyncKeyWindows";

/**
 * Sync and branches (server: routers/sync.ts, migrations 0100, 0101 and 0163).
 * The sites (the head office and the branches), the site of each warehouse (and
 * so of its books: only the site's database adds in them), this database's role,
 * and the change queue. Design: docs/BRANCH_SITES_AND_OWNERSHIP_DESIGN.md.
 */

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

const fmt = (value: string | null) => (value ? new Date(value).toLocaleString("en-US") : "—");
const count = (n: number, one: string, many: string) => (n === 1 ? `${one} واحد` : `${n.toLocaleString("en-US")} ${many}`);

type SiteDraft = { id?: number; code: string; name: string };

const badge = (tone: "hq" | "ok" | "off" | "stop") => ({
  hq: { background: "#E4ECF6", color: "#2F5B8A" },
  ok: { background: "#E0F3E7", color: "#1A7A4A" },
  off: { background: "#F1EEF3", color: "#777" },
  stop: { background: "#FDE4E1", color: "#B23A2E" },
}[tone]);

/** A section the «المزامنة» menu opens the page at. */
export type SyncFocus = "sites" | "role" | "status" | "handover";

export default function SyncBranchesPage({ focus }: { focus?: SyncFocus } = {}) {
  const utils = trpc.useUtils();
  const { data, isLoading, refetch, isFetching } = trpc.sync.status.useQuery();
  const [draft, setDraft] = useState<SiteDraft | null>(null);
  const [handover, setHandover] = useState(false);
  const [keyFor, setKeyFor] = useState<{ id: number; code: string; name: string; hasKey: boolean } | null>(null);
  const [activating, setActivating] = useState(false);
  const loaded = !!data;
  useEffect(() => {
    if (!focus || !loaded) return;
    const el = document.getElementById(`sync-${focus}`);
    if (!el) return;
    el.scrollIntoView({ block: "start", behavior: "smooth" });
    el.style.boxShadow = "0 0 0 2px #406B93";
    const t = window.setTimeout(() => { el.style.boxShadow = ""; }, 2000);
    return () => window.clearTimeout(t);
  }, [focus, loaded]);
  const syncNow = trpc.sync.syncNow.useMutation({
    onSuccess: async (r) => {
      if (r.error) toast.error(r.error); else toast.success(`أُرسِل ${r.sent} واستُلم ${r.received}`);
      await utils.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  const done = (message: string) => async () => { toast.success(message); await utils.sync.status.invalidate(); };
  const failed = (e: { message: string }) => toast.error(e.message);
  const saveSite = trpc.sync.saveSite.useMutation({ onSuccess: async () => { setDraft(null); await done("تم حفظ الموقع")(); }, onError: failed });
  const removeSite = trpc.sync.removeSite.useMutation({ onSuccess: done("تم حذف الموقع"), onError: failed });
  const setStatus = trpc.sync.setSiteStatus.useMutation({ onSuccess: done("تم تحديث حالة الموقع"), onError: failed });
  const setStoreSite = trpc.sync.setWarehouseSite.useMutation({ onSuccess: done("تم تحديث موقع المخزن"), onError: failed });
  const transferDue = trpc.sync.transferDue.useMutation({
    onSuccess: async (r) => { toast.success(r.transferred ? `سُلِّم ${r.transferred} مستند حان موعده` : "لا مستندات حان موعدها"); await utils.sync.invalidate(); },
    onError: failed,
  });

  if (isLoading || !data) {
    return <div className="p-6 text-center text-slate-400" style={{ fontFamily: "'Cairo', Tahoma, sans-serif" }}>جاري التحميل...</div>;
  }

  const branch = data.node.role === "branch";
  const registeredBranches = data.sites.filter((s) => s.id !== 0 && s.registered).length;
  const syncing = data.node.role !== "standalone";
  const card = { borderColor: "var(--tone-DDD8CE)", background: "#fff" };
  const head = { background: "var(--tone-F2F0EC)", borderBottom: "1px solid var(--tone-DDD8CE)" };
  const siteName = (id: number) => data.sites.find((s) => s.id === id)?.name ?? "—";

  const moveStore = (warehouseId: number, name: string, siteId: number) => {
    const target = data.sites.find((s) => s.id === siteId);
    if (target?.registered && target.id !== 0
      && !window.confirm(`«${target.name}» مسجَّل عليه سيرفر فرع: بعد النقل لن يُضاف في دفاتر «${name}» إلا من سيرفر الفرع. متابعة؟`)) return;
    setStoreSite.mutate({ warehouseId, siteId });
  };

  return (
    <div className="p-4" style={{ fontFamily: "'Cairo', Tahoma, Arial, sans-serif", fontSize: 12, direction: "rtl", maxWidth: 1040 }}>
      {draft && (
        <FormWindow icon={Network} title={draft.id != null ? `الموقع ${draft.code}` : "موقع جديد"}
          hint="الموقع هو المركز الرئيسي أو فرع. المخازن والدفاتر تتبع موقعًا، ولا يُضاف في دفاتر الموقع إلا من قاعدة بياناته."
          saving={saveSite.isPending} onClose={() => setDraft(null)}
          onSubmit={() => saveSite.mutate({ id: draft.id, code: draft.code, name: draft.name })}>
          <FormSection title="الموقع">
            <Field label="الكود" hint={draft.id === 0 ? "كود المركز الرئيسي ثابت" : "حروف إنجليزية وأرقام، مثل B01"}>
              <Input required maxLength={10} dir="ltr" disabled={draft.id === 0} value={draft.code}
                onChange={(e) => setDraft({ ...draft, code: e.target.value.toUpperCase() })} />
            </Field>
            <Field label="الاسم">
              <Input required maxLength={150} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </Field>
          </FormSection>
        </FormWindow>
      )}

      <div className="mb-3 flex items-center">
        <div className="flex-1">
          <h2 className="text-[15px] font-bold text-slate-800">المزامنة والفروع</h2>
          <p className="text-[11px] text-slate-400 mt-0.5">المواقع، ومواقع المخازن ودفاترها، وحالة المزامنة مع المركز الرئيسي.</p>
        </div>
        <button type="button" onClick={() => refetch()} disabled={isFetching}
          className="px-3 py-1 rounded border text-slate-600 text-[11px] disabled:opacity-50">
          {isFetching ? "جاري التحديث..." : "تحديث"}
        </button>
      </div>

      <div className="grid gap-3" style={{ gridTemplateColumns: "1fr 1fr" }}>
        {/* Role: shown, never chosen here */}
        <div id="sync-role" className="border rounded p-3" style={card}>
          <div className="text-[11px] font-bold text-slate-600 mb-2">دور هذا الجهاز</div>
          <div className="flex items-center gap-2">
            <span className="rounded-full px-3 py-0.5 text-[12px] font-bold" style={badge(branch ? "ok" : "hq")}>
              {branch ? "سيرفر فرع" : "المركز الرئيسي"}
            </span>
            <span className="text-[12px]">
              {branch
                ? <>مسجّل على موقع: <strong>{data.node.siteCode} — {data.node.siteName}</strong></>
                : registeredBranches
                  ? `${count(registeredBranches, "فرع مسجّل", "فروع مسجّلة")} — المزامنة مفعّلة`
                  : "لا فروع مسجّلة — يعمل كقاعدة واحدة"}
            </span>
          </div>
          <p className="mt-2 text-[10px] text-slate-400">
            الدور يتحدد تلقائيًا: أي تثبيت هو المركز الرئيسي، وسيرفر الفرع يُنشأ من المركز الرئيسي فقط.
            {branch ? " المواقع ومواقع المخازن تُعرض هنا ولا تُعدَّل إلا في المركز الرئيسي." : ""}
          </p>
          <div className="mt-2 text-[10px] text-slate-500">
            معرّف الجهاز:
            <span className="font-mono mr-1 select-all" dir="ltr">{data.node.nodeId}</span>
            <button type="button" className="mr-2 underline" onClick={() => { navigator.clipboard?.writeText(data.node.nodeId); toast.success("تم النسخ"); }}>نسخ</button>
          </div>
          {data.node.role === "standalone" && (
            <button type="button" className="mt-2 px-3 py-1 rounded border text-[11px]" onClick={() => setActivating(true)}>تفعيل هذا الجهاز كسيرفر فرع…</button>
          )}
        </div>

        {/* Status */}
        <div id="sync-status" className="border rounded p-3" style={card}>
          <div className="text-[11px] font-bold text-slate-600 mb-2">حالة المزامنة</div>
          {branch && (
            <div className="mb-2 rounded p-2 text-[11px]" style={{ background: "#F4F7FB", border: "1px solid #D5E2F0" }}>
              {data.node.stopped && <div className="mb-1 font-bold" style={{ color: "#B23A2E" }}>أوقف المركز الرئيسي هذا الفرع: لا يُحفظ فيه شيء حتى يعيد تشغيله.</div>}
              <div className="grid gap-1" style={{ gridTemplateColumns: "auto 1fr" }}>
                <span className="text-slate-500">المركز الرئيسي</span><span className="font-mono" dir="ltr">{data.node.centerUrl ?? "—"}</span>
                <span className="text-slate-500">آخر إرسال</span><span>{fmt(data.node.lastPushAt)}</span>
                <span className="text-slate-500">آخر استلام</span><span>{fmt(data.node.lastPullAt)}</span>
              </div>
              {data.node.lastError && <div className="mt-1" style={{ color: "#B91C1C" }}>آخر خطأ: {data.node.lastError}</div>}
              {data.node.clockSkew != null && Math.abs(data.node.clockSkew) > data.clockWarningSeconds && (
                <div className="mt-1 font-semibold" style={{ color: "#B45309" }}>ساعة هذا الجهاز تختلف عن المركز الرئيسي بـ {Math.round(Math.abs(data.node.clockSkew) / 60)} دقيقة: صحّحها، فمواعيد التسليم تُحسب بها.</div>
              )}
              <button type="button" className="mt-2 px-3 py-1 rounded font-semibold text-white text-[11px] disabled:opacity-50" style={{ background: "#406B93" }}
                disabled={syncNow.isPending} onClick={() => syncNow.mutate()}>{syncNow.isPending ? "جاري المزامنة..." : "زامن الآن"}</button>
              <span className="mr-2 text-[10px] text-slate-400">ويزامن تلقائيًا كل 30 ثانية.</span>
            </div>
          )}
          {!syncing ? (
            <p className="text-[11px] text-slate-500">لا فروع مسجّلة: لا توجد مزامنة. تبدأ عند تسجيل أول سيرفر فرع.</p>
          ) : (
            <>
              <div className="grid gap-1.5" style={{ gridTemplateColumns: "auto 1fr" }}>
                <span className="text-slate-500">تغييرات لم تُرسَل</span>
                <strong style={{ color: data.outbox.pending ? "#C2410C" : "#15803D" }}>{data.outbox.pending.toLocaleString("en-US")}</strong>
                <span className="text-slate-500">أقدم تغيير منتظر</span><span>{fmt(data.outbox.oldestPendingAt)}</span>
                <span className="text-slate-500">أُرسِل</span><span>{data.outbox.sent.toLocaleString("en-US")}</span>
                <span className="text-slate-500">آخر إرسال</span><span>{fmt(data.outbox.lastSentAt)}</span>
                <span className="text-slate-500">فيها خطأ</span>
                <span style={{ color: data.outbox.failing ? "#B91C1C" : undefined }}>{data.outbox.failing.toLocaleString("en-US")}</span>
                <span className="text-slate-500">تغييرات مستلمة</span><span>{data.inbox.applied.toLocaleString("en-US")}</span>
                <span className="text-slate-500">آخر استلام</span><span>{fmt(data.inbox.lastAppliedAt)}</span>
              </div>
              {!data.serviceAvailable && (
                <div className="mt-2 p-2 rounded text-[10px]" style={{ background: "#FFFBEB", border: "1px solid #FDE68A", color: "#92400E" }}>
                  خدمة الإرسال والاستلام لم تُبنَ بعد: التغييرات تُسجَّل هنا وتُرسَل عند تشغيل الخدمة.
                </div>
              )}
              {data.pendingByTable.length > 0 && (
                <div className="mt-2">
                  <div className="text-[10px] font-bold text-slate-500 mb-1">المنتظر حسب الجدول</div>
                  {data.pendingByTable.map((t) => (
                    <div key={t.table} className="flex text-[10px] border-b py-0.5" style={{ borderColor: "var(--tone-F0EDE8)" }}>
                      <span className="flex-1">{TABLE_LABELS[t.table] ?? t.table}</span>
                      <span className="font-mono">{t.pending.toLocaleString("en-US")}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Handover: a branch server's documents go to the head office */}
      {branch && (
        <div id="sync-handover" className="border rounded mt-3 p-3 flex items-center gap-3" style={card}>
          <div className="flex-1">
            <div className="text-[11px] font-bold text-slate-600">نقل الملكية للمركز الرئيسي</div>
            <p className="text-[10px] text-slate-400 mt-0.5">
              كل مستند يُسلَّم تلقائيًا في موعد دفتره، وتُسلَّم مستندات الدفاتر اليدوية من هنا أو بزر «تسليم الآن» في المستند. بعد التسليم يراها الفرع ويطبعها فقط.
            </p>
          </div>
          <button type="button" className="px-3 py-1 rounded border text-[11px]" disabled={transferDue.isPending} onClick={() => transferDue.mutate()}>تسليم ما حان موعده الآن</button>
          <button type="button" className="px-3 py-1 rounded font-semibold text-white text-[11px]" style={{ background: "#406B93" }} onClick={() => setHandover(true)}>نقل الملكية…</button>
        </div>
      )}
      {!branch && (
        <div id="sync-handover" className="border rounded mt-3 p-3" style={card}>
          <div className="text-[11px] font-bold text-slate-600">نقل الملكية للمركز الرئيسي</div>
          <p className="text-[10px] text-slate-500 mt-1 leading-5">
            مستندات الفروع تنتقل ملكيتها للمركز الرئيسي من سيرفر كل فرع، فيعدّلها ويرحّلها المحاسب هنا. موعد النقل (فوري، بعد ساعة، يوم، أسبوعي أو يدوي)
            يُضبط لكل دفتر من «دفاتر المستندات» ← «نقل الملكية»، وما لم يُنقل بعد يظهر مستبعدًا في الترحيل اليومي.
          </p>
        </div>
      )}
      {handover && <HandoverWindow onClose={() => setHandover(false)} />}
      {keyFor && <BranchKeyWindow site={keyFor} onClose={() => setKeyFor(null)} />}
      {activating && <ActivateBranchWindow onClose={() => setActivating(false)} />}

      {/* Sites */}
      <div id="sync-sites" className="border rounded mt-3 overflow-hidden" style={{ borderColor: "var(--tone-DDD8CE)" }}>
        <div className="px-3 py-2 flex items-center" style={head}>
          <div className="flex-1 text-[11px] font-bold text-slate-600">
            المواقع
            <span className="block font-normal text-[10px] text-slate-400">
              الموقع غير المسجّل يديره المركز الرئيسي حتى يُسجَّل عليه سيرفر فرعه، وبعدها لا يُضاف في دفاتره إلا من سيرفر الفرع.
            </span>
          </div>
          {data.canManage && (
            <button type="button" className="px-3 py-1 rounded font-semibold text-white text-[11px]" style={{ background: "#406B93" }}
              onClick={() => setDraft({ code: "", name: "" })}>+ إضافة موقع</button>
          )}
        </div>
        <table className="w-full text-[11px]">
          <thead>
            <tr style={{ background: "#FAFAF9", borderBottom: "1px solid var(--tone-DDD8CE)" }}>
              <th className="px-3 py-1.5 text-right w-20">الكود</th>
              <th className="px-3 py-1.5 text-right">الموقع</th>
              <th className="px-3 py-1.5 text-right">الحالة</th>
              <th className="px-3 py-1.5 text-right">المخازن</th>
              <th className="px-3 py-1.5 text-right">الدفاتر</th>
              <th className="px-3 py-1.5 text-right">آخر تزامن</th>
              <th className="px-3 py-1.5 text-center w-56"></th>
            </tr>
          </thead>
          <tbody>
            {data.sites.map((s, i) => {
              const hq = s.id === 0;
              const state = hq ? { tone: "hq" as const, label: "المركز الرئيسي" }
                : s.status === "stopped" ? { tone: "stop" as const, label: "موقوف" }
                : s.registered ? { tone: "ok" as const, label: "مسجّل" }
                : { tone: "off" as const, label: "غير مسجّل" };
              return (
                <tr key={s.id} style={{ background: i % 2 === 0 ? "#fff" : "#FAFAF9", borderBottom: "1px solid var(--tone-F0EDE8)" }}>
                  <td className="px-3 py-1.5 font-mono" style={{ color: "#2F5B8A" }}>{s.code}</td>
                  <td className="px-3 py-1.5 font-semibold">
                    {s.name}{s.self && <span className="font-normal text-slate-400 mr-1">(هذا الجهاز)</span>}
                    {hq && !branch && <span className="font-normal text-slate-400 mr-1">(هذا الجهاز)</span>}
                  </td>
                  <td className="px-3 py-1.5"><span className="rounded-full px-2 py-0.5 font-semibold" style={badge(state.tone)}>{state.label}</span></td>
                  <td className="px-3 py-1.5">{s.warehouses.toLocaleString("en-US")}</td>
                  <td className="px-3 py-1.5">{s.books.toLocaleString("en-US")}</td>
                  <td className="px-3 py-1.5">
                    {hq ? "—" : fmt(s.lastSeenAt)}
                    {!hq && s.clockSkew != null && Math.abs(s.clockSkew) > data.clockWarningSeconds && (
                      <span className="block text-[10px] font-semibold" style={{ color: "#B45309" }}>ساعته تختلف {Math.round(Math.abs(s.clockSkew) / 60)} دقيقة</span>
                    )}
                  </td>
                  <td className="px-3 py-1.5 text-center whitespace-nowrap">
                    {data.canManage && (
                      <>
                        <button type="button" className="px-2 py-0.5 rounded border ml-1"
                          onClick={() => setDraft({ id: s.id, code: s.code, name: s.name })}>تعديل</button>
                        {!hq && (
                          <button type="button" className="px-2 py-0.5 rounded border ml-1" onClick={() => setKeyFor({ id: s.id, code: s.code, name: s.name, hasKey: s.hasKey })}>
                            قاعدة الفرع ومفتاحه
                          </button>
                        )}
                        {!hq && (s.status === "active"
                          ? <button type="button" className="px-2 py-0.5 rounded border ml-1" style={{ color: "#B23A2E", borderColor: "#E8B9B3" }} disabled={setStatus.isPending}
                              onClick={() => window.confirm(`إيقاف «${s.name}»: يتوقف سيرفر الفرع عن الحفظ عند أول تزامن. متابعة؟`) && setStatus.mutate({ id: s.id, status: "stopped" })}>إيقاف</button>
                          : <button type="button" className="px-2 py-0.5 rounded border ml-1" disabled={setStatus.isPending}
                              onClick={() => setStatus.mutate({ id: s.id, status: "active" })}>تشغيل</button>)}
                        {!hq && !s.registered && !s.warehouses && !s.books && (
                          <button type="button" className="px-2 py-0.5 rounded border" disabled={removeSite.isPending}
                            onClick={() => window.confirm(`حذف الموقع «${s.name}»؟`) && removeSite.mutate({ id: s.id })}>حذف</button>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Warehouse sites */}
      <div className="border rounded mt-3 overflow-hidden" style={{ borderColor: "var(--tone-DDD8CE)" }}>
        <div className="px-3 py-2 text-[11px] font-bold text-slate-600" style={head}>
          المخازن ومواقعها
          <span className="block font-normal text-[10px] text-slate-400">
            موقع المخزن هو الوحيد الذي يضيف في دفاتره. «المركز الرئيسي» = فرع يُدار من المركز الرئيسي بلا سيرفر خاص.
            والدفتر الذي يُحدَّد له موقع في خصائصه يتبع موقعه لا موقع مخزنه.
          </span>
        </div>
        <table className="w-full text-[11px]">
          <thead>
            <tr style={{ background: "#FAFAF9", borderBottom: "1px solid var(--tone-DDD8CE)" }}>
              <th className="px-3 py-1.5 text-right w-20">الكود</th>
              <th className="px-3 py-1.5 text-right">المخزن</th>
              <th className="px-3 py-1.5 text-right w-64">الموقع</th>
              <th className="px-3 py-1.5 text-right">الدفاتر</th>
            </tr>
          </thead>
          <tbody>
            {data.warehouses.map((w, i) => (
              <tr key={w.id} style={{ background: i % 2 === 0 ? "#fff" : "#FAFAF9", borderBottom: "1px solid var(--tone-F0EDE8)" }}>
                <td className="px-3 py-1.5 font-mono" style={{ color: "#2F5B8A" }}>{w.code}</td>
                <td className="px-3 py-1.5 font-semibold">{w.name}</td>
                <td className="px-3 py-1">
                  {data.canManage ? (
                    <select aria-label={`موقع ${w.name}`} className="classic-input w-full" value={w.siteId} disabled={setStoreSite.isPending}
                      onChange={(e) => moveStore(w.id, w.name, Number(e.target.value))}>
                      {data.sites.map((s) => <option key={s.id} value={s.id}>{s.code} — {s.name}</option>)}
                    </select>
                  ) : <span>{siteName(w.siteId)}</span>}
                </td>
                <td className="px-3 py-1.5">{w.books.toLocaleString("en-US")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
