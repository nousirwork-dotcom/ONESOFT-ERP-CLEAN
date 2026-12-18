import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { AlertTriangle, ArrowUp, CheckCircle, ChevronDown, ChevronLeft, Download, Folder, FolderOpen, HardDrive, RefreshCw, ShieldCheck, Trash2, XCircle } from "lucide-react";
import { FormSection, FormWindow } from "@/shared/components/FormWindow";
import { DateSegmentInput } from "@/shared/components/DateSegmentInput";
import { trpc } from "@/shared/lib/trpc";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/core/ui/dialog";

/**
 * «الصيانة والإصلاح»: automatic backups, recovery from a healthy backup, log
 * clearing and the data integrity test (server: routers/backup.ts, routers/maintenance.ts).
 * Laid out like the other settings pages (SyncBranchesPage): bordered panels, compact tables.
 */

const TABS = [
  { id: "backup", label: "النسخ الاحتياطي" },
  { id: "databases", label: "قواعد البيانات" },
  { id: "recover", label: "الاستعادة" },
  { id: "logs", label: "حذف السجلات" },
  { id: "test", label: "اختبار سلامة البيانات" },
  { id: "history", label: "سجل الصيانة" },
  { id: "runtime", label: "سجلات التشغيل" },
] as const;
type Tab = (typeof TABS)[number]["id"];

const size = (b: number | null | undefined) => b == null ? "—" : b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;
const when = (iso: string | null | undefined) => iso ? new Date(iso).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" }) : "—";
type Mode = "daily" | "hours" | "weekly" | "monthly";
const WEEKDAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const KIND: Record<string, string> = { auto: "تلقائية", manual: "يدوية", before: "قبل الحذف", recover: "استعادة", branch: "قاعدة فرع" };
/** A backup file's kind, from its name (services/backups.ts names them). */
const kindOf = (name: string) => name.startsWith("auto_") ? "تلقائية" : name.startsWith("backup_") ? "يدوية" : name.startsWith("before_") ? "قبل الحذف" : name.startsWith("branch_") ? "قاعدة فرع" : "أخرى";

// The program's settings look (SyncBranchesPage).
const BORDER = "var(--tone-DDD8CE)";
const HEAD = { background: "var(--tone-F2F0EC)", borderBottom: `1px solid ${BORDER}` };
const ROW = (i: number) => ({ background: i % 2 === 0 ? "#fff" : "#FAFAF9", borderBottom: "1px solid var(--tone-F0EDE8)" });
const TH = "px-3 py-1.5 text-right font-semibold text-slate-600";
const TD = "px-3 py-1.5";
const SELECT = "h-7 rounded border px-2 text-[12px] bg-white disabled:opacity-50";
const PRIMARY = "px-3 py-1 rounded font-semibold text-white text-[11px] disabled:opacity-50 inline-flex items-center gap-1";
const OUTLINE = "px-3 py-1 rounded border text-slate-600 text-[11px] bg-white disabled:opacity-50 inline-flex items-center gap-1";

function Panel({ title, hint, actions, children, className = "" }: { title: string; hint?: string; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`border rounded overflow-hidden bg-white ${className}`} style={{ borderColor: BORDER }}>
      <div className="px-3 py-2 flex items-center gap-2" style={HEAD}>
        <div className="flex-1 text-[11px] font-bold text-slate-600">
          {title}{hint && <span className="block font-normal text-[10px] text-slate-400">{hint}</span>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid items-center gap-2 py-1" style={{ gridTemplateColumns: "150px 1fr" }}>
      <span className="text-[11px] text-slate-500">{label}</span>
      <div className="flex items-center gap-2 min-w-0">{children}</div>
    </div>
  );
}

function Empty({ cols, text }: { cols: number; text: string }) {
  return <tr><td colSpan={cols} className="px-3 py-4 text-center text-slate-400">{text}</td></tr>;
}

export default function MaintenancePage() {
  const [tab, setTab] = useState<Tab>("backup");
  return (
    <div dir="rtl" className="p-1">
      <div className="mb-3">
        <h2 className="text-[15px] font-bold text-slate-800">الصيانة والإصلاح</h2>
        <p className="text-[11px] text-slate-400 mt-0.5">النسخ الاحتياطي التلقائي، والاستعادة من نسخة سليمة، وحذف السجلات، واختبار سلامة البيانات.</p>
      </div>
      <div role="tablist" className="flex gap-1 mb-3 border-b" style={{ borderColor: BORDER }}>
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id}
            className="px-3 py-1.5 text-[12px] rounded-t transition-colors"
            style={tab === t.id ? { background: "#406B93", color: "#fff", fontWeight: 700 } : { color: "#64748b" }}
            onClick={() => setTab(t.id)}>{t.label}</button>
        ))}
      </div>
      {tab === "backup" && <BackupTab />}
      {tab === "databases" && <DatabasesTab />}
      {tab === "recover" && <RecoverTab />}
      {tab === "logs" && <LogsTab />}
      {tab === "test" && <TestTab />}
      {tab === "history" && <HistoryTab />}
      {tab === "runtime" && <RuntimeTab />}
    </div>
  );
}

