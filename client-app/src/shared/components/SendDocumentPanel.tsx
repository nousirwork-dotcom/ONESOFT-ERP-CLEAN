import { useState } from "react";
import { Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { Textarea } from "@/core/ui/textarea";
import { FormSection, FormWindow } from "@/shared/components/FormWindow";
import { CHANNEL_LABELS, STATUS, type ChannelKey } from "@/shared/lib/messaging";
import { trpc, type RouterOutputs } from "@/shared/lib/trpc";

type Props = { invoiceId: number; /** The printed document, or null when it cannot be printed. */ getHtml: () => Promise<string | null>; onPrint: () => void; onClose: () => void };
const ADDRESS: Record<ChannelKey, string> = { whatsapp: "رقم الواتساب", telegram: "رقم محادثة تليجرام", email: "الإيميل" };

/** Sends a saved sales document to its customer, with the PDF itself. */
export default function SendDocumentPanel(props: Props) {
  const { data, error } = trpc.messaging.forDocument.useQuery({ invoiceId: props.invoiceId }, { staleTime: 0, gcTime: 0 });
  if (data) return <SendForm {...props} data={data} />;
  return <FormWindow icon={Send} title="إرسال المستند" saving={false} disabled submitLabel="إرسال" onClose={props.onClose} onSubmit={() => undefined}><p className="text-sm">{error?.message ?? "جاري التحميل..."}</p></FormWindow>;
}

function SendForm({ invoiceId, getHtml, onPrint, onClose, data }: Props & { data: RouterOutputs["messaging"]["forDocument"] }) {
  const utils = trpc.useUtils();
  // Every channel that is on, and one's own WhatsApp when there is no official one.
  const ways = [...data.channels, ...(data.channels.some(c => c.channel === "whatsapp") ? [] : [{ id: null, name: "واتساب", channel: "whatsapp" as const }])];
  const [channelId, setChannelId] = useState<number | null>((ways.find(w => w.channel === data.preferred) ?? ways[0]).id);
  const way = ways.find(w => w.id === channelId) ?? ways[0]; const { channel } = way;
  const [to, setTo] = useState(data.to);
  const [subject, setSubject] = useState(data.title);
  const [body, setBody] = useState(data.body);
  const [withPdf, setWithPdf] = useState(true);
  const [busy, setBusy] = useState(false);
  const send = trpc.messaging.sendDocument.useMutation();
  const byHand = way.id === null;
  const submit = async () => {
    setBusy(true);
    try {
      const html = withPdf && !byHand ? await getHtml() : undefined;
      if (html === null) return;
      const result = await send.mutateAsync({ invoiceId, channel, channelId: way.id, to: to[channel], subject, body, html });
      if (result.url) { window.open(result.url, "_blank"); toast.info("اتفتح واتساب. دوس إرسال هناك."); }
      else if (result.status === "sent") toast.success(`اتبعتت على ${CHANNEL_LABELS[channel]}`);
      else toast.error(result.error ?? "ما اتبعتتش", { description: result.status === "queued" ? "هنحاول تاني لوحدنا كمان شوية." : undefined });
      await utils.messaging.forDocument.invalidate();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "ما اتبعتتش");
    } finally {
      setBusy(false);
    }
  };
  return (
    <FormWindow icon={Send} title={`إرسال ${data.title}`} hint={data.customer} saving={false} disabled={busy} submitLabel={busy ? "جاري الإرسال..." : byHand ? "فتح واتساب" : "إرسال"} onClose={onClose} onSubmit={() => void submit()}
      footer={<Button type="button" variant="outline" onClick={onPrint}>طباعة أو حفظ PDF</Button>}>
      <div role="tablist" className="flex flex-wrap gap-1">{ways.map(w => <Button key={w.id ?? "own"} type="button" role="tab" aria-selected={way === w} size="sm" variant={way === w ? "default" : "outline"} onClick={() => setChannelId(w.id)}>{w.name}</Button>)}</div>
      <FormSection title="الرسالة" hint={byHand ? "واتساب الرسمي مش مفعّل، فالرسالة هتفتح في واتساب بتاعك. لو عايز الملف معاها احفظه PDF وأرفقه هناك." : undefined}>
        <label className="space-y-1.5 text-sm"><span>{ADDRESS[channel]}</span><Input required dir="ltr" type={channel === "email" ? "email" : "text"} value={to[channel]} onChange={e => setTo({ ...to, [channel]: e.target.value })} /></label>
        {channel === "email" && <label className="space-y-1.5 text-sm"><span>العنوان</span><Input required maxLength={200} value={subject} onChange={e => setSubject(e.target.value)} /></label>}
        <label className="col-span-2 space-y-1.5 text-sm"><span>النص</span><Textarea required rows={6} maxLength={3500} value={body} onChange={e => setBody(e.target.value)} /></label>
        {!byHand && <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={withPdf} onChange={e => setWithPdf(e.target.checked)} />مع ملف PDF</label>}
      </FormSection>
      {data.log.length > 0 && (
        <FormSection title="اتبعت قبل كده">
          <ul className="col-span-2 max-h-40 overflow-y-auto text-xs">{data.log.map(m => <li key={m.id} className="flex flex-wrap gap-3 border-b py-1.5 last:border-0"><span className="font-mono">{m.at}</span><span>{CHANNEL_LABELS[m.channel]}</span><span className="font-mono" dir="ltr">{m.contact}</span><span className={`font-semibold ${STATUS[m.status]?.[1] ?? ""}`}>{STATUS[m.status]?.[0] ?? m.status}</span>{m.error && <span className="text-muted-foreground">{m.error}</span>}</li>)}</ul>
        </FormSection>
      )}
    </FormWindow>
  );
}
