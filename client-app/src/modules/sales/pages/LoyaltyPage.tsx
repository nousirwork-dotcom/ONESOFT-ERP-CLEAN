import { useState, type ReactNode } from "react";
import { CreditCard, Plus, Star } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { Input } from "@/core/ui/input";
import DateSegmentInput from "@/shared/components/DateSegmentInput";
import { FormSection, FormWindow, ListTable } from "@/shared/components/FormWindow";
import { trpc } from "@/shared/lib/trpc";

const SELECT = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";
const money = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 2 });
const Field = ({ label, children }: { label: string; children: ReactNode }) => <label className="block space-y-1.5 text-sm"><span>{label}</span>{children}</label>;

function Moves({ of, title, onClose }: { of: { customerId?: number; cardId?: number }; title: string; onClose: () => void }) {
  const { data, error } = trpc.loyalty.moves.useQuery(of, { staleTime: 0 });
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent dir="rtl" className="max-h-[85vh] max-w-2xl overflow-y-auto p-6">
        <DialogHeader><DialogTitle className="text-sm">{title}</DialogTitle></DialogHeader>
        <ListTable heads={["التاريخ", "الحركة", "القيمة", "المستخدم"]} empty={!data?.length && (error?.message ?? (data ? "مفيش حركات" : "جاري التحميل..."))}>
          {data?.map(row => <tr key={row.id} className="border-t"><td className="p-2">{row.at}</td><td className="p-2">{row.reason}{row.waiting && " (بانتظار الاعتماد)"}</td><td className={`p-2 font-mono ${row.amount < 0 ? "text-destructive" : "text-emerald-700"}`} dir="ltr">{money(row.amount)}</td><td className="p-2">{row.user}</td></tr>)}
        </ListTable>
      </DialogContent>
    </Dialog>
  );
}

function PointsTab() {
  const utils = trpc.useUtils();
  const { data, error } = trpc.loyalty.points.useQuery(undefined, { staleTime: 0 });
  const { data: settings } = trpc.loyalty.settings.useQuery();
  const { data: customers = [] } = trpc.customers.list.useQuery();
  const [show, setShow] = useState<{ id: number; name: string } | null>(null);
  const [edit, setEdit] = useState<{ customerId: number; amount: string; reason: string } | null>(null);
  const adjust = trpc.loyalty.adjustPoints.useMutation({ onSuccess: () => { toast.success("تم تعديل النقاط"); void utils.loyalty.invalidate(); setEdit(null); }, onError: e => toast.error(e.message) });
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Button size="sm" variant="outline" className="h-8 gap-1 text-xs" onClick={() => setEdit({ customerId: 0, amount: "", reason: "" })}><Plus className="h-3 w-3" />تعديل نقاط عميل</Button>
        <p className="text-xs text-muted-foreground">{settings?.pointsOn ? `كل ${money(settings.amountPerPoint)} مشتريات بنقطة، والنقطة بـ${money(settings.pointValue)}. بتتحسب لوحدها مع الفاتورة والمرتجع.` : "النقاط مش شغالة. فعّلها من «الإعدادات»."}</p>
      </div>
      <ListTable heads={["العميل", "النقاط", "قيمتها", "كسب من البداية", "آخر حركة", ""]} empty={!data?.length && (error?.message ?? (data ? "مفيش نقاط لسه" : "جاري التحميل..."))}>
        {data?.map(row => <tr key={row.id} className="border-t"><td className="p-2 font-semibold">{row.name}</td><td className="p-2 font-mono">{money(row.points)}</td><td className="p-2 font-mono">{settings ? money(Math.max(0, row.points) * settings.pointValue) : ""}</td><td className="p-2 font-mono">{money(row.earned)}</td><td className="p-2">{row.last}</td><td className="p-2"><Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setShow(row)}>الحركات</Button></td></tr>)}
      </ListTable>
      {show && <Moves of={{ customerId: show.id }} title={`نقاط ${show.name}`} onClose={() => setShow(null)} />}
      {edit && (
        <FormWindow icon={Star} title="تعديل نقاط عميل" hint="للتصحيح أو الهدية. بيتسجل باسمك." saving={adjust.isPending} onClose={() => setEdit(null)} onSubmit={() => adjust.mutate({ ...edit, amount: Math.trunc(Number(edit.amount)) || 0 })}>
          <FormSection title="التعديل">
            <Field label="العميل"><select required className={SELECT} value={edit.customerId || ""} onChange={e => setEdit({ ...edit, customerId: Number(e.target.value) })}><option value="">اختر العميل</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
            <Field label="النقاط (بالسالب للخصم)"><Input required type="number" step={1} dir="ltr" value={edit.amount} onChange={e => setEdit({ ...edit, amount: e.target.value })} /></Field>
            <div className="col-span-2"><Field label="السبب"><Input required maxLength={180} value={edit.reason} onChange={e => setEdit({ ...edit, reason: e.target.value })} /></Field></div>
          </FormSection>
        </FormWindow>
      )}
    </div>
  );
}

