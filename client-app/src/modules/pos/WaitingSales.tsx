import { useState } from "react";
import { CloudOff, CloudUpload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { trpc } from "@/shared/lib/trpc";
import { changeSale, dropSale, sendWaiting, useOffline } from "./offline";
import { Box, money, newUuid, Table, when } from "./parts";

/** Shown only when there is something to say: no connection, or sales that wait for it. */
export function ConnectionBadge({ registerId, admin, onPrint }: { registerId: number; admin: boolean; onPrint: (html: string) => void }) {
  const utils = trpc.useUtils(); const { online, waiting } = useOffline(); const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false); const mine = waiting.filter(one => one.registerId === registerId); const refused = mine.filter(one => one.error).length;
  if (online && !mine.length && !open) return null;
  const send = async () => { setBusy(true); mine.forEach(one => changeSale(one.pay.uuid, sale => ({ ...sale, error: undefined }))); const sent = await sendWaiting(utils.client); setBusy(false); if (sent) { toast.success(`تم رفع ${sent} من الفواتير`); void utils.pos.invalidate(); } else toast.error("لم تُرفع أي فاتورة"); };
  return <>
    <button type="button" className={`flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2 text-xs font-semibold ${refused ? "border-red-300 bg-red-100 text-red-900" : "border-amber-300 bg-amber-100 text-amber-900"}`} onClick={() => setOpen(true)}>{online ? <CloudUpload className="h-4 w-4" /> : <CloudOff className="h-4 w-4" />}{online ? "" : "غير متصل"}{mine.length > 0 && <span>{refused ? `${refused} تحتاج إلى مراجعة` : `${mine.length} بانتظار الرفع`}</span>}</button>
    {open && <Box title="البيع دون اتصال" wide onClose={() => setOpen(false)} foot={<Button type="button" disabled={!online || busy || !mine.length} onClick={() => void send()}>{busy ? "جاري الرفع..." : "رفع الآن"}</Button>}>
      <p className="text-sm text-muted-foreground">{online ? "الاتصال متاح. تُرفع الفواتير تلقائيًا." : "يمكنك متابعة البيع نقدًا وبالشبكة. تُحفظ الفواتير على هذا الجهاز، وتُرفع تلقائيًا عند عودة الاتصال. لا تمسح بيانات المتصفح قبل رفعها."}</p>
      <Table empty="لا توجد فواتير بانتظار الرفع" head={["الإيصال", "الوقت", "الأصناف", "الإجمالي", "الحالة", ""]} rows={mine.map(one => [one.receipt, <span dir="ltr">{when(one.at)}</span>, one.pay.lines.map(l => `${l.quantity} ${l.name}`).join("، "), money(one.total), one.error ? <span className="text-destructive">{one.error}</span> : "بانتظار الرفع", <div className="flex gap-1"><Button type="button" size="sm" variant="outline" onClick={() => onPrint(one.html)}>طباعة</Button>
        {one.closedShift && <Button type="button" size="sm" variant="outline" title="يُسجَّل على الوردية المفتوحة الآن، ويُذكر في الفاتورة أنه من وردية سابقة" onClick={() => { if (window.confirm(`الإيصال ${one.receipt} بمبلغ ${money(one.total)} بيع في وردية أُغلقت. هل تريد تسجيله على الوردية المفتوحة الآن كتسوية؟`)) changeSale(one.pay.uuid, sale => ({ ...sale, settle: true, closedShift: false, error: undefined })); }}>تسوية على الوردية الحالية</Button>}
        {one.error && !one.closedShift && <Button type="button" size="sm" variant="outline" title="عندما يكون الطلب الأصلي قد انتهى على جهاز آخر" onClick={() => { if (window.confirm("هل تريد حفظ هذا البيع كفاتورة جديدة منفصلة عن الطلب الأصلي؟")) changeSale(one.pay.uuid, sale => ({ ...sale, error: undefined, pay: { ...sale.pay, uuid: newUuid(), rev: 0, tableId: null } })); }}>حفظ كفاتورة جديدة</Button>}
        {one.error && admin && <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => { if (window.confirm(`هل تريد حذف الإيصال ${one.receipt} بمبلغ ${money(one.total)} نهائيًا؟ لن تُسجل له فاتورة.`)) dropSale(one.pay.uuid); }}>حذف</Button>}</div>])} /></Box>}</>;
}
