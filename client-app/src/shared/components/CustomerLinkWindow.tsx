import { Globe } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { FormSection, FormWindow } from "@/shared/components/FormWindow";
import { trpc } from "@/shared/lib/trpc";

/** The private link a customer opens to see their statement and invoices. */
export default function CustomerLinkWindow({ customer, onClose }: { customer: { id: number; name: string }; onClose: () => void }) {
  const utils = trpc.useUtils();
  const { data, error } = trpc.portal.link.useQuery({ customerId: customer.id }, { staleTime: 0, gcTime: 0 });
  const done = { onSuccess: () => void utils.portal.invalidate(), onError: (e: { message: string }) => { toast.error(e.message); } };
  const make = trpc.portal.makeLink.useMutation(done);
  const close = trpc.portal.closeLink.useMutation(done);
  const url = data?.url;
  const copy = () => void navigator.clipboard.writeText(url!).then(() => toast.success("اتنسخ الرابط"), () => toast.error("انسخه يدوي"));
  return (
    <FormWindow icon={Globe} title={`رابط ${customer.name}`} hint="اللي معاه الرابط يشوف كشف حساب العميل ده وفواتيره بس." saving={make.isPending} disabled={!data} submitLabel={url ? "نسخ الرابط" : "اعمل الرابط"} onClose={onClose} onSubmit={() => (url ? copy() : make.mutate({ customerId: customer.id }))}
      footer={url && <>
        <Button type="button" variant="outline" onClick={() => window.open(url, "_blank", "noopener")}>فتح</Button>
        <Button type="button" variant="outline" disabled={!data.whatsappUrl} onClick={() => window.open(data.whatsappUrl!, "_blank", "noopener")}>إرسال واتساب</Button>
        <Button type="button" variant="outline" disabled={make.isPending} onClick={() => { if (window.confirm("الرابط القديم هيتوقف ويتعمل واحد جديد. تكمل؟")) make.mutate({ customerId: customer.id }); }}>رابط جديد</Button>
        <Button type="button" variant="outline" disabled={close.isPending} onClick={() => { if (window.confirm("إيقاف الرابط؟ العميل مش هيقدر يدخل.")) close.mutate({ customerId: customer.id }); }}>إيقاف</Button>
      </>}>
      <FormSection title="الرابط">
        <div className="col-span-2 space-y-2 text-sm">
          {error ? error.message : !data ? "جاري التحميل..." : url ? <Input readOnly dir="ltr" aria-label="رابط العميل" value={url} onFocus={e => e.target.select()} /> : "العميل ده لسه مالوش رابط."}
          {data && !data.enabled && <p className="text-xs text-destructive">البوابة مقفولة. شغّلها من الإعدادات، بوابة العميل.</p>}
          {data?.enabled && !data.isPublic && <p className="text-xs text-amber-700">الرابط بيفتح من جوه شبكة المكان بس، لحد ما تكتب رابط البوابة من بره في الإعدادات.</p>}
          {data?.needsPhone && <p className="text-xs text-destructive">سجّل جوال العميل في كارته، لأن البوابة بتطلب آخر 4 أرقام منه.</p>}
        </div>
      </FormSection>
    </FormWindow>
  );
}