type Charge = { cardId?: number; title: string; kind: "gift" | "wallet"; code: string; customerId: number | null; expiresOn: string; amount: string; cashAccountId: number; journalId: number };
function CardsTab() {
  const utils = trpc.useUtils();
  const { data, error } = trpc.loyalty.cards.useQuery(undefined, { staleTime: 0 });
  const { data: settings } = trpc.loyalty.settings.useQuery();
  const { data: customers = [] } = trpc.customers.list.useQuery();
  const { data: accounts = [] } = trpc.accounts.list.useQuery();
  const { data: books = [] } = trpc.documentJournals.list.useQuery({ docType: "receipt_voucher" });
  const [show, setShow] = useState<{ id: number; code: string } | null>(null);
  const [charge, setCharge] = useState<Charge | null>(null);
  const [search, setSearch] = useState("");
  const save = trpc.loyalty.addCharge.useMutation({
    onSuccess: ({ code, voucherNumber, postingError }) => {
      toast.success(`الكارت ${code} اتشحن بسند قبض ${voucherNumber}`, { duration: 15000, description: postingError ? `السند لسه ما اترحّلش: ${postingError}` : undefined });
      void utils.loyalty.invalidate(); setCharge(null);
    },
    onError: e => toast.error(e.message),
  });
  const setActive = trpc.loyalty.setActive.useMutation({ onError: e => toast.error(e.message), onSettled: () => void utils.loyalty.invalidate() });
  const open = (values: Partial<Charge>) => setCharge(c => ({ title: "كارت جديد", kind: "gift", code: "", customerId: null, expiresOn: "", amount: "", cashAccountId: c?.cashAccountId ?? 0, journalId: c?.journalId ?? 0, ...values }));
  const shown = data?.filter(card => `${card.code} ${card.customer ?? ""}`.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" className="h-8 gap-1 text-xs" disabled={!settings?.cardsOn} onClick={() => open({})}><Plus className="h-3 w-3" />كارت هدية</Button>
        <Button size="sm" variant="outline" className="h-8 gap-1 text-xs" disabled={!settings?.cardsOn} onClick={() => open({ kind: "wallet", title: "محفظة عميل جديدة" })}><Plus className="h-3 w-3" />محفظة عميل</Button>
        <Input className="h-8 w-56 text-xs" placeholder="بحث بالكود أو العميل" value={search} onChange={e => setSearch(e.target.value)} />
        <p className="text-xs text-muted-foreground">{settings && !settings.cardsOn ? "الكروت مش شغالة. فعّلها وحدد حسابها من «الإعدادات»." : "كارت الهدية لأي حد معاه الكود. المحفظة لعميل واحد."}</p>
      </div>
      <ListTable heads={["الكود", "النوع", "العميل", "اتشحن", "الرصيد", "ينتهي", "الحالة", ""]} empty={!shown?.length && (error?.message ?? (data ? "مفيش كروت" : "جاري التحميل..."))}>
        {shown?.map(card => (
          <tr key={card.id} className="border-t"><td className="p-2 font-mono font-semibold" dir="ltr">{card.code}</td><td className="p-2">{card.kind === "gift" ? "كارت هدية" : "محفظة"}</td><td className="p-2">{card.customer}</td><td className="p-2 font-mono">{money(card.charged)}</td><td className="p-2 font-mono font-semibold">{money(card.balance)}</td><td className="p-2">{card.expiresOn ?? "مفتوح"}</td>
            <td className={`p-2 font-semibold ${card.isActive ? "text-emerald-700" : "text-muted-foreground"}`}>{card.isActive ? "شغال" : "موقوف"}</td>
            <td className="whitespace-nowrap p-2">
              <Button size="sm" variant="outline" className="ml-1 h-7 text-xs" disabled={!card.isActive || !settings?.cardsOn} onClick={() => open({ cardId: card.id, title: `شحن ${card.code}` })}>شحن</Button>
              <Button size="sm" variant="outline" className="ml-1 h-7 text-xs" onClick={() => setShow(card)}>الحركات</Button>
              <Button size="sm" variant="outline" className="h-7 text-xs" disabled={setActive.isPending} onClick={() => setActive.mutate({ id: card.id, isActive: !card.isActive })}>{card.isActive ? "إيقاف" : "تشغيل"}</Button>
            </td></tr>
        ))}
      </ListTable>
      {show && <Moves of={{ cardId: show.id }} title={`حركات ${show.code}`} onClose={() => setShow(null)} />}
      {charge && (
        <FormWindow icon={CreditCard} title={charge.title} hint="الشحن بيعمل سند قبض: الصندوق مدين، وحساب الكروت دائن. ومش بيتحسب مبيعات غير لما يتصرف." saving={save.isPending} submitLabel="شحن" onClose={() => setCharge(null)}
          onSubmit={() => save.mutate({ cardId: charge.cardId, kind: charge.kind, code: charge.code.trim() || undefined, customerId: charge.customerId, expiresOn: charge.expiresOn || null, amount: Number(charge.amount) || 0, cashAccountId: charge.cashAccountId, journalId: charge.journalId || undefined })}>
          <FormSection title="الشحن">
            {!charge.cardId && <>
              <Field label="الكود"><Input dir="ltr" maxLength={40} placeholder="فاضي = يتعمل لوحده" value={charge.code} onChange={e => setCharge({ ...charge, code: e.target.value })} /></Field>
              <Field label={charge.kind === "wallet" ? "صاحب المحفظة" : "العميل (اختياري)"}><select required={charge.kind === "wallet"} className={SELECT} value={charge.customerId ?? ""} onChange={e => setCharge({ ...charge, customerId: Number(e.target.value) || null })}><option value="">اختر العميل</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
              <Field label="ينتهي في (اختياري)"><DateSegmentInput value={charge.expiresOn} onChange={expiresOn => setCharge({ ...charge, expiresOn })} standalone className="h-10 w-full" /></Field>
            </>}
            <Field label="المبلغ"><Input required type="number" min={0.01} step="any" dir="ltr" value={charge.amount} onChange={e => setCharge({ ...charge, amount: e.target.value })} /></Field>
            <Field label="اتقبض في حساب"><select required className={SELECT} value={charge.cashAccountId || ""} onChange={e => setCharge({ ...charge, cashAccountId: Number(e.target.value) })}><option value="">اختر الصندوق أو البنك</option>{accounts.filter(a => a.allowPosting && !a.isParent && a.id !== settings?.cardAccountId).map(a => <option key={a.id} value={a.id}>{a.code} - {a.name}</option>)}</select></Field>
            {books.length > 0 && <Field label="دفتر سند القبض"><select className={SELECT} value={charge.journalId || ""} onChange={e => setCharge({ ...charge, journalId: Number(e.target.value) })}><option value="">ترقيم عام</option>{books.map(b => <option key={b.id} value={b.id}>{b.code} {b.name}</option>)}</select></Field>}
          </FormSection>
        </FormWindow>
      )}
    </div>
  );
}

