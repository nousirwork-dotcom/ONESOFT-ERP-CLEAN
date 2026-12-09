import { PeriodPresets } from "@/shared/components/PeriodPresets";
import DateSegmentInput from "@/shared/components/DateSegmentInput";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import DocumentPrintWindow from "@/shared/components/DocumentPrintWindow";
import SendDocumentPanel from "@/shared/components/SendDocumentPanel";
import { posTotals } from "@/shared/lib/posSettings";
import { trpc } from "@/shared/lib/trpc";
import { Box, FIELD, money, newUuid, Table, today, when } from "./parts";

const STATES = { paid: "مدفوع", held: "معلق", cancelled: "ملغي" };

/** Orders of every register, or of one session at the till, where goods also come back. */
export function PosOrders({ sessionId, returns }: { sessionId?: number; returns?: boolean }) {
  const utils = trpc.useUtils(); const { data: registers } = trpc.pos.registers.useQuery(undefined, { enabled: !sessionId });
  const [from, setFrom] = useState(today()); const [to, setTo] = useState(today()); const [search, setSearch] = useState(""); const [registerId, setRegister] = useState<number>(); const [state, setState] = useState<keyof typeof STATES>(); const [all, setAll] = useState(false);
  const { data: orders, error } = trpc.pos.orders.useQuery({ sessionId: sessionId && !all ? sessionId : undefined, registerId, state, search, ...(sessionId && !all ? {} : { from, to }) }, { staleTime: 0, placeholderData: old => old });
  const [print, setPrint] = useState<{ id: number; receipt: boolean } | null>(null); const [send, setSend] = useState<number | null>(null); const [back, setBack] = useState<number | null>(null);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2"><Input aria-label="بحث" placeholder="رقم الفاتورة أو العميل" className="h-10 w-56" value={search} onChange={e => setSearch(e.target.value)} />
        {sessionId ? <label className="flex h-10 items-center gap-2 text-sm"><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} />كل الجلسات</label> : <><select aria-label="نقطة البيع" className={`${FIELD} !w-44`} value={registerId ?? ""} onChange={e => setRegister(Number(e.target.value) || undefined)}><option value="">كل نقاط البيع</option>{registers?.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select><select aria-label="الحالة" className={`${FIELD} !w-36`} value={state ?? ""} onChange={e => setState((e.target.value || undefined) as typeof state)}><option value="">كل الحالات</option>{Object.entries(STATES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></>}
        {(!sessionId || all) && <><span role="group" aria-label="من تاريخ" className="inline-block w-40"><DateSegmentInput value={from} onChange={day => day && setFrom(day)} standalone className="h-10 w-full text-xs" /></span><span role="group" aria-label="إلى تاريخ" className="inline-block w-40"><DateSegmentInput value={to} onChange={day => day && setTo(day)} standalone className="h-10 w-full text-xs" /></span><PeriodPresets className="self-center" from={from} to={to} onPick={(a, b) => { setFrom(a); setTo(b); }} /></>}</div>
      {error ? <p role="alert" className="text-sm text-destructive">{error.message}</p> : <Table empty="لا توجد طلبات" head={["الفاتورة", "الوقت", "نقطة البيع", "الكاشير", "العميل", "نوع الطلب", "الحالة", "الإجمالي", ""]} rows={(orders ?? []).map(o => [<span dir="ltr" className="font-semibold">{o.number || "طلب"}</span>, <span dir="ltr">{when(o.at)}</span>, o.register, o.cashier, o.customer, <span title={o.note}>{o.orderType}</span>, o.isReturn ? "مرتجع" : o.state === "paid" && !o.invoiceId ? "فاتورة محذوفة" : STATES[o.state], <b dir="ltr">{money(o.total)}</b>,
        o.invoiceId && <div className="flex gap-1"><Button type="button" size="sm" variant="outline" onClick={() => setPrint({ id: o.invoiceId!, receipt: true })}>إيصال</Button><Button type="button" size="sm" variant="outline" onClick={() => setPrint({ id: o.invoiceId!, receipt: false })}>A4</Button><Button type="button" size="sm" variant="outline" onClick={() => setSend(o.invoiceId)}>إرسال</Button>{returns && !o.isReturn && <Button type="button" size="sm" variant="outline" onClick={() => setBack(o.invoiceId)}>إرجاع</Button>}</div>])} />}
      {print && <DocumentPrintWindow doc={{ kind: "sale", id: print.id, receipt: print.receipt }} onClose={() => setPrint(null)} />}
      {send && <SendDocumentPanel invoiceId={send} onPrint={() => setPrint({ id: send, receipt: false })} onClose={() => setSend(null)} getHtml={async () => (await utils.printLibrary.document.fetch({ kind: "sale", id: send, receipt: false }))?.html ?? null} />}
      {back && sessionId && <Refund sessionId={sessionId} invoiceId={back} onClose={() => setBack(null)} onDone={id => { setBack(null); void utils.pos.invalidate(); setPrint({ id, receipt: true }); }} />}
    </div>);
}

function Refund({ sessionId, invoiceId, onClose, onDone }: { sessionId: number; invoiceId: number; onClose: () => void; onDone: (id: number) => void }) {
  const { data: lines, error } = trpc.pos.returnable.useQuery({ invoiceId }, { staleTime: 0, gcTime: 0, retry: false }); const { data: till } = trpc.pos.till.useQuery({ sessionId }); const [uuid] = useState(newUuid);
  const [asked, setAsked] = useState<Record<number, number>>({}); const [reason, setReason] = useState(""); const [method, setMethod] = useState("CASH"); const refund = trpc.pos.refund.useMutation({ onSuccess: one => { toast.success(`تم حفظ المرتجع ${one.number}`); onDone(one.id); }, onError: e => toast.error(e.message) });
  const chosen = (lines ?? []).filter(l => asked[l.id] > 0).map(l => ({ ...l, quantity: asked[l.id] })); const ready = chosen.length > 0 && reason.trim() && chosen.every(c => c.quantity <= lines!.find(l => l.id === c.id)!.quantity);
  return <Box title="إرجاع أصناف من الفاتورة" wide onClose={onClose} foot={<><Button type="button" disabled={!ready || refund.isPending} onClick={() => refund.mutate({ uuid, sessionId, invoiceId, reason, method, lines: chosen.map(c => ({ id: c.id, quantity: c.quantity })) })}>{refund.isPending ? "جاري الحفظ..." : `إرجاع ${money(posTotals(chosen).total)}`}</Button><Button type="button" variant="outline" onClick={() => setAsked(Object.fromEntries((lines ?? []).map(l => [l.id, l.quantity])))}>إرجاع الكل</Button><Button type="button" variant="outline" onClick={onClose}>إلغاء</Button></>}>
    {error ? <p role="alert" className="text-sm text-destructive">{error.message}</p> : <Table head={["الصنف", "المتبقي", "السعر", "الكمية المرتجعة"]} rows={(lines ?? []).map(l => [l.name, l.quantity, money(l.price), <Input aria-label={`كمية ${l.name}`} type="number" dir="ltr" min={0} max={l.quantity} step="any" disabled={l.quantity <= 0} className="h-9 w-28" value={asked[l.id] ?? ""} onChange={e => setAsked(now => ({ ...now, [l.id]: Math.max(0, e.target.valueAsNumber || 0) }))} />])} />}
    <div className="grid gap-3 sm:grid-cols-2"><label className="space-y-1 text-sm"><span>سبب الإرجاع</span><Input value={reason} maxLength={500} onChange={e => setReason(e.target.value)} /></label><label className="space-y-1 text-sm"><span>طريقة رد المبلغ</span><select className={FIELD} value={method} onChange={e => setMethod(e.target.value)}>{till?.methods.filter(m => m.code !== "ACCOUNT" || lines?.[0]?.customerId).map(m => <option key={m.code} value={m.code}>{m.name}</option>)}</select></label></div>
  </Box>;
}
