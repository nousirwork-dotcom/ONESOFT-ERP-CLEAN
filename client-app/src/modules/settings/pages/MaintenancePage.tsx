import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, ArrowUp, CheckCircle, Download, Folder, FolderOpen, HardDrive, RefreshCw, ShieldCheck, Trash2, XCircle } from "lucide-react";
import { FormSection, FormWindow } from "@/shared/components/FormWindow";
import { trpc } from "@/shared/lib/trpc";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { Card } from "@/core/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/core/ui/table";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/core/ui/dialog";

/**
 * «الصيانة والإصلاح»: automatic backups, recovery from a healthy backup, log
 * clearing and the data integrity test (server: routers/backup.ts, routers/maintenance.ts).
 */

const TABS = [
  { id: "backup", label: "النسخ الاحتياطي" },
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
const KIND: Record<string, string> = { auto: "تلقائية", manual: "يدوية", before: "قبل الحذف", recover: "استعادة" };

export default function MaintenancePage() {
  const [tab, setTab] = useState<Tab>("backup");
  return (
    <div className="space-y-4" dir="rtl">
      <h3 className="font-semibold text-sm">الصيانة والإصلاح</h3>
      <div role="tablist" className="flex gap-1 border-b border-border/50">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id}
            className={`px-3 py-1.5 text-xs font-medium rounded-t transition-colors ${tab === t.id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
            onClick={() => setTab(t.id)}>{t.label}</button>
        ))}
      </div>
      {tab === "backup" && <BackupTab />}
      {tab === "recover" && <RecoverTab />}
      {tab === "logs" && <LogsTab />}
      {tab === "test" && <TestTab />}
      {tab === "history" && <HistoryTab />}
      {tab === "runtime" && <RuntimeTab />}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="flex items-center gap-2 text-xs"><span className="w-40 shrink-0 text-muted-foreground">{label}</span>{children}</label>;
}

function BackupTab() {
  const utils = trpc.useUtils();
  const q = trpc.backup.settings.useQuery(undefined, { refetchInterval: 30_000 });
  const [form, setForm] = useState({ enabled: false, mode: "daily" as Mode, dailyTime: "02:00", everyHours: 6, weekday: 5, monthDay: 1, keepCount: 30, secondDir: "", mainDir: "" });
  const [browsing, setBrowsing] = useState<"mainDir" | "secondDir" | null>(null);
  useEffect(() => { if (q.data) setForm({ ...q.data.settings, weekday: q.data.settings.weekday ?? 5, monthDay: q.data.settings.monthDay ?? 1, secondDir: q.data.settings.secondDir ?? "", mainDir: q.data.dir }); }, [q.data]);
  const save = trpc.backup.saveSettings.useMutation({
    onSuccess: () => { toast.success("تم حفظ إعدادات النسخ التلقائي"); utils.backup.settings.invalidate(); },
    onError: (e) => toast.error(e.message),
  });
  const now = trpc.backup.create.useMutation({
    onSuccess: (d) => { d.warning ? toast.warning(`تمت النسخة ${d.name} مع تنبيه: ${d.warning}`) : toast.success(`تمت النسخة ${d.name} (${d.sizeStr}) وتم التحقق منها`); utils.backup.settings.invalidate(); utils.backup.list.invalidate(); },
    onError: (e) => toast.error(e.message),
  });
  const data = q.data;
  const lastRun = data?.runs.find((r) => r.kind !== "recover");
  const stale = !data?.lastSuccessAt || Date.now() - new Date(data.lastSuccessAt).getTime() > 26 * 3600_000;
  return (
    <div className="space-y-4">
      <div className={`flex items-center gap-2 rounded p-2 text-xs ${stale || (lastRun && !lastRun.ok) ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-800"}`} role="status">
        {stale || (lastRun && !lastRun.ok) ? <AlertTriangle className="w-4 h-4" /> : <CheckCircle className="w-4 h-4" />}
        <span>آخر نسخة ناجحة: {when(data?.lastSuccessAt)}</span>
        {lastRun && !lastRun.ok && <span>— فشلت آخر محاولة: {lastRun.error}</span>}
        <span className="ms-auto">النسخة التلقائية القادمة: {data?.nextAt ? when(data.nextAt) : "متوقفة"}</span>
      </div>

      <Card className="p-4 space-y-3 border-border/50">
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-semibold">النسخ الاحتياطي التلقائي</h4>
          <Button size="sm" className="h-8 text-xs gap-1" disabled={now.isPending} onClick={() => now.mutate({ label: "backup" })}>
            <Download className="w-3 h-3" />{now.isPending ? "جارٍ النسخ..." : "نسخ الآن"}
          </Button>
        </div>
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} /> تفعيل النسخ الاحتياطي التلقائي</label>
        <Field label="التوقيت">
          <select className="h-8 rounded border px-2 text-xs" value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value as Mode })} disabled={!form.enabled}>
            <option value="daily">يوميًا في وقت محدد</option>
            <option value="weekly">أسبوعيًا في يوم ووقت</option>
            <option value="monthly">شهريًا في يوم ووقت</option>
            <option value="hours">كل عدد من الساعات</option>
          </select>
          {form.mode === "weekly" && (
            <select className="h-8 rounded border px-2 text-xs" value={form.weekday} onChange={(e) => setForm({ ...form, weekday: Number(e.target.value) })} disabled={!form.enabled} aria-label="يوم النسخ الأسبوعي">
              {WEEKDAYS.map((d, i) => <option key={i} value={i}>{d}</option>)}
            </select>
          )}
          {form.mode === "monthly" && (
            <select className="h-8 rounded border px-2 text-xs" value={form.monthDay} onChange={(e) => setForm({ ...form, monthDay: Number(e.target.value) })} disabled={!form.enabled} aria-label="يوم النسخ الشهري">
              {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>يوم {d}{d > 28 ? " (أو آخر الشهر)" : ""}</option>)}
            </select>
          )}
          {form.mode !== "hours"
            ? <Input type="time" className="h-8 w-28 text-xs" value={form.dailyTime} onChange={(e) => setForm({ ...form, dailyTime: e.target.value })} disabled={!form.enabled} aria-label="وقت النسخ" />
            : <><Input type="number" min={1} max={24} className="h-8 w-20 text-xs" value={form.everyHours} onChange={(e) => setForm({ ...form, everyHours: Number(e.target.value) })} disabled={!form.enabled} aria-label="عدد الساعات" /> ساعة</>}
        </Field>
        <Field label="عدد النسخ التلقائية المحفوظة">
          <Input type="number" min={1} max={365} className="h-8 w-20 text-xs" value={form.keepCount} onChange={(e) => setForm({ ...form, keepCount: Number(e.target.value) })} />
          <span className="text-muted-foreground">تُحذف الأقدم تلقائيًا؛ النسخ اليدوية لا تُحذف.</span>
        </Field>
        <Field label="مجلد النسخ الاحتياطية">
          <Input dir="ltr" className="h-8 text-xs font-mono" required value={form.mainDir} onChange={(e) => setForm({ ...form, mainDir: e.target.value })} aria-label="مجلد النسخ الاحتياطية" />
          <Button type="button" variant="outline" size="sm" className="h-8 text-xs gap-1 shrink-0" onClick={() => setBrowsing("mainDir")}><FolderOpen className="w-3 h-3" />استعراض…</Button>
        </Field>
        {data && form.mainDir.trim() && form.mainDir.trim() !== data.dir && (
          <p className="text-xs text-amber-700 ms-[10.5rem]">النسخ الجديدة ستُحفظ في المجلد الجديد بعد الحفظ؛ النسخ السابقة تبقى في «{data.dir}».</p>
        )}
        {data?.chosenDir && (
          <p className="text-xs text-muted-foreground ms-[10.5rem]">
            المجلد الافتراضي: <span dir="ltr" className="font-mono">{data.defaultDir}</span>
            <button type="button" className="ms-2 underline" onClick={() => setForm({ ...form, mainDir: data.defaultDir })}>الرجوع إليه</button>
          </p>
        )}
        <Field label="مجلد ثانٍ لنسخة إضافية (اختياري)">
          <Input dir="ltr" className="h-8 text-xs font-mono" placeholder="D:\OneSoftBackups" value={form.secondDir} onChange={(e) => setForm({ ...form, secondDir: e.target.value })} aria-label="مجلد ثانٍ لنسخة إضافية" />
          <Button type="button" variant="outline" size="sm" className="h-8 text-xs gap-1 shrink-0" onClick={() => setBrowsing("secondDir")}><FolderOpen className="w-3 h-3" />استعراض…</Button>
        </Field>
        <p className="text-xs text-muted-foreground">يُفضَّل أن يكون المجلد الثاني على قرص آخر أو جهاز آخر في الشبكة، حتى تبقى النسخ سليمة إن تعطل قرص السيرفر. كل نسخة يُتحقق من قراءتها كاملة بعد إنشائها.</p>
        <div className="flex justify-end">
          <Button size="sm" className="h-8 text-xs" disabled={save.isPending}
            onClick={() => save.mutate({ ...form, secondDir: form.secondDir.trim() || null, mainDir: form.mainDir.trim() || null })}>حفظ</Button>
        </div>
        {browsing && <FolderPicker start={form[browsing] || null} title={browsing === "mainDir" ? "اختيار مجلد النسخ الاحتياطية" : "اختيار المجلد الثاني"}
          onPick={(dir) => { setForm({ ...form, [browsing]: dir }); setBrowsing(null); }} onClose={() => setBrowsing(null)} />}
      </Card>

      <Card className="border-border/50">
        <Table>
          <TableHeader><TableRow>
            <TableHead className="text-xs">الوقت</TableHead><TableHead className="text-xs">النوع</TableHead><TableHead className="text-xs">الملف</TableHead>
            <TableHead className="text-xs">الحجم</TableHead><TableHead className="text-xs">النتيجة</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {!data?.runs.length && <TableRow><TableCell colSpan={5} className="text-center text-xs text-muted-foreground">لا توجد عمليات نسخ بعد</TableCell></TableRow>}
            {data?.runs.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="text-xs">{when(r.startedAt)}</TableCell>
                <TableCell className="text-xs">{KIND[r.kind] ?? r.kind}</TableCell>
                <TableCell className="text-xs font-mono" dir="ltr">{r.fileName ?? "—"}</TableCell>
                <TableCell className="text-xs">{size(r.size)}</TableCell>
                <TableCell className="text-xs">
                  {r.ok ? <span className="text-emerald-700">سليمة{r.copied ? " + المجلد الثاني" : ""}</span> : <span className="text-destructive">{r.error ?? "فشلت"}</span>}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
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
    <Card className="p-6 text-center space-y-2 border-emerald-300">
      <CheckCircle className="w-8 h-8 mx-auto text-emerald-600" />
      <p className="text-sm">تمت الاستعادة في قاعدة جديدة <span className="font-mono">{done}</span>، ويُعاد تشغيل البرنامج عليها الآن.</p>
      <p className="text-xs text-muted-foreground">أعد فتح البرنامج بعد دقيقة. القاعدة السابقة باقية كما هي ولم تُمس.</p>
    </Card>
  );
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground leading-6">
        «استعادة البيانات بمساعدة نسخة احتياطية سليمة»: تُستعاد النسخة المختارة في قاعدة بيانات جديدة ويُتحقق منها، ثم يُعاد تشغيل البرنامج عليها.
        القاعدة الحالية لا تُمس. إن تعذّر فتح البرنامج أصلًا، افتح <span className="font-mono" dir="ltr">http://localhost:3000/recovery</span> من جهاز السيرفر.
      </p>
      <Card className="border-border/50">
        <Table>
          <TableHeader><TableRow>
            <TableHead className="text-xs">النسخة</TableHead><TableHead className="text-xs">التاريخ</TableHead><TableHead className="text-xs">الحجم</TableHead><TableHead className="text-xs">الإجراءات</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {list.isLoading && <TableRow><TableCell colSpan={4} className="text-center text-xs">جارٍ التحميل...</TableCell></TableRow>}
            {list.data?.length === 0 && <TableRow><TableCell colSpan={4} className="text-center text-xs text-muted-foreground">لا توجد نسخ احتياطية</TableCell></TableRow>}
            {list.data?.map((b) => (
              <TableRow key={b.name}>
                <TableCell className="text-xs font-mono" dir="ltr">{b.name}</TableCell>
                <TableCell className="text-xs">{when(b.mtime)}</TableCell>
                <TableCell className="text-xs">{b.sizeStr}</TableCell>
                <TableCell className="text-xs space-x-3 space-x-reverse">
                  <button className="text-primary hover:underline" onClick={() => setPick(b.name)}>تشغيل من هذه النسخة</button>
                  <button className="text-destructive hover:underline" disabled={del.isPending} onClick={() => { if (confirm(`حذف النسخة «${b.name}» نهائيًا؟`)) del.mutate({ name: b.name }); }}>حذف</button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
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
    </div>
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
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">تُؤخذ نسخة احتياطية تلقائيًا قبل كل حذف، ويُسجَّل الحذف نفسه في «سجل الصيانة». سجل إلغاء الترحيل لا يُحذف.</p>
      <Card className="border-border/50">
        <Table>
          <TableHeader><TableRow>
            <TableHead className="text-xs">السجل</TableHead><TableHead className="text-xs">عدد السجلات</TableHead><TableHead className="text-xs">أقدم سجل</TableHead><TableHead className="text-xs">حذف ما قبل تاريخ</TableHead><TableHead className="text-xs"></TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {q.data?.map((l) => (
              <TableRow key={l.key}>
                <TableCell className="text-xs">{l.label}</TableCell>
                <TableCell className="text-xs">{l.count.toLocaleString("en-US")}</TableCell>
                <TableCell className="text-xs">{when(l.oldest)}</TableCell>
                <TableCell><Input type="date" className="h-8 w-36 text-xs" value={before[l.key] ?? ""} onChange={(e) => setBefore({ ...before, [l.key]: e.target.value })} aria-label={`حذف ${l.label} قبل تاريخ`} /></TableCell>
                <TableCell>
                  <Button variant="outline" size="sm" className="h-7 text-xs gap-1 text-destructive" disabled={clear.isPending || !l.count}
                    onClick={() => {
                      const date = before[l.key] || null;
                      if (confirm(date ? `حذف ${l.label} قبل ${date}؟` : `حذف كل ${l.label} (${l.count} سجل)؟`)) clear.mutate({ key: l.key, before: date });
                    }}>
                    <Trash2 className="w-3 h-3" />{before[l.key] ? "حذف ما قبل التاريخ" : "حذف الكل"}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}

function TestTab() {
  const run = trpc.maintenance.integrity.useMutation({ onError: (e) => toast.error(e.message) });
  const results = run.data;
  const failed = results?.filter((c) => !c.ok && !c.warning).length ?? 0;
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <Button size="sm" className="h-8 text-xs gap-1" disabled={run.isPending} onClick={() => run.mutate()}>
          <ShieldCheck className="w-3 h-3" />{run.isPending ? "جارٍ الفحص..." : "بدء الاختبار"}
        </Button>
        {results && <span className={`text-xs ${failed ? "text-destructive" : "text-emerald-700"}`} role="status">{failed ? `${failed} فحص به أخطاء` : "كل الفحوصات سليمة"}</span>}
      </div>
      <p className="text-xs text-muted-foreground">الاختبار للقراءة فقط ولا يغيّر أي بيانات.</p>
      {results?.map((c) => (
        <Card key={c.key} className="p-3 border-border/50">
          <div className="flex items-center gap-2 text-sm">
            {c.ok ? <CheckCircle className="w-4 h-4 text-emerald-600" /> : c.warning ? <AlertTriangle className="w-4 h-4 text-amber-600" /> : <XCircle className="w-4 h-4 text-destructive" />}
            <span className="font-medium">{c.title}</span>
            {!c.ok && <span className="text-xs text-muted-foreground">({c.count})</span>}
          </div>
          <p className="text-xs text-muted-foreground mt-1">{c.note}</p>
          {!c.ok && <ul className="mt-1 text-xs list-disc pe-0 ps-5 space-y-0.5">{c.details.map((d, i) => <li key={i}>{d}</li>)}{c.count > c.details.length && <li>و{c.count - c.details.length} غيرها...</li>}</ul>}
        </Card>
      ))}
    </div>
  );
}

function HistoryTab() {
  const q = trpc.maintenance.history.useQuery();
  return (
    <Card className="border-border/50">
      <div className="flex justify-end p-2"><Button variant="outline" size="sm" className="h-7 text-xs gap-1" onClick={() => q.refetch()}><RefreshCw className="w-3 h-3" />تحديث</Button></div>
      <Table>
        <TableHeader><TableRow>
          <TableHead className="text-xs">الوقت</TableHead><TableHead className="text-xs">العملية</TableHead><TableHead className="text-xs">عدد السجلات</TableHead><TableHead className="text-xs">المستخدم</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {!q.data?.length && <TableRow><TableCell colSpan={4} className="text-center text-xs text-muted-foreground">لا توجد عمليات صيانة بعد</TableCell></TableRow>}
          {q.data?.map((r) => (
            <TableRow key={r.id}>
              <TableCell className="text-xs">{when(r.at)}</TableCell>
              <TableCell className="text-xs">{r.detail}</TableCell>
              <TableCell className="text-xs">{r.rows ?? "—"}</TableCell>
              <TableCell className="text-xs">{r.user ?? "—"}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}

/** The server's own log of today (moved here from the old backup page). */
function RuntimeTab() {
  const q = trpc.backup.getLogs.useQuery({ lines: 300 });
  const lines = q.data?.lines ?? [];
  return (
    <div className="space-y-2">
      <div dir="ltr" className="bg-black/90 text-green-400 font-mono text-xs rounded p-3 h-72 overflow-y-auto">
        {lines.length === 0 ? <span className="text-muted-foreground">لا توجد سجلات اليوم</span>
          : lines.map((line, i) => <div key={i} className={`leading-5 ${line.includes('"ERROR"') ? "text-red-400" : line.includes('"WARN"') ? "text-yellow-400" : ""}`}>{line}</div>)}
      </div>
      <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={() => q.refetch()}><RefreshCw className="w-3 h-3" />تحديث السجلات</Button>
    </div>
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
