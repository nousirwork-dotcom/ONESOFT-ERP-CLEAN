import { useEffect, useState } from "react";
import { Globe, TabletSmartphone } from "lucide-react";
import QRCode from "qrcode";
import { toast } from "sonner";
import { Switch } from "@/core/ui/switch";
import { FormTitle } from "@/shared/components/FormWindow";
import { trpc } from "@/shared/lib/trpc";

/** The firewall command an administrator runs when Windows refused to open the port. */
function Refused({ command }: { command: string }) {
  return <div role="alert" className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"><p>تعذر فتح المنفذ في جدار الحماية تلقائيًا. شغّل هذا الأمر مرة واحدة من موجه الأوامر كمسؤول:</p><code dir="ltr" className="block select-all break-all rounded bg-white p-2 text-left text-xs">{command}</code></div>;
}

function Addresses({ list, empty }: { list: Array<{ name: string; url: string }>; empty: string }) {
  return !list.length ? <p className="text-sm text-muted-foreground">{empty}</p> : <div className="flex flex-wrap gap-6">{list.map(a => <figure key={a.url} className="space-y-2 text-center"><Code url={a.url} /><figcaption className="text-sm"><b dir="ltr" className="select-all">{a.url}</b><br /><span className="text-xs text-muted-foreground">{a.name}</span></figcaption></figure>)}</div>;
}

function Code({ url }: { url: string }) {
  const [src, setSrc] = useState(""); useEffect(() => { void QRCode.toDataURL(url, { width: 220, margin: 1 }).then(setSrc, () => setSrc("")); }, [url]);
  return src ? <img src={src} alt={`رمز QR للعنوان ${url}`} className="h-44 w-44 rounded-lg border bg-white" /> : null;
}

