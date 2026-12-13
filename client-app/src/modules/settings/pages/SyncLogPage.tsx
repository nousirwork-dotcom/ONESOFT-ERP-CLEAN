import { RefreshCw } from "lucide-react";
import { trpc } from "@/shared/lib/trpc";
import SyncBranchesPage from "./SyncBranchesPage";

/** «سجل عمليات المزامنة» (server: sync_log, migration 0168). */
const EVENTS: Record<string, string> = {
  exchange: "تزامن مع المركز الرئيسي", receive: "استلام من فرع", key: "مفتاح فرع جديد", branch_db: "إنشاء قاعدة فرع", activate: "تفعيل سيرفر فرع",
};
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "medium" });

export default function SyncLogPage() {
  const { data, refetch, isFetching } = trpc.sync.log.useQuery(undefined, { refetchInterval: 30_000 });
  return (
    <div dir="rtl" className="p-1">
      <div className="mb-3 flex items-center">
        <div className="flex-1">
          <h2 className="text-[15px] font-bold text-slate-800">سجل عمليات المزامنة</h2>
          <p className="text-[11px] text-slate-400 mt-0.5">كل تزامن أُرسل فيه أو استُلم شيء، ومفاتيح الفروع وقواعدها، والأخطاء. يُحتفظ بآخر 90 يومًا.</p>
        </div>
        <button type="button" onClick={() => refetch()} disabled={isFetching} className="px-3 py-1 rounded border text-slate-600 text-[11px] disabled:opacity-50 flex items-center gap-1">
          <RefreshCw className="w-3 h-3" />{isFetching ? "جاري التحديث..." : "تحديث"}
        </button>
      </div>
      <div className="border rounded overflow-hidden" style={{ borderColor: "var(--tone-DDD8CE)" }}>
        <table className="w-full text-[11px]">
          <thead><tr className="text-slate-600" style={{ background: "#F1ECF4" }}>
            <th className="p-2 text-right">الوقت</th><th className="p-2 text-right">العملية</th><th className="p-2 text-right">الموقع</th>
            <th className="p-2 text-right">أُرسِل</th><th className="p-2 text-right">استُلم</th><th className="p-2 text-right">النتيجة</th>
          </tr></thead>
          <tbody>
            {!data?.length && <tr><td colSpan={6} className="p-4 text-center text-slate-400">لا توجد عمليات مزامنة مسجّلة بعد</td></tr>}
            {data?.map((r) => (
              <tr key={r.id} className="border-t" style={{ borderColor: "var(--tone-F0EDE8)" }}>
                <td className="p-2 whitespace-nowrap">{when(r.at)}</td>
                <td className="p-2">{EVENTS[r.event] ?? r.event}</td>
                <td className="p-2">{r.site ?? "—"}</td>
                <td className="p-2 font-mono">{r.sent || "—"}</td>
                <td className="p-2 font-mono">{r.received || "—"}</td>
                <td className="p-2">{r.ok ? <span style={{ color: "#15803D" }}>{r.detail ?? "تم"}</span> : <span style={{ color: "#B91C1C" }}>{r.detail ?? "فشل"}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** The «المزامنة» menu's entries: the sync page, opened at their section. */
export const SyncSitesPage = () => <SyncBranchesPage focus="sites" />;
export const SyncKeyPage = () => <SyncBranchesPage focus="sites" />;
export const SyncHandoverPage = () => <SyncBranchesPage focus="handover" />;
export const SyncStatusPage = () => <SyncBranchesPage focus="status" />;