function BackupTab() {
  const utils = trpc.useUtils();
  const q = trpc.backup.settings.useQuery(undefined, { refetchInterval: 30_000 });
  const [form, setForm] = useState({ enabled: false, mode: "daily" as Mode, dailyTime: "02:00", everyHours: 6, weekday: 5, monthDay: 1, keepCount: 30, secondDir: "", mainDir: "" });
  const [browsing, setBrowsing] = useState<"mainDir" | "secondDir" | null>(null);
  useEffect(() => { if (q.data) setForm({ ...q.data.settings, weekday: q.data.settings.weekday ?? 5, monthDay: q.data.settings.monthDay ?? 1, secondDir: q.data.settings.secondDir ?? "", mainDir: q.data.dir }); }, [q.data]);
  const save = trpc.backup.saveSettings.useMutation({
    onSuccess: () => { toast.success("تم حفظ إعدادات النسخ الاحتياطي"); utils.backup.settings.invalidate(); utils.backup.list.invalidate(); },
    onError: (e) => toast.error(e.message),
  });
  const now = trpc.backup.create.useMutation({
    onSuccess: (d) => { d.warning ? toast.warning(`تمت النسخة ${d.name} مع تنبيه: ${d.warning}`) : toast.success(`تمت النسخة ${d.name} (${d.sizeStr}) وتم التحقق منها`); utils.backup.settings.invalidate(); utils.backup.list.invalidate(); },
    onError: (e) => toast.error(e.message),
  });
  const data = q.data;
  const lastRun = data?.runs.find((r) => r.kind !== "recover");
  const failing = !!lastRun && !lastRun.ok;
  const stale = !data?.lastSuccessAt || Date.now() - new Date(data.lastSuccessAt).getTime() > 26 * 3600_000;
  const off = !form.enabled;
  return (
    <div className="space-y-3">
      <div className="grid gap-3" style={{ gridTemplateColumns: "minmax(0, 3fr) minmax(0, 2fr)" }}>
        <Panel title="النسخ الاحتياطي التلقائي" hint="كل نسخة يُتحقق من قراءتها كاملة بعد إنشائها."
          actions={<button type="button" className={PRIMARY} style={{ background: "#406B93" }} disabled={save.isPending}
            onClick={() => save.mutate({ ...form, secondDir: form.secondDir.trim() || null, mainDir: form.mainDir.trim() || null })}>{save.isPending ? "جارٍ الحفظ..." : "حفظ"}</button>}>
          <div className="px-3 py-2 text-[12px]">
            <label className="flex items-center gap-2 py-1 font-semibold text-slate-700">
              <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} /> تفعيل النسخ الاحتياطي التلقائي
            </label>
            <Row label="التوقيت">
              <select className={SELECT} value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value as Mode })} disabled={off} aria-label="التوقيت">
                <option value="daily">يوميًا</option>
                <option value="weekly">أسبوعيًا</option>
                <option value="monthly">شهريًا</option>
                <option value="hours">كل عدد من الساعات</option>
              </select>
              {form.mode === "weekly" && (
                <select className={SELECT} value={form.weekday} onChange={(e) => setForm({ ...form, weekday: Number(e.target.value) })} disabled={off} aria-label="يوم النسخ الأسبوعي">
                  {WEEKDAYS.map((d, i) => <option key={i} value={i}>{d}</option>)}
                </select>
              )}
              {form.mode === "monthly" && (
                <select className={SELECT} value={form.monthDay} onChange={(e) => setForm({ ...form, monthDay: Number(e.target.value) })} disabled={off} aria-label="يوم النسخ الشهري">
                  {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>يوم {d}{d > 28 ? " (أو آخر الشهر)" : ""}</option>)}
                </select>
              )}
              {form.mode !== "hours"
                ? <><span className="text-[11px] text-slate-500">الساعة</span><Input type="time" className="h-7 w-28 text-[12px]" value={form.dailyTime} onChange={(e) => setForm({ ...form, dailyTime: e.target.value })} disabled={off} aria-label="وقت النسخ" /></>
                : <><Input type="number" min={1} max={24} className="h-7 w-16 text-[12px]" value={form.everyHours} onChange={(e) => setForm({ ...form, everyHours: Number(e.target.value) })} disabled={off} aria-label="عدد الساعات" /><span className="text-[11px] text-slate-500">ساعة</span></>}
            </Row>
            <Row label="النسخ التلقائية المحفوظة">
              <Input type="number" min={1} max={365} className="h-7 w-16 text-[12px]" value={form.keepCount} onChange={(e) => setForm({ ...form, keepCount: Number(e.target.value) })} aria-label="عدد النسخ التلقائية المحفوظة" />
              <span className="text-[10px] text-slate-400">تُحذف الأقدم تلقائيًا؛ النسخ اليدوية لا تُحذف.</span>
            </Row>
            <Row label="مجلد النسخ الاحتياطية">
              <Input dir="ltr" className="h-7 text-[11px] font-mono" value={form.mainDir} onChange={(e) => setForm({ ...form, mainDir: e.target.value })} aria-label="مجلد النسخ الاحتياطية" />
              <button type="button" className={OUTLINE} onClick={() => setBrowsing("mainDir")}><FolderOpen className="w-3 h-3" />استعراض…</button>
            </Row>
            {data && form.mainDir.trim() && form.mainDir.trim() !== data.dir && (
              <p className="text-[10px] text-amber-700 pr-[158px]">النسخ الجديدة ستُحفظ في المجلد الجديد بعد الحفظ؛ النسخ السابقة تبقى في «{data.dir}».</p>
            )}
            {data?.chosenDir && (
              <p className="text-[10px] text-slate-400 pr-[158px]">
                المجلد الافتراضي: <span dir="ltr" className="font-mono">{data.defaultDir}</span>
                <button type="button" className="mr-2 underline" onClick={() => setForm({ ...form, mainDir: data.defaultDir })}>الرجوع إليه</button>
              </p>
            )}
            <Row label="مجلد ثانٍ (اختياري)">
              <Input dir="ltr" className="h-7 text-[11px] font-mono" placeholder="D:\OneSoftBackups" value={form.secondDir} onChange={(e) => setForm({ ...form, secondDir: e.target.value })} aria-label="مجلد ثانٍ لنسخة إضافية" />
              <button type="button" className={OUTLINE} onClick={() => setBrowsing("secondDir")}><FolderOpen className="w-3 h-3" />استعراض…</button>
            </Row>
            <p className="text-[10px] text-slate-400 pr-[158px]">نسخة إضافية من كل نسخة؛ يُفضَّل أن يكون على قرص آخر أو جهاز آخر في الشبكة.</p>
          </div>
        </Panel>

        <Panel title="حالة النسخ الاحتياطي"
          actions={<button type="button" className={PRIMARY} style={{ background: "#406B93" }} disabled={now.isPending} onClick={() => now.mutate({ label: "backup" })}>
            <Download className="w-3 h-3" />{now.isPending ? "جارٍ النسخ..." : "نسخ الآن"}</button>}>
          <div className="px-3 py-2 text-[12px] space-y-2" role="status">
            <div className="flex items-center gap-2 rounded px-2 py-1.5" style={stale || failing ? { background: "#FFFBEB", color: "#92400E" } : { background: "#E0F3E7", color: "#1A6B3C" }}>
              {stale || failing ? <AlertTriangle className="w-4 h-4 shrink-0" /> : <CheckCircle className="w-4 h-4 shrink-0" />}
              <span className="font-semibold">{failing ? "فشلت آخر محاولة نسخ" : stale ? "لا توجد نسخة حديثة" : "النسخ الاحتياطي سليم"}</span>
            </div>
            {failing && <p className="text-[11px]" style={{ color: "#B91C1C" }}>{lastRun!.error}</p>}
            <div className="grid gap-1.5" style={{ gridTemplateColumns: "auto 1fr" }}>
              <span className="text-slate-500">آخر نسخة ناجحة</span><span>{when(data?.lastSuccessAt)}</span>
              <span className="text-slate-500">النسخة التلقائية القادمة</span><span>{data?.nextAt ? when(data.nextAt) : "متوقفة"}</span>
              <span className="text-slate-500">مجلد النسخ</span><span dir="ltr" className="font-mono text-[11px] text-left break-all">{data?.dir ?? "—"}</span>
              {data?.settings.secondDir && <><span className="text-slate-500">المجلد الثاني</span><span dir="ltr" className="font-mono text-[11px] text-left break-all">{data.settings.secondDir}</span></>}
            </div>
          </div>
        </Panel>
      </div>

      <Panel title="آخر عمليات النسخ" hint="آخر 20 عملية نسخ أو استعادة.">
        <table className="w-full text-[11px]">
          <thead><tr style={{ background: "#FAFAF9", borderBottom: `1px solid ${BORDER}` }}>
            <th className={TH}>الوقت</th><th className={TH}>النوع</th><th className={TH}>الملف</th><th className={TH}>الحجم</th><th className={TH}>النتيجة</th>
          </tr></thead>
          <tbody>
            {!data?.runs.length && <Empty cols={5} text="لا توجد عمليات نسخ بعد" />}
            {data?.runs.map((r, i) => (
              <tr key={r.id} style={ROW(i)}>
                <td className={`${TD} whitespace-nowrap`}>{when(r.startedAt)}</td>
                <td className={TD}>{KIND[r.kind] ?? r.kind}</td>
                <td className={`${TD} font-mono`} dir="ltr" style={{ textAlign: "right" }}>{r.fileName ?? "—"}</td>
                <td className={`${TD} whitespace-nowrap`}>{size(r.size)}</td>
                <td className={TD}>{r.ok ? <span style={{ color: "#15803D" }}>سليمة{r.copied ? " + المجلد الثاني" : ""}</span> : <span style={{ color: "#B91C1C" }}>{r.error ?? "فشلت"}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
      {browsing && <FolderPicker start={form[browsing] || null} title={browsing === "mainDir" ? "اختيار مجلد النسخ الاحتياطية" : "اختيار المجلد الثاني"}
        onPick={(dir) => { setForm({ ...form, [browsing]: dir }); setBrowsing(null); }} onClose={() => setBrowsing(null)} />}
    </div>
  );
}

function RecoverTab() {
  const utils = trpc.useUtils();
  const list = trpc.backup.list.useQuery();
  const [pick, setPick] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const restore = trpc.backup.restore.useMutation({
    onSuccess: (d) => { setPick(null); setDone(d.database); },
    onError: (e) => toast.error(e.message),
  });
  const del = trpc.backup.delete.useMutation({ onSuccess: () => { toast.success("تم حذف النسخة"); utils.backup.list.invalidate(); }, onError: (e) => toast.error(e.message) });
  if (done) return (
    <Panel title="تمت الاستعادة">
      <div className="p-6 text-center space-y-2 text-[12px]">
        <CheckCircle className="w-8 h-8 mx-auto" style={{ color: "#15803D" }} />
        <p>تمت الاستعادة في قاعدة جديدة <span className="font-mono">{done}</span>، ويُعاد تشغيل البرنامج عليها الآن.</p>
        <p className="text-slate-500">أعد فتح البرنامج بعد دقيقة. القاعدة السابقة باقية كما هي ولم تُمس.</p>
      </div>
    </Panel>
  );
  return (
    <>
      <Panel title="استعادة البيانات بمساعدة نسخة احتياطية سليمة"
        hint="تُستعاد النسخة في قاعدة جديدة ويُتحقق منها، ثم يُعاد تشغيل البرنامج عليها. القاعدة الحالية لا تُمس."
        actions={<button type="button" className={OUTLINE} onClick={() => list.refetch()}><RefreshCw className="w-3 h-3" />تحديث</button>}>
        <div className="px-3 py-1.5 text-[10px] text-slate-500" style={{ borderBottom: "1px solid var(--tone-F0EDE8)" }}>
          إن تعذّر فتح البرنامج أصلًا، افتح <span className="font-mono" dir="ltr">http://localhost:3000/recovery</span> من جهاز السيرفر نفسه.
        </div>
        <table className="w-full text-[11px]">
          <thead><tr style={{ background: "#FAFAF9", borderBottom: `1px solid ${BORDER}` }}>
            <th className={TH}>النسخة</th><th className={TH}>النوع</th><th className={TH}>التاريخ</th><th className={TH}>الحجم</th><th className={`${TH} w-56`}>الإجراءات</th>
          </tr></thead>
          <tbody>
            {list.isLoading && <Empty cols={5} text="جارٍ التحميل..." />}
            {list.data?.length === 0 && <Empty cols={5} text="لا توجد نسخ احتياطية في مجلد النسخ" />}
            {list.data?.map((b, i) => (
              <tr key={b.name} style={ROW(i)}>
                <td className={`${TD} font-mono`} dir="ltr" style={{ textAlign: "right" }}>{b.name}</td>
                <td className={TD}>{kindOf(b.name)}</td>
                <td className={`${TD} whitespace-nowrap`}>{when(b.mtime)}</td>
                <td className={`${TD} whitespace-nowrap`}>{b.sizeStr}</td>
                <td className={TD}>
                  <div className="flex gap-1">
                    <button type="button" className="px-2 py-0.5 rounded border" style={{ color: "#2F5B8A", borderColor: "#C9D8E8" }} onClick={() => setPick(b.name)}>تشغيل من هذه النسخة</button>
                    <button type="button" className="px-2 py-0.5 rounded border" style={{ color: "#B23A2E", borderColor: "#E8B9B3" }} disabled={del.isPending}
                      onClick={() => { if (confirm(`حذف النسخة «${b.name}» نهائيًا؟`)) del.mutate({ name: b.name }); }}>حذف</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
      {pick && (
        <Dialog open onOpenChange={() => !restore.isPending && setPick(null)}>
          <DialogContent className="max-w-md" dir="rtl">
            <DialogHeader><DialogTitle className="flex items-center gap-2 text-amber-600"><AlertTriangle className="w-4 h-4" />تشغيل البرنامج من نسخة احتياطية</DialogTitle></DialogHeader>
            <p className="text-sm">ستُستعاد النسخة <span className="font-mono text-xs bg-muted px-1 rounded" dir="ltr">{pick}</span> في قاعدة جديدة، ثم يُعاد تشغيل البرنامج عليها.</p>
            <p className="text-xs text-muted-foreground">كل ما سُجّل بعد تاريخ النسخة لن يظهر في القاعدة الجديدة، لكنه يبقى في القاعدة الحالية التي لا تُحذف. سيُقطع اتصال جميع المستخدمين لحظة إعادة التشغيل.</p>
            <DialogFooter className="gap-2">
              <Button variant="outline" size="sm" disabled={restore.isPending} onClick={() => setPick(null)}>إلغاء</Button>
              <Button size="sm" disabled={restore.isPending} onClick={() => restore.mutate({ name: pick })}>{restore.isPending ? "جارٍ الاستعادة والتحقق..." : "استعادة وتشغيل"}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

function LogsTab() {
  const utils = trpc.useUtils();
  const q = trpc.maintenance.logs.useQuery();
  const [before, setBefore] = useState<Record<string, string>>({});
  const clear = trpc.maintenance.clearLog.useMutation({
    onSuccess: (d) => { toast.success(`حُذف ${d.deleted} سجل، بعد نسخة احتياطية: ${d.backup}`); utils.maintenance.logs.invalidate(); utils.maintenance.history.invalidate(); },
    onError: (e) => toast.error(e.message),
  });
  return (
    <Panel title="حذف السجلات" hint="تُؤخذ نسخة احتياطية تلقائيًا قبل كل حذف، ويُسجَّل الحذف نفسه في «سجل الصيانة». سجل إلغاء الترحيل لا يُحذف.">
      <table className="w-full text-[11px]">
        <thead><tr style={{ background: "#FAFAF9", borderBottom: `1px solid ${BORDER}` }}>
          <th className={TH}>السجل</th><th className={TH}>عدد السجلات</th><th className={TH}>أقدم سجل</th><th className={TH}>حذف ما قبل تاريخ (اختياري)</th><th className={`${TH} w-40`}></th>
        </tr></thead>
        <tbody>
          {q.isLoading && <Empty cols={5} text="جارٍ التحميل..." />}
          {q.data?.map((l, i) => (
            <tr key={l.key} style={ROW(i)}>
              <td className={`${TD} font-semibold`}>{l.label}</td>
              <td className={`${TD} font-mono`}>{l.count.toLocaleString("en-US")}</td>
              <td className={`${TD} whitespace-nowrap`}>{when(l.oldest)}</td>
              <td className={TD}><div className="w-36" aria-label={`حذف ${l.label} قبل تاريخ`}><DateSegmentInput value={before[l.key] ?? ""} onChange={(v) => setBefore({ ...before, [l.key]: v })} standalone className="h-7 text-[11px]" /></div></td>
              <td className={TD}>
                <button type="button" className="px-2 py-0.5 rounded border inline-flex items-center gap-1 disabled:opacity-40" style={{ color: "#B23A2E", borderColor: "#E8B9B3" }} disabled={clear.isPending || !l.count}
                  onClick={() => {
                    const date = before[l.key] || null;
                    if (confirm(date ? `حذف ${l.label} قبل ${date}؟` : `حذف كل ${l.label} (${l.count} سجل)؟`)) clear.mutate({ key: l.key, before: date });
                  }}>
                  <Trash2 className="w-3 h-3" />{before[l.key] ? "حذف ما قبل التاريخ" : "حذف الكل"}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

function TestTab() {
  const run = trpc.maintenance.integrity.useMutation({ onError: (e) => toast.error(e.message) });
  const [open, setOpen] = useState<string | null>(null);
  const results = run.data;
  const failed = results?.filter((c) => !c.ok && !c.warning).length ?? 0;
  const warned = results?.filter((c) => c.warning).length ?? 0;
  return (
    <Panel title="اختبار سلامة البيانات" hint="الاختبار للقراءة فقط ولا يغيّر أي بيانات."
      actions={<>
        {results && <span className="rounded-full px-3 py-0.5 text-[11px] font-bold" role="status"
          style={failed ? { background: "#FDE4E1", color: "#B23A2E" } : warned ? { background: "#FFFBEB", color: "#92400E" } : { background: "#E0F3E7", color: "#1A7A4A" }}>
          {failed ? `${failed} فحص به أخطاء` : warned ? `سليمة، مع ${warned} تنبيه` : "كل الفحوصات سليمة"}</span>}
        <button type="button" className={PRIMARY} style={{ background: "#406B93" }} disabled={run.isPending} onClick={() => run.mutate()}>
          <ShieldCheck className="w-3 h-3" />{run.isPending ? "جارٍ الفحص..." : results ? "إعادة الاختبار" : "بدء الاختبار"}</button>
      </>}>
      <table className="w-full text-[11px]">
        <thead><tr style={{ background: "#FAFAF9", borderBottom: `1px solid ${BORDER}` }}>
          <th className={`${TH} w-8`}></th><th className={TH}>الفحص</th><th className={TH}>المطلوب</th><th className={`${TH} w-24`}>النتيجة</th>
        </tr></thead>
        <tbody>
          {!results && <Empty cols={4} text={run.isPending ? "جارٍ الفحص..." : "اضغط «بدء الاختبار» لفحص البيانات."} />}
          {results?.map((c, i) => {
            const expanded = open === c.key && !c.ok;
            return [
              <tr key={c.key} style={{ ...ROW(i), cursor: c.ok ? "default" : "pointer" }} onClick={() => !c.ok && setOpen(expanded ? null : c.key)} aria-expanded={c.ok ? undefined : expanded}>
                <td className={TD}>{c.ok ? <CheckCircle className="w-4 h-4" style={{ color: "#15803D" }} /> : c.warning ? <AlertTriangle className="w-4 h-4" style={{ color: "#B45309" }} /> : <XCircle className="w-4 h-4" style={{ color: "#B91C1C" }} />}</td>
                <td className={`${TD} font-semibold`}>
                  <span className="inline-flex items-center gap-1">{!c.ok && (expanded ? <ChevronDown className="w-3 h-3" /> : <ChevronLeft className="w-3 h-3" />)}{c.title}</span>
                </td>
                <td className={`${TD} text-slate-500`}>{c.note}</td>
                <td className={TD}>{c.ok ? <span style={{ color: "#15803D" }}>سليم</span> : <span className="font-bold" style={{ color: c.warning ? "#B45309" : "#B91C1C" }}>{c.count.toLocaleString("en-US")} {c.warning ? "تنبيه" : "خطأ"}</span>}</td>
              </tr>,
              expanded && (
                <tr key={`${c.key}-details`} style={{ background: "#FFFDF8", borderBottom: "1px solid var(--tone-F0EDE8)" }}>
                  <td />
                  <td colSpan={3} className="px-3 py-2">
                    <ul className="list-disc pr-4 space-y-0.5">{c.details.map((d, k) => <li key={k}>{d}</li>)}{c.count > c.details.length && <li>و{(c.count - c.details.length).toLocaleString("en-US")} غيرها...</li>}</ul>
                  </td>
                </tr>
              ),
            ];
          })}
        </tbody>
      </table>
    </Panel>
  );
}

function HistoryTab() {
  const q = trpc.maintenance.history.useQuery();
  return (
    <Panel title="سجل الصيانة" hint="عمليات الحذف والإصلاح، ومن قام بها."
      actions={<button type="button" className={OUTLINE} onClick={() => q.refetch()}><RefreshCw className="w-3 h-3" />تحديث</button>}>
      <table className="w-full text-[11px]">
        <thead><tr style={{ background: "#FAFAF9", borderBottom: `1px solid ${BORDER}` }}>
          <th className={TH}>الوقت</th><th className={TH}>العملية</th><th className={TH}>عدد السجلات</th><th className={TH}>المستخدم</th>
        </tr></thead>
        <tbody>
          {!q.data?.length && <Empty cols={4} text="لا توجد عمليات صيانة بعد" />}
          {q.data?.map((r, i) => (
            <tr key={r.id} style={ROW(i)}>
              <td className={`${TD} whitespace-nowrap`}>{when(r.at)}</td>
              <td className={TD}>{r.detail}</td>
              <td className={`${TD} font-mono`}>{r.rows ?? "—"}</td>
              <td className={TD}>{r.user ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

/** The server's own log of today (moved here from the old backup page). */
function RuntimeTab() {
  const q = trpc.backup.getLogs.useQuery({ lines: 300 });
  const lines = q.data?.lines ?? [];
  return (
    <Panel title="سجلات التشغيل" hint="سجل السيرفر لليوم، آخر 300 سطر."
      actions={<button type="button" className={OUTLINE} onClick={() => q.refetch()}><RefreshCw className="w-3 h-3" />تحديث</button>}>
      <div dir="ltr" className="bg-slate-900 text-green-400 font-mono text-[11px] p-3 h-80 overflow-y-auto">
        {lines.length === 0 ? <span className="text-slate-400">لا توجد سجلات اليوم</span>
          : lines.map((line, i) => <div key={i} className={`leading-5 ${line.includes('"ERROR"') ? "text-red-400" : line.includes('"WARN"') ? "text-yellow-400" : ""}`}>{line}</div>)}
      </div>
    </Panel>
  );
}

/** «استعراض»: the server's folders — backups are written by the server, so the folder is on the server's machine. */
function FolderPicker({ start, title, onPick, onClose }: { start: string | null; title: string; onPick: (dir: string) => void; onClose: () => void }) {
  const [at, setAt] = useState<string | null>(start);
  const q = trpc.backup.browse.useQuery({ path: at }, { retry: false });
  // A folder typed but not made yet: start from the drives.
  useEffect(() => { if (q.error && at === start && start) setAt(null); }, [q.error, at, start]);
  const current = q.data?.path ?? null;
  return (
    <FormWindow icon={FolderOpen} title={title} submitLabel="اختيار هذا المجلد" saving={false} disabled={!current}
      hint="المجلدات على جهاز السيرفر، لأن السيرفر هو الذي يكتب النسخ." onClose={onClose} onSubmit={() => current && onPick(current)}>
      <FormSection title="المجلد">
        <div style={{ gridColumn: "1 / -1" }} className="space-y-2 text-xs">
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" className="h-7 text-xs gap-1" disabled={!current} onClick={() => setAt(q.data?.parent ?? null)}><ArrowUp className="w-3 h-3" />للأعلى</Button>
            <span dir="ltr" className="font-mono flex-1 truncate rounded border bg-muted/40 px-2 py-1">{current ?? "هذا الجهاز"}</span>
            <Button type="button" size="sm" className="h-7 text-xs" disabled={!current} onClick={() => current && onPick(current)}>اختيار هذا المجلد</Button>
          </div>
          {q.error && at && <p className="text-destructive">{q.error.message}</p>}
          <div className="h-64 overflow-y-auto rounded border" role="listbox" aria-label="المجلدات">
            {q.isLoading && <div className="p-3 text-muted-foreground">جارٍ التحميل...</div>}
            {q.data?.folders.length === 0 && <div className="p-3 text-muted-foreground">لا توجد مجلدات فرعية</div>}
            {q.data?.folders.map((dir) => (
              <button key={dir} type="button" role="option" aria-selected={false} dir="ltr"
                className="flex w-full items-center gap-2 px-3 py-1.5 text-start font-mono hover:bg-muted" onDoubleClick={() => setAt(dir)} onClick={() => setAt(dir)}>
                {current ? <Folder className="w-3.5 h-3.5 text-amber-600" /> : <HardDrive className="w-3.5 h-3.5 text-slate-500" />}
                {current ? dir.split(/[\\/]/).filter(Boolean).pop() : dir}
              </button>
            ))}
          </div>
          <p className="text-muted-foreground">افتح المجلد المطلوب ثم اضغط «اختيار هذا المجلد» (أو «حفظ»). لمجلد جديد، اكتب مساره في الخانة مباشرة وسيُنشأ عند الحفظ.</p>
        </div>
      </FormSection>
    </FormWindow>
  );
}

/**
 * «قواعد البيانات»: the program's databases, one per business (like Aswaq's File menu): create one, create one from
 * an archive, make an archive of one, rename, choose the one that opens by itself, take one off the list.
 * Creating asks for PostgreSQL's administrator login, used for that operation only and never kept.
 */
function DatabasesTab() {
  const utils = trpc.useUtils();
  const q = trpc.databases.list.useQuery();
  const [making, setMaking] = useState<null | { fromArchive: boolean }>(null);
  const refresh = () => { void utils.databases.list.invalidate(); void utils.backup.list.invalidate(); };
  const archive = trpc.databases.archive.useMutation({
    onSuccess: (d) => { toast.success(`تم إنشاء القاعدة الاحتياطية ${d.name}`); refresh(); },
    onError: (e) => toast.error(e.message),
  });
  const setDefault = trpc.databases.setDefault.useMutation({ onSuccess: () => { toast.success("تم تحديد القاعدة التي تفتح تلقائيًا"); refresh(); }, onError: (e) => toast.error(e.message) });
  const rename = trpc.databases.rename.useMutation({ onSuccess: () => { toast.success("تم تغيير اسم القاعدة"); refresh(); }, onError: (e) => toast.error(e.message) });
  const remove = trpc.databases.remove.useMutation({ onSuccess: () => { toast.success("أُزيلت القاعدة من القائمة، وبياناتها باقية على السيرفر"); refresh(); }, onError: (e) => toast.error(e.message) });
  const data = q.data;
  return (
    <>
      <Panel title="قواعد البيانات"
        hint="لكل نشاط قاعدة مستقلة بمستخدميها وبياناتها ونسخها الاحتياطية، وتُختار من شاشة الدخول."
        actions={<div className="flex gap-1">
          <button type="button" className={OUTLINE} onClick={() => q.refetch()}><RefreshCw className="w-3 h-3" />تحديث</button>
          <button type="button" className={OUTLINE} onClick={() => setMaking({ fromArchive: true })}><FolderOpen className="w-3 h-3" />إنشاء قاعدة من قاعدة احتياطية</button>
          <button type="button" className="px-2.5 py-1 rounded text-[11px] font-bold text-white flex items-center gap-1" style={{ background: "#406B93" }} onClick={() => setMaking({ fromArchive: false })}><HardDrive className="w-3 h-3" />إنشاء قاعدة بيانات</button>
        </div>}>
        <table className="w-full text-[11px]">
          <thead><tr style={{ background: "#FAFAF9", borderBottom: `1px solid ${BORDER}` }}>
            <th className={TH}>القاعدة</th><th className={TH}>اسمها على السيرفر</th><th className={TH}>الحالة</th><th className={TH}>الحجم</th><th className={`${TH} w-80`}>الإجراءات</th>
          </tr></thead>
          <tbody>
            {q.isLoading && <Empty cols={5} text="جارٍ التحميل..." />}
            {q.error && <Empty cols={5} text={q.error.message} />}
            {data?.databases.map((d, i) => (
              <tr key={d.key} style={ROW(i)}>
                <td className={TD}>
                  <span className="font-bold">{d.label}</span>
                  {d.key === data.current && <span className="mr-2 px-1.5 rounded text-[10px]" style={{ background: "#E8F0F8", color: "#2F5B8A" }}>تعمل عليها الآن</span>}
                  {d.key === data.fallback && <span className="mr-1 px-1.5 rounded text-[10px]" style={{ background: "#F1F5F9", color: "#475569" }}>تفتح تلقائيًا</span>}
                </td>
                <td className={`${TD} font-mono`} dir="ltr" style={{ textAlign: "right" }}>{d.name}</td>
                <td className={TD}>{d.ready ? <span style={{ color: "#15803D" }}>جاهزة</span> : <span style={{ color: "#B23A2E" }} title={d.reason ?? ""}>مغلقة{d.reason ? `: ${d.reason}` : ""}</span>}</td>
                <td className={`${TD} whitespace-nowrap`}>{size(d.size)}</td>
                <td className={TD}>
                  <div className="flex gap-1 flex-wrap">
                    <button type="button" className="px-2 py-0.5 rounded border" style={{ color: "#2F5B8A", borderColor: "#C9D8E8" }} disabled={archive.isPending || !d.ready}
                      onClick={() => archive.mutate({ key: d.key })}>{archive.isPending && archive.variables?.key === d.key ? "جارٍ الإنشاء..." : "إنشاء قاعدة احتياطية"}</button>
                    <button type="button" className="px-2 py-0.5 rounded border" style={{ color: "#334155", borderColor: BORDER }} disabled={rename.isPending}
                      onClick={() => { const label = prompt("الاسم الجديد للقاعدة", d.label); if (label && label.trim() !== d.label) rename.mutate({ key: d.key, label }); }}>تغيير الاسم</button>
                    {d.key !== data.fallback && <button type="button" className="px-2 py-0.5 rounded border" style={{ color: "#334155", borderColor: BORDER }} disabled={setDefault.isPending}
                      onClick={() => setDefault.mutate({ key: d.key })}>تفتح تلقائيًا</button>}
                    {d.key !== "main" && d.key !== data.current && <button type="button" className="px-2 py-0.5 rounded border" style={{ color: "#B23A2E", borderColor: "#E8B9B3" }} disabled={remove.isPending}
                      onClick={() => { if (confirm(`إزالة «${d.label}» من قائمة القواعد؟ لن تظهر في شاشة الدخول، وتبقى بياناتها على السيرفر.`)) remove.mutate({ key: d.key }); }}>إزالة من القائمة</button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="px-3 py-1.5 text-[10px] text-slate-500" style={{ borderTop: "1px solid var(--tone-F0EDE8)" }}>
          القاعدة الاحتياطية نسخة كاملة من القاعدة في مجلد النسخ الاحتياطية، وتظهر في تبويب «الاستعادة» داخل القاعدة نفسها. «إنشاء قاعدة من قاعدة احتياطية» يضيف قاعدة جديدة بجوار الحالية، أما «الاستعادة» فتُشغّل القاعدة الحالية نفسها من نسخة سابقة.
        </div>
      </Panel>
      {data && data.databases.length > 1 && <DeviceDatabases databases={data.databases.map((d) => ({ key: d.key, label: d.label }))} />}
      {making && <NewDatabaseDialog fromArchive={making.fromArchive} archives={data?.archives ?? []} onClose={() => setMaking(null)} onDone={(label) => { setMaking(null); refresh(); toast.success(`أُنشئت القاعدة «${label}»، واختر «${label}» من شاشة الدخول للعمل عليها`); }} />}
    </>
  );
}

function NewDatabaseDialog({ fromArchive, archives, onClose, onDone }: { fromArchive: boolean; archives: Array<{ name: string; size: number; at: string }>; onClose: () => void; onDone: (label: string) => void }) {
  const [label, setLabel] = useState("");
  const [archiveName, setArchiveName] = useState(archives[0]?.name ?? "");
  const [user, setUser] = useState("postgres");
  const [password, setPassword] = useState("");
  const create = trpc.databases.create.useMutation({ onSuccess: (d) => onDone(d.label) });
  const restore = trpc.databases.fromArchive.useMutation({ onSuccess: (d) => onDone(d.label) });
  const busy = create.isPending || restore.isPending;
  const error = create.error?.message ?? restore.error?.message;
  const ready = label.trim().length >= 2 && user.trim() && (!fromArchive || archiveName);
  const submit = () => {
    if (!ready || busy) return;
    const login = { user: user.trim(), password };
    if (fromArchive) restore.mutate({ label: label.trim(), archive: archiveName, login });
    else create.mutate({ label: label.trim(), login });
  };
  return (
    <Dialog open onOpenChange={() => !busy && onClose()}>
      <DialogContent className="max-w-md" dir="rtl">
        <DialogHeader><DialogTitle>{fromArchive ? "إنشاء قاعدة من قاعدة احتياطية" : "إنشاء قاعدة بيانات"}</DialogTitle></DialogHeader>
        <form className="space-y-3 text-sm" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <label className="block">
            <span className="block text-xs font-bold text-slate-600 mb-1">اسم القاعدة كما يظهر في شاشة الدخول</span>
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="مثال: المقاولات" maxLength={80} autoFocus disabled={busy} />
          </label>
          {fromArchive && (
            <label className="block">
              <span className="block text-xs font-bold text-slate-600 mb-1">القاعدة الاحتياطية</span>
              {archives.length === 0
                ? <p className="text-xs text-slate-500">لا توجد قاعدة احتياطية لهذه القاعدة في مجلد النسخ. أنشئ قاعدة احتياطية أولًا.</p>
                : <select value={archiveName} onChange={(e) => setArchiveName(e.target.value)} disabled={busy} dir="ltr"
                    className="w-full h-9 px-2 rounded-md border text-xs font-mono" style={{ borderColor: BORDER }}>
                    {archives.map((a) => <option key={a.name} value={a.name}>{a.name} — {size(a.size)}</option>)}
                  </select>}
            </label>
          )}
          <fieldset className="rounded border p-2.5 space-y-2" style={{ borderColor: BORDER }}>
            <legend className="px-1 text-xs font-bold text-slate-600">دخول مدير PostgreSQL</legend>
            <p className="text-[11px] text-slate-500">إنشاء القواعد صلاحية لمدير PostgreSQL وحده. تُستخدم هذه البيانات لهذه العملية فقط ولا تُحفظ.</p>
            <Input value={user} onChange={(e) => setUser(e.target.value)} placeholder="اسم المستخدم" dir="ltr" disabled={busy} autoComplete="off" />
            <Input value={password} onChange={(e) => setPassword(e.target.value)} placeholder="كلمة المرور" type="password" dir="ltr" disabled={busy} autoComplete="new-password" />
          </fieldset>
          {error && <p role="alert" className="text-xs" style={{ color: "#B23A2E" }}>{error}</p>}
          {busy && <p className="text-xs text-slate-500">{fromArchive ? "جارٍ إنشاء القاعدة واستعادة القاعدة الاحتياطية وتحديثها... قد يستغرق ذلك دقائق." : "جارٍ إنشاء القاعدة وجداولها وتأسيسها..."}</p>}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onClose}>إلغاء</Button>
            <Button type="submit" size="sm" disabled={!ready || busy}>{busy ? "جارٍ الإنشاء..." : "إنشاء"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * «القواعد الظاهرة على هذا الجهاز»: like each computer's own aswaq6.ini — the accountant's computer shows his database
 * only. It shortens the sign-in list of this device; entering a database still needs a user of it.
 */
function DeviceDatabases({ databases }: { databases: Array<{ key: string; label: string }> }) {
  const q = trpc.databases.device.useQuery();
  const [picked, setPicked] = useState<string[] | null>(null);
  const current = picked ?? q.data?.keys ?? databases.map((d) => d.key);
  const save = trpc.databases.setDevice.useMutation({
    onSuccess: (d) => { setPicked(null); void q.refetch(); toast.success(d.keys.length === databases.length ? "يظهر على هذا الجهاز كل القواعد" : `يظهر على هذا الجهاز ${d.keys.length} من ${databases.length} قواعد`); },
    onError: (e) => toast.error(e.message),
  });
  const toggle = (key: string) => setPicked(current.includes(key) ? current.filter((k) => k !== key) : [...current, key]);
  const changed = picked !== null;
  return (
    <Panel className="mt-3" title="القواعد الظاهرة على هذا الجهاز"
      hint="تحدد القواعد التي تظهر في شاشة الدخول على هذا الجهاز فقط، كجهاز المحاسب. الدخول إلى أي قاعدة يتطلب مستخدمًا فيها في كل الأحوال."
      actions={<button type="button" className="px-2.5 py-1 rounded text-[11px] font-bold text-white disabled:opacity-50" style={{ background: "#406B93" }}
        disabled={!changed || current.length === 0 || save.isPending} onClick={() => save.mutate({ keys: current })}>{save.isPending ? "جارٍ الحفظ..." : "حفظ"}</button>}>
      <fieldset className="px-3 py-2 flex flex-wrap gap-x-6 gap-y-2 text-[12px]">
        <legend className="sr-only">القواعد الظاهرة على هذا الجهاز</legend>
        {databases.map((d) => (
          <label key={d.key} className="flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={current.includes(d.key)} onChange={() => toggle(d.key)} disabled={q.isLoading} />
            {d.label}
          </label>
        ))}
      </fieldset>
      {current.length === 0 && <p role="alert" className="px-3 pb-2 text-[11px]" style={{ color: "#B23A2E" }}>اختر قاعدة واحدة على الأقل.</p>}
    </Panel>
  );
}