/** Opening the program on a tablet or another computer of the shop. */
export default function LanAccessPage() {
  const utils = trpc.useUtils(); const { data, error } = trpc.lanAccess.get.useQuery(undefined, { staleTime: 0 }); const [refused, setRefused] = useState(false); const [vpnRefused, setVpnRefused] = useState(false);
  const set = trpc.lanAccess.set.useMutation({ onSuccess: ({ firewall }, { allowed }) => { setRefused(allowed && !firewall && !!data?.installed); toast.success(allowed ? "تم السماح بالدخول من أجهزة الشبكة" : "تم إيقاف الدخول من أجهزة الشبكة"); void utils.lanAccess.invalidate(); }, onError: e => toast.error(e.message) });
  const setVpn = trpc.lanAccess.setVpn.useMutation({ onSuccess: ({ firewall }, { allowed }) => { setVpnRefused(allowed && !firewall && !!data?.installed); toast.success(allowed ? "تم السماح بالدخول عبر شبكة VPN" : "تم إيقاف الدخول عبر شبكة VPN"); void utils.lanAccess.invalidate(); }, onError: e => toast.error(e.message) });
  if (!data) return <p dir="rtl" role={error ? "alert" : "status"} className="p-10 text-center">{error?.message ?? "جاري التحميل..."}</p>;
  return (
    <div dir="rtl" className="mx-auto max-w-4xl space-y-4 p-4">
      <section className="space-y-4 rounded-2xl border bg-card p-5"><FormTitle icon={TabletSmartphone} title={<h1 className="text-lg font-semibold">الدخول من الأجهزة الأخرى</h1>} hint="فتح البرنامج من الآيباد أو التابلت أو كمبيوتر آخر على شبكة المحل نفسها." />
        <div className="flex items-center justify-between gap-3 rounded-xl border bg-background p-3"><div><p className="text-sm font-medium">السماح بالدخول من أجهزة الشبكة</p><p className="mt-1 text-xs text-muted-foreground">يفتح منفذ البرنامج في جدار الحماية للشبكة الخاصة فقط. الاتصال داخل الشبكة غير مشفّر، فاستخدمه على شبكة المحل المحمية بكلمة مرور، وليس على شبكة الضيوف.</p></div><Switch aria-label="السماح بالدخول من أجهزة الشبكة" checked={data.allowed} disabled={set.isPending} onCheckedChange={allowed => set.mutate({ allowed })} /></div>
        {!data.installed && <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">هذه نسخة التطوير، وهي غير متاحة للشبكة. يعمل الدخول من الأجهزة الأخرى في النسخة المثبتة.</p>}
        {refused && <Refused command={data.command} />}
      </section>
      {data.allowed && <section className="space-y-4 rounded-2xl border bg-card p-5"><h2 className="font-semibold">عنوان البرنامج</h2>
        <Addresses list={data.addresses} empty="هذا الجهاز غير متصل بشبكة." />
        {data.addresses.length > 1 && <p className="text-xs text-muted-foreground">اختر عنوان الشبكة التي يتصل بها التابلت. ابدأ بالأول.</p>}
        <h2 className="font-semibold">على الآيباد أو الآيفون</h2><ol className="list-inside list-decimal space-y-1 text-sm leading-7"><li>وصّله بشبكة المحل نفسها.</li><li>افتح الكاميرا ووجّهها إلى الرمز، أو اكتب العنوان في متصفح سفاري.</li><li>اضغط زر المشاركة ثم «إضافة إلى الشاشة الرئيسية».</li><li>افتح البرنامج من الأيقونة وسجّل الدخول باسم المستخدم.</li></ol>
        <p className="text-xs text-muted-foreground">إذا لم يفتح العنوان: اجعل نوع الشبكة «خاصة» في إعدادات ويندوز على هذا الجهاز، وثبّت له عنوان IP من الراوتر حتى لا يتغير. تبقى الطباعة على الطابعات المحددة في مركز الطباعة عبر هذا الجهاز ما دام البرنامج مفتوحًا عليه.</p></section>}
      <section className="space-y-4 rounded-2xl border bg-card p-5"><FormTitle icon={Globe} title={<h2 className="text-lg font-semibold">الدخول عن بُعد عبر شبكة VPN</h2>} hint="لجهاز خارج شبكة المحل، في فرع آخر أو في المنزل، عن طريق برنامج Radmin VPN أو Tailscale." />
        <div className="flex items-center justify-between gap-3 rounded-xl border bg-background p-3"><div><p className="text-sm font-medium">السماح بالدخول من أجهزة شبكة VPN</p><p className="mt-1 text-xs text-muted-foreground">يقبل الأجهزة المضافة إلى شبكة VPN الخاصة بك فقط، والاتصال بينها مشفّر عن طريق برنامج VPN نفسه. لا يُفتح البرنامج على الإنترنت.</p></div><Switch aria-label="السماح بالدخول من أجهزة شبكة VPN" checked={data.vpn.allowed} disabled={setVpn.isPending} onCheckedChange={allowed => setVpn.mutate({ allowed })} /></div>
        {vpnRefused && <Refused command={data.vpn.command} />}
        {data.vpn.allowed && <>
          <h3 className="font-semibold">عنوان البرنامج على شبكة VPN</h3>
          <Addresses list={data.vpn.addresses} empty="هذا الجهاز غير متصل بشبكة VPN بعد. ثبّت برنامج VPN عليه وانضم إلى الشبكة، ثم أعد فتح هذه الشاشة." />
          <h3 className="font-semibold">الخطوات</h3><ol className="list-inside list-decimal space-y-1 text-sm leading-7"><li>ثبّت البرنامج نفسه (Radmin VPN أو Tailscale) على هذا الجهاز وعلى الجهاز البعيد.</li><li>أنشئ شبكة على هذا الجهاز بكلمة مرور قوية، وانضم إليها من الجهاز البعيد بالاسم وكلمة المرور.</li><li>افتح على الجهاز البعيد العنوان الظاهر أعلاه في المتصفح، وسجّل الدخول باسم المستخدم.</li></ol>
          <p className="text-xs text-muted-foreground">يجب أن يبقى هذا الجهاز وبرنامج VPN عليه في حالة تشغيل. لا تشارك اسم الشبكة وكلمة مرورها إلا مع من يحق له الدخول، واحذف من الشبكة أي جهاز لم يعد يحتاجها.</p>
        </>}
      </section>
    </div>);
}
