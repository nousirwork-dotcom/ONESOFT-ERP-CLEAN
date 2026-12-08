import { useState } from "react";
import { Globe } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { Switch } from "@/core/ui/switch";
import { FormPage, FormSection, ListTable } from "@/shared/components/FormWindow";
import CustomerLinkWindow from "@/shared/components/CustomerLinkWindow";
import { trpc } from "@/shared/lib/trpc";

function SettingsTab() {
  const utils = trpc.useUtils();
  const { data } = trpc.portal.settings.useQuery();
  const [edited, setEdited] = useState<typeof data>();
  const save = trpc.portal.saveSettings.useMutation({ onSuccess: async () => { toast.success("تم حفظ البوابة"); await utils.portal.invalidate(); setEdited(undefined); }, onError: e => toast.error(e.message) });
  if (!data) return <p className="text-sm text-muted-foreground">جاري التحميل...</p>;
  const form = edited ?? data;
  return (
    <FormPage icon={Globe} title="بوابة العميل" hint="صفحة لكل عميل يشوف منها كشف حسابه ويطبع فواتيره، من غير ما يدخل البرنامج." saving={save.isPending} disabled={!edited} onSubmit={() => save.mutate(form)}>
      <FormSection title="التشغيل">
        <label className="flex h-10 cursor-pointer items-center gap-3 text-sm"><Switch checked={form.enabled} onCheckedChange={enabled => setEdited({ ...form, enabled })} />{!form.enabled ? "مقفولة" : edited ? "هتشتغل بعد الحفظ" : data.running ? "شغالة" : "مش قادرة تفتح المنفذ. غيّره واحفظ."}</label>
        <label className="flex cursor-pointer items-center gap-3 text-sm"><Switch checked={form.askPhone} onCheckedChange={askPhone => setEdited({ ...form, askPhone })} />يطلب آخر 4 أرقام من جوال العميل</label>
        <label className="col-span-2 flex cursor-pointer items-center gap-3 text-sm"><Switch checked={form.signed} onCheckedChange={signed => setEdited({ ...form, signed })} />الختم وتوقيع المدير على كشف الحساب PDF</label>
      </FormSection>
      <FormSection title="الوصول من الإنترنت" hint="البوابة على منفذ لوحدها. افتح المنفذ ده بس للإنترنت، وما تفتحش منفذ البرنامج.">
        <label className="space-y-1.5 text-sm"><span>المنفذ</span><Input type="number" required min={1024} max={65535} dir="ltr" value={form.port || ""} onChange={e => setEdited({ ...form, port: Number(e.target.value) })} /></label>
        <label className="space-y-1.5 text-sm"><span>رابط البوابة من بره</span><Input type="url" dir="ltr" placeholder="https://portal.company.com" value={form.publicUrl} onChange={e => setEdited({ ...form, publicUrl: e.target.value })} /></label>
        <p className="col-span-2 text-xs leading-6 text-muted-foreground">من غير رابط، البوابة بتفتح من جوه شبكة المكان بس. عشان العملاء يدخلوا من أي مكان، وصّل دومين بالمنفذ <span dir="ltr" className="font-mono">{form.port}</span> عن طريق Cloudflare Tunnel أو خدمة زيها تدي https، واكتب الرابط هنا.</p>
      </FormSection>
    </FormPage>
  );
}

function CustomersTab() {
  const { data, error } = trpc.portal.customers.useQuery();
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<{ id: number; name: string } | null>(null);
  const shown = data?.filter(c => `${c.name} ${c.phone}`.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <div className="mx-auto max-w-4xl space-y-3">
      <Input className="h-9 w-64 text-sm" aria-label="بحث في العملاء" placeholder="بحث بالاسم أو الجوال" value={search} onChange={e => setSearch(e.target.value)} />
      <ListTable heads={["العميل", "الجوال", "الرابط", "الزيارات", "آخر زيارة", ""]} empty={!shown?.length && (error?.message ?? (data ? "مفيش عملاء" : "جاري التحميل..."))}>
        {shown?.slice(0, 200).map(c => (
          <tr key={c.id} className="border-t"><td className="p-2 font-semibold">{c.name}</td><td className="p-2 font-mono"><span dir="ltr">{c.phone}</span></td><td className={`p-2 font-semibold ${c.hasLink ? "text-emerald-700" : "text-muted-foreground"}`}>{c.hasLink ? "شغال" : "مفيش"}</td><td className="p-2 font-mono">{c.visits || ""}</td><td className="p-2">{c.lastSeen}</td>
            <td className="p-2"><Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setOpen(c)}>{c.hasLink ? "الرابط" : "اعمل رابط"}</Button></td></tr>
        ))}
      </ListTable>
      {(shown?.length ?? 0) > 200 && <p className="text-xs text-muted-foreground">أول 200 عميل. استخدم البحث للباقي.</p>}
      {open && <CustomerLinkWindow customer={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

const TABS = { settings: ["الإعدادات", SettingsTab], customers: ["روابط العملاء", CustomersTab] } as const;
export default function PortalPage() {
  const [tab, setTab] = useState<keyof typeof TABS>("settings");
  const Tab = TABS[tab][1];
  return (
    <div className="space-y-4 p-4" dir="rtl">
      <div role="tablist" className="mx-auto flex max-w-4xl gap-1">{(Object.keys(TABS) as Array<keyof typeof TABS>).map(key => <Button key={key} type="button" role="tab" aria-selected={tab === key} size="sm" variant={tab === key ? "default" : "outline"} className="h-8 text-xs" onClick={() => setTab(key)}>{TABS[key][0]}</Button>)}</div>
      <Tab />
    </div>
  );
}
