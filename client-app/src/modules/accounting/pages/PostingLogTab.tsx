import { useState } from "react";
import { trpc } from "@/shared/lib/trpc";
import { BORDER, HEAD_BG, INPUT, KIND_COLORS, KIND_LABELS, type PostingKind } from "./postingShared";

/** Every post / unpost attempt: who, when, how, and why it was refused. */

const TRIGGERS = { manual: "من المستند", periodic: "من مركز الترحيل", auto: "مع الحفظ" } as const;

export default function PostingLogTab() {
  const [kind, setKind] = useState<PostingKind | "">("");
  const [failedOnly, setFailedOnly] = useState(false);
  const [search, setSearch] = useState("");
  // Ids the visited pages start before; the last one is the current page.
  const [pages, setPages] = useState<number[]>([]);
  const { data, error, isFetching, refetch } = trpc.postingEngine.log.useQuery({
    failedOnly,
    ...(kind ? { kind } : {}),
    ...(search.trim() ? { search: search.trim() } : {}),
    ...(pages.length ? { beforeId: pages[pages.length - 1] } : {}),
  }, { staleTime: 0 });
  const entries = data?.entries ?? [];
  const cell = "px-2 py-1 text-right";

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3 mb-2">
        <select className={INPUT} aria-label="نوع المستند" value={kind} onChange={(e) => { setKind(e.target.value as PostingKind | ""); setPages([]); }}>
          <option value="">كل الأنواع</option>
          {(Object.keys(KIND_LABELS) as PostingKind[]).map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
        </select>
        <input className={INPUT} placeholder="رقم المستند" aria-label="رقم المستند" value={search} onChange={(e) => { setSearch(e.target.value); setPages([]); }} />
        <label className="flex items-center gap-1 cursor-pointer">
          <input type="checkbox" checked={failedOnly} onChange={() => { setFailedOnly(!failedOnly); setPages([]); }} /> الأخطاء فقط
        </label>
        <button type="button" className="px-3 py-1 rounded border text-slate-600 disabled:opacity-50" disabled={isFetching} onClick={() => refetch()}>تحديث</button>
      </div>
      {error && <p style={{ color: "#B91C1C" }}>{error.message}</p>}
      <div className="border rounded overflow-x-auto bg-white" style={{ borderColor: BORDER }}>
        <table className="w-full text-[11px]">
          <thead style={{ background: HEAD_BG }}>
            <tr>
              <th className={cell}>الوقت</th><th className={cell}>المستخدم</th><th className={cell}>العملية</th><th className={cell}>نوع المستند</th>
              <th className={cell}>رقم المستند</th><th className={cell}>تاريخه</th><th className={cell}>النتيجة</th><th className={cell}>القيد / سبب الخطأ</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.id} className="border-t align-top" style={{ borderColor: "var(--tone-F0EDE8)", background: e.succeeded ? undefined : "#FEF2F2" }}>
                <td className={`${cell} font-mono whitespace-nowrap`} dir="ltr">{new Date(e.at).toLocaleString("en-GB")}</td>
                <td className={cell}>{e.userName}</td>
                <td className={`${cell} whitespace-nowrap`}>{e.action === "unpost" ? `فك ترحيل ${TRIGGERS[e.trigger]}` : `ترحيل ${TRIGGERS[e.trigger]}`}</td>
                <td className={`${cell} font-semibold`} style={{ color: KIND_COLORS[e.kind] }}>{KIND_LABELS[e.kind] ?? "مستند آخر"}</td>
                <td className={`${cell} font-mono`} dir="ltr">{e.number}</td>
                <td className={`${cell} font-mono whitespace-nowrap`}>{e.day}</td>
                <td className={`${cell} font-semibold whitespace-nowrap`} style={{ color: e.succeeded ? "#15803D" : "#B91C1C" }}>{e.succeeded ? "✓ تم" : "✗ اترفض"}</td>
                <td className={`${cell} whitespace-pre-line`}>{e.error ?? e.entryNumber}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {data && !entries.length && <p className="p-3 text-slate-500">لا توجد عمليات.</p>}
      </div>
      {(pages.length > 0 || data?.hasMore) && (
        <div className="flex gap-2 mt-2">
          <button type="button" className="px-3 py-1 rounded border disabled:opacity-40" disabled={!pages.length} onClick={() => setPages(pages.slice(0, -1))}>الأحدث</button>
          <button type="button" className="px-3 py-1 rounded border disabled:opacity-40" disabled={!data?.hasMore} onClick={() => setPages([...pages, entries[entries.length - 1].id])}>الأقدم</button>
        </div>
      )}
    </div>
  );
}
