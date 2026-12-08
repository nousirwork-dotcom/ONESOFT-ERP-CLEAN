import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { useTabManager } from "@/core/contexts/TabManagerContext";
import { APP_GROUPS, APPS, type AppInfo } from "@/shared/lib/apps";
import { iconForPath } from "@/shared/lib/navRegistry";
import { trpc } from "@/shared/lib/trpc";

const nameOf = (id: string) => APPS.find(app => app.id === id)?.name ?? id;
/** Every app: those of the license to show or hide, and the others to ask for. */
export default function AppsPage() {
  const utils = trpc.useUtils(); const { openTab } = useTabManager(); const { data, error } = trpc.apps.list.useQuery(undefined, { staleTime: 0 }); const [search, setSearch] = useState("");
  const show = trpc.apps.setShown.useMutation({ onSuccess: async (_r, { id, shown }) => { toast.success(`${shown ? "تم إظهار" : "تم إخفاء"} ${nameOf(id)}`); await Promise.all([utils.apps.invalidate(), utils.auth.me.invalidate()]); }, onError: e => toast.error(e.message) });
  const draft = trpc.supportTickets.createDraft.useMutation(); const submit = trpc.supportTickets.submitTicket.useMutation(); const busy = show.isPending || draft.isPending || submit.isPending;
  const ask = async (app: AppInfo) => { if (!window.confirm(`هل تريد إرسال طلب تطبيق «${app.name}» إلى الدعم؟`)) return; try { const made = await draft.mutateAsync({ subject: `طلب تطبيق ${app.name}`, description: `نرغب في إضافة تطبيق «${app.name}» إلى الترخيص.`, category: "billing" }); await submit.mutateAsync({ ticketId: made.id }); toast.success("تم تسجيل الطلب. تجده في طلبات الدعم الفني."); } catch (e) { toast.error((e as Error).message); } };
  const words = search.trim(); const list = APPS.filter(app => !words || app.name.includes(words) || app.help.includes(words));
  return <div dir="rtl" className="mx-auto max-w-7xl space-y-6 p-5"><div className="flex flex-wrap items-center gap-3"><div className="ml-auto"><h1 className="text-xl font-semibold">التطبيقات</h1><p className="text-sm text-muted-foreground">أظهر ما تحتاجه شركتك. إخفاء التطبيق لا يحذف بياناته.</p></div><Input aria-label="بحث في التطبيقات" placeholder="بحث" className="h-10 w-60" value={search} onChange={e => setSearch(e.target.value)} /></div>
    {error && <p role="alert" className="text-destructive">{error.message}</p>}{!list.length && <p className="p-10 text-center text-muted-foreground">لا توجد نتائج</p>}
    {data && (Object.keys(APP_GROUPS) as Array<AppInfo["group"]>).map(group => { const here = list.filter(app => app.group === group); return here.length > 0 && <section key={group}><h2 className="mb-3 text-base font-semibold">{APP_GROUPS[group]}</h2><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{here.map(app => {
      const now = data.find(one => one.id === app.id)!; const Icon = iconForPath(app.paths[0]); const missing = app.needs?.filter(id => !data.find(one => one.id === id)?.open) ?? []; const state = app.soon ? "قريبًا" : !now.licensed ? "غير مشمول في الترخيص" : now.hidden ? "مخفي" : now.open ? "مفعّل" : `يحتاج إلى ${missing.map(nameOf).join(" و")}`;
      return <article key={app.id} className={`flex flex-col gap-3 rounded-2xl border bg-card p-5 ${now.open ? "" : "opacity-80"}`}><div className="flex items-center gap-3"><span className="rounded-xl bg-primary/10 p-3 text-primary"><Icon className="h-6 w-6" /></span><div><h3 className="font-semibold">{app.name}</h3><p className={`text-xs ${now.open ? "text-green-700" : "text-muted-foreground"}`}>{state}</p></div></div><p className="flex-1 text-sm text-muted-foreground">{app.help}</p>
        <div className="flex gap-2">{!now.licensed ? <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void ask(app)}>طلب التطبيق</Button> : <>{now.open && <Button type="button" size="sm" onClick={() => openTab(app.paths[0], app.name, Icon)}>فتح</Button>}<Button type="button" size="sm" variant={now.hidden ? "default" : "outline"} disabled={busy} onClick={() => show.mutate({ id: app.id, shown: now.hidden })}>{now.hidden ? "إظهار" : "إخفاء"}</Button></>}</div></article>; })}</div></section>; })}
  </div>;
}