function SettingsTab() {
  const utils = trpc.useUtils();
  const { data } = trpc.loyalty.settings.useQuery();
  const { data: accounts = [] } = trpc.accounts.list.useQuery();
  const [edited, setEdited] = useState<typeof data | null>(null);
  const save = trpc.loyalty.saveSettings.useMutation({ onSuccess: async () => { toast.success("تم الحفظ"); await Promise.all([utils.loyalty.invalidate(), utils.paymentMethods.invalidate()]); setEdited(null); }, onError: e => toast.error(e.message) });
  if (!data) return <p className="text-xs text-muted-foreground">جاري التحميل...</p>;
  const form = edited ?? data;
  const number = (key: "amountPerPoint" | "pointValue" | "minPoints", label: string) => <Field label={label}><Input type="number" min={0} step="any" dir="ltr" value={form[key] || ""} onChange={e => setEdited({ ...form, [key]: Number(e.target.value) || 0 })} /></Field>;
  return (
    <form className="max-w-2xl space-y-4" onSubmit={e => { e.preventDefault(); save.mutate(form); }}>
      <FormSection title="نقاط الولاء" hint="العميل بيكسب على اللي دفعه قبل الضريبة، والمرتجع بينقص نقاطه. والاستبدال بينزل كخصم في الفاتورة.">
        <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={form.pointsOn} onChange={e => setEdited({ ...form, pointsOn: e.target.checked })} />تشغيل النقاط</label>
        {number("amountPerPoint", "نقطة لكل مشتريات بـ")}{number("pointValue", "قيمة النقطة عند الاستبدال")}{number("minPoints", "أقل عدد نقاط للاستبدال")}
      </FormSection>
      <FormSection title="كروت الهدايا والمحفظة" hint="بتظهر كوسيلة دفع في شاشة الدفع. حسابها من الالتزامات (مبالغ للعملاء)، ولا يتغير بعد أول شحن.">
        <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={form.cardsOn} onChange={e => setEdited({ ...form, cardsOn: e.target.checked })} />تشغيل الكروت</label>
        <div className="col-span-2"><Field label="حساب الكروت"><select className={SELECT} value={form.cardAccountId ?? ""} onChange={e => setEdited({ ...form, cardAccountId: Number(e.target.value) || null })}><option value="">اختر الحساب</option>{accounts.filter(a => a.allowPosting && !a.isParent).map(a => <option key={a.id} value={a.id}>{a.code} - {a.name}</option>)}</select></Field></div>
      </FormSection>
      <Button type="submit" disabled={!edited || save.isPending}>{save.isPending ? "جاري الحفظ..." : "حفظ"}</Button>
    </form>
  );
}

const TABS = { points: ["نقاط الولاء", PointsTab], cards: ["كروت الهدايا والمحفظة", CardsTab], settings: ["الإعدادات", SettingsTab] } as const;
export default function LoyaltyPage() {
  const [tab, setTab] = useState<keyof typeof TABS>("points");
  const Tab = TABS[tab][1];
  return (
    <div className="space-y-3 p-3" dir="rtl">
      <div role="tablist" className="flex flex-wrap gap-1">
        {(Object.keys(TABS) as Array<keyof typeof TABS>).map(key => <Button key={key} role="tab" aria-selected={tab === key} size="sm" variant={tab === key ? "default" : "outline"} className="h-8 text-xs" onClick={() => setTab(key)}>{TABS[key][0]}</Button>)}
      </div>
      <Tab />
    </div>
  );
}
