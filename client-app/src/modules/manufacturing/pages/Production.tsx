import { useMemo, useState } from "react";
import { ClipboardList, Factory, Plus, Trash2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import DateSegmentInput from "@/shared/components/DateSegmentInput";
import { FormSection, FormWindow, ListTable } from "@/shared/components/FormWindow";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { forDocuments } from "@/shared/lib/documentProducts";
import { trpc } from "@/shared/lib/trpc";
import DocumentsBrowser, { type BrowserRow } from "@/shared/components/DocumentsBrowser";

const today = () => new Date().toISOString().slice(0, 10);
const num = (value: number | null | undefined, digits = 2) => (value == null ? "—" : Number(value).toLocaleString("en-US", { maximumFractionDigits: digits }));
type Product = { id: number; name: string; code?: string | null; barcode?: string | null; itemType?: string | null; unit?: string | null };

/** Finds a product by name, code or barcode as it is typed, and hands back the one chosen. */
function ProductSearch({ label, products, onPick, exclude = [] }: { label: string; products: Product[]; onPick: (product: Product) => void; exclude?: number[] }) {
  const [text, setText] = useState("");
  const found = text.trim() ? products.filter(p => !exclude.includes(p.id) && [p.name, p.code ?? "", p.barcode ?? ""].some(x => String(x).toLowerCase().includes(text.trim().toLowerCase()))).slice(0, 12) : [];
  return <div className="relative">
    <Input aria-label={label} placeholder={`${label}: ابحث بالاسم أو الكود`} value={text} onChange={e => setText(e.target.value)}
      onKeyDown={e => { if (e.key === "Enter" && found[0]) { e.preventDefault(); onPick(found[0]); setText(""); } }} />
    {found.length > 0 && <div role="listbox" aria-label={label} className="absolute inset-x-0 top-full z-20 mt-1 max-h-72 overflow-auto rounded-md border bg-card shadow-lg">
      {found.map(p => <button key={p.id} type="button" role="option" aria-selected={false} className="flex w-full justify-between gap-3 px-3 py-2 text-right text-sm hover:bg-muted" onClick={() => { onPick(p); setText(""); }}>
        <span>{p.name}</span><span className="text-xs text-muted-foreground" dir="ltr">{p.code}</span></button>)}
    </div>}
  </div>;
}

type BomLine = { componentId: number; name: string; unit?: string | null; quantity: number; wastePercent: number; cost?: number | null };

/**
 * «بطاقة المكونات» on the product card: what one batch takes. A kit («تجميع») takes them from stock when it is sold;
 * a made product («صنف مصنوع») when a production order issues them.
 */
export function BomEditor({ productId, itemType }: { productId: number; itemType?: string }) {
  const utils = trpc.useUtils();
  const { data } = trpc.manufacturing.bom.useQuery({ productId });
  const { data: products = [] } = trpc.products.list.useQuery(undefined, { select: forDocuments });
  const [draft, setDraft] = useState<{ output: number; lines: BomLine[] } | null>(null);
  const shown = draft ?? (data ? { output: data.outputQuantity, lines: data.lines.map(l => ({ componentId: l.componentId, name: l.name, unit: l.unit, quantity: l.quantity, wastePercent: l.wastePercent, cost: l.cost })) } : null);
  const save = trpc.manufacturing.saveBom.useMutation({
    onSuccess: async () => { toast.success("تم حفظ بطاقة المكونات"); setDraft(null); await utils.manufacturing.bom.invalidate({ productId }); void utils.manufacturing.boms.invalidate(); },
    onError: e => toast.error(e.message),
  });
  if (!shown) return <p className="p-3 text-xs text-muted-foreground">جارٍ التحميل…</p>;
  const edit = (next: Partial<{ output: number; lines: BomLine[] }>) => setDraft({ ...shown, ...next });
  const patch = (index: number, change: Partial<BomLine>) => edit({ lines: shown.lines.map((l, i) => (i === index ? { ...l, ...change } : l)) });
  const costKnown = shown.lines.every(l => l.cost != null);
  const unitCost = costKnown && shown.output > 0 ? shown.lines.reduce((sum, l) => sum + l.quantity * (1 + l.wastePercent / 100) * (l.cost ?? 0), 0) / shown.output : null;
  const forKit = itemType === "تجميع";
  return <section aria-label="بطاقة المكونات" className="space-y-3 rounded border border-slate-200 p-3 text-xs dark:border-slate-700">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h3 className="text-sm font-semibold">بطاقة المكونات</h3>
        <p className="text-muted-foreground">{forKit ? "صنف تجميع: مع كل بيع تُخصم هذه المكونات من المخزن، والصنف نفسه بلا رصيد." : "ما تأخذه الدفعة من الخامات. أمر التصنيع يملأ مكوناته منها مضروبة في الكمية."}</p></div>
      <label className="flex items-center gap-2">الدفعة تُنتج
        <Input aria-label="كمية الدفعة" type="number" min={0.0001} step="any" dir="ltr" className="h-8 w-24" value={shown.output} onChange={e => edit({ output: Number(e.target.value) })} />وحدة</label>
    </div>
    <ListTable heads={["المكوّن", "الكمية", "الوحدة", "الهالك %", "متوسط تكلفته في المخزون", ""]} empty={!shown.lines.length && "لا مكونات بعد: ابحث عن صنف وأضفه."}>
      {shown.lines.map((l, i) => <tr key={l.componentId}>
        <td className="p-2">{l.name}</td>
        <td className="p-1"><Input aria-label={`كمية ${l.name}`} type="number" min={0.0001} step="any" dir="ltr" className="h-7 w-24" value={l.quantity} onChange={e => patch(i, { quantity: Number(e.target.value) })} /></td>
        <td className="p-2 text-muted-foreground">{l.unit}</td>
        <td className="p-1"><Input aria-label={`هالك ${l.name}`} type="number" min={0} step="any" dir="ltr" className="h-7 w-20" value={l.wastePercent} onChange={e => patch(i, { wastePercent: Number(e.target.value) })} /></td>
        <td className="p-2" dir="ltr">{num(l.cost, 4)}</td>
        <td className="p-1"><Button type="button" size="icon" variant="ghost" aria-label={`حذف ${l.name}`} onClick={() => edit({ lines: shown.lines.filter((_, k) => k !== i) })}><Trash2 className="h-4 w-4" /></Button></td>
      </tr>)}
    </ListTable>
    <ProductSearch label="إضافة مكوّن" products={(products as Product[]).filter(p => p.itemType !== "service")} exclude={[productId, ...shown.lines.map(l => l.componentId)]}
      onPick={p => edit({ lines: [...shown.lines, { componentId: p.id, name: p.name, unit: p.unit, quantity: 1, wastePercent: 0, cost: null }] })} />
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="font-semibold">تكلفة الوحدة المتوقعة بأسعار المخزون الآن: <span dir="ltr">{unitCost == null ? "تظهر بعد الحفظ" : num(unitCost, 4)}</span> <span className="font-normal text-muted-foreground">(التكلفة الفعلية تُحسب عند الصرف في أمر التصنيع)</span></span>
      <div className="flex gap-2">
        {draft && <Button type="button" variant="outline" onClick={() => setDraft(null)}>تراجع</Button>}
        <Button type="button" disabled={!draft || save.isPending || !(shown.output > 0) || shown.lines.some(l => !(l.quantity > 0))}
          onClick={() => save.mutate({ productId, outputQuantity: shown.output, lines: shown.lines.map(l => ({ componentId: l.componentId, quantity: l.quantity, wastePercent: l.wastePercent || 0 })) })}>حفظ المكونات</Button>
      </div>
    </div>
  </section>;
}

/** «قوائم المكونات»: every product that has a card, to open it. */
export function BomList() {
  const { data = [] } = trpc.manufacturing.boms.useQuery();
  const { data: products = [] } = trpc.products.list.useQuery(undefined, { select: forDocuments });
  const [open, setOpen] = useState<{ id: number; name: string; itemType?: string } | null>(null);
  const kind = (type?: string | null) => (type === "kit" ? "تجميع" : type === "service" ? "خدمة" : "صنف مصنوع");
  return <div className="mx-auto max-w-5xl space-y-4" dir="rtl">
    <div><h2 className="text-lg font-semibold">بطاقات المكونات</h2><p className="text-sm text-muted-foreground">مكونات كل صنف مصنوع أو صنف تجميع. البطاقة تُعدّل أيضًا من كارت الصنف.</p></div>
    <div className="max-w-md"><ProductSearch label="بطاقة لصنف" products={(products as Product[]).filter(p => p.itemType !== "service")} onPick={p => setOpen({ id: p.id, name: p.name, itemType: kind(p.itemType) })} /></div>
    <ListTable heads={["الصنف", "النوع", "الدفعة", "المكونات"]} empty={!data.length && "لا توجد بطاقات بعد. ابحث عن صنف لتنشئ بطاقته."}>
      {data.map(b => <tr key={b.productId} className="cursor-pointer hover:bg-muted/50" tabIndex={0} onClick={() => setOpen({ id: b.productId, name: b.name, itemType: kind(b.itemType) })}
        onKeyDown={e => { if (e.key === "Enter") setOpen({ id: b.productId, name: b.name, itemType: kind(b.itemType) }); }}>
        <td className="p-2 font-semibold">{b.name}</td><td className="p-2">{kind(b.itemType)}</td><td className="p-2" dir="ltr">{num(Number(b.outputQuantity), 4)}</td><td className="p-2 text-muted-foreground">{b.parts ?? "—"}</td>
      </tr>)}
    </ListTable>
    {open && <FormWindow wide icon={Factory} title={`مكونات ${open.name}`} saving={false} submitLabel="إغلاق" onClose={() => setOpen(null)} onSubmit={() => setOpen(null)}>
      <BomEditor productId={open.id} itemType={open.itemType} />
    </FormWindow>}
  </div>;
}

const STATUS: Record<string, string> = { open: "مفتوح", done: "منتهي", cancelled: "ملغى" };

/** «أوامر التصنيع»: the list, a new order, and each order's window. */
export function ProductionOrders({ startNew = false }: { startNew?: boolean }) {
  // In the documents list of every module: a tab for each state, «إضافة», a double click to open one.
  const [status, setStatus] = useState<"open" | "done" | "cancelled">("open");
  const all = trpc.manufacturing.orders.useQuery({ status: "all" });
  const data = ((all.data ?? []) as any[]).filter(o => o.status === status);
  const [opened, setOpened] = useState<number | null>(null);
  const [creating, setCreating] = useState(startNew);
  const ids = useMemo(() => data.map(o => Number(o.id)), [data]);
  const [range, setRange] = useState(() => { const now = new Date(); return { from: new Date(now.getFullYear(), now.getMonth(), 1).toLocaleDateString("en-CA"), to: now.toLocaleDateString("en-CA") }; });
  const rows: BrowserRow[] = ((all.data ?? []) as any[])
    .filter(o => { const day = String(o.order_date).slice(0, 10); return day >= range.from && day <= range.to; })
    .map(o => ({
      id: Number(o.id), type: o.status, number: o.order_number, date: String(o.order_date).slice(0, 10),
      party: `${o.product} — ${num(Number(o.quantity), 4)} (مستلم ${num(Number(o.received_quantity), 4)})${o.customer ? ` — ${o.customer}` : ""}`,
      status: o.status === "done" ? "posted" : o.status === "cancelled" ? "cancelled" : "saved", statusText: STATUS[o.status] ?? o.status,
    }));
  return <div className="h-full" dir="rtl">
    <DocumentsBrowser title="أوامر التصنيع" icon={Factory} partyLabel="الصنف والكمية" initialTab={status} onTabChange={t => setStatus(t as typeof status)}
      tabs={[{ id: "open", label: "الأوامر المفتوحة", addLabel: "أمر تصنيع جديد", color: "#0369A1" }, { id: "done", label: "الأوامر المنتهية", addLabel: "أمر تصنيع جديد", color: "#047857" }, { id: "cancelled", label: "الأوامر الملغاة", addLabel: "أمر تصنيع جديد", color: "#B91C1C" }]}
      rows={rows} loading={all.isLoading} onRefresh={() => void all.refetch()} showMoney={false}
      onAdd={() => setCreating(true)} onOpen={row => setOpened(row.id)} range={range} onRange={setRange} />
    {creating && <NewOrderWindow onClose={() => setCreating(false)} onCreated={id => { setCreating(false); setOpened(id); void all.refetch(); }} />}
    {opened != null && <OrderWindow id={opened} records={{ ids, current: opened, onOpen: setOpened }} onClose={() => { setOpened(null); void all.refetch(); }} />}
  </div>;
}

function NewOrderWindow({ onClose, onCreated }: { onClose: () => void; onCreated: (id: number) => void }) {
  const utils = trpc.useUtils();
  const { data: products = [] } = trpc.products.list.useQuery(undefined, { select: forDocuments });
  const { data: stores = [] } = trpc.warehouses.list.useQuery();
  const { data: customers = [] } = trpc.customers.list.useQuery();
  const [form, setForm] = useState({ orderDate: today(), productId: 0, productName: "", quantity: 1, materialWarehouseId: 0, outputWarehouseId: 0, customerId: 0, notes: "", byHand: false });
  const [lines, setLines] = useState<Array<{ componentId: number; name: string; quantity: number }>>([]);
  const create = trpc.manufacturing.createOrder.useMutation({
    onSuccess: async r => { toast.success(`تم إنشاء أمر التصنيع ${r.orderNumber}`); await utils.manufacturing.orders.invalidate(); onCreated(r.id); },
    onError: e => toast.error(e.message),
  });
  const store = (key: "materialWarehouseId" | "outputWarehouseId", label: string) => <label className="space-y-1 text-sm"><span>{label}</span>
    <select required aria-label={label} className="h-9 w-full rounded border px-2" value={form[key] || ""} onChange={e => { const id = Number(e.target.value); setForm({ ...form, [key]: id, ...(key === "materialWarehouseId" && !form.outputWarehouseId ? { outputWarehouseId: id } : {}) }); }}>
      <option value="">— اختر —</option>{(stores as any[]).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>;
  return <FormWindow wide icon={ClipboardList} title="أمر تصنيع جديد" hint="المكونات تُملأ من بطاقة مكونات الصنف مضروبة في الكمية، أو تكتبها بنفسك بالكميات الفعلية. الترقيم والقيود من دفتر أوامر التصنيع لفرع مخزن الخامات." saving={create.isPending} onClose={onClose}
    onSubmit={() => {
      if (!form.productId) return void toast.error("اختر الصنف المُصنَّع");
      if (form.byHand && !lines.length) return void toast.error("أضف مكوّنًا واحدًا على الأقل، أو ألغِ «مكونات بالكميات الفعلية»");
      create.mutate({ orderDate: form.orderDate, productId: form.productId, quantity: form.quantity, materialWarehouseId: form.materialWarehouseId, outputWarehouseId: form.outputWarehouseId || form.materialWarehouseId,
        customerId: form.customerId || undefined, notes: form.notes || undefined, lines: form.byHand ? lines.map(l => ({ componentId: l.componentId, quantity: l.quantity })) : undefined });
    }}>
    <FormSection title="الأمر">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1 text-sm"><span>الصنف المُصنَّع</span>{form.productId ? <div className="flex items-center justify-between rounded border px-3 py-2"><b>{form.productName}</b><Button type="button" size="sm" variant="ghost" onClick={() => setForm({ ...form, productId: 0, productName: "" })}>تغيير</Button></div>
          : <ProductSearch label="الصنف المُصنَّع" products={(products as Product[]).filter(p => !p.itemType || p.itemType === "stock")} onPick={p => setForm({ ...form, productId: p.id, productName: p.name })} />}</div>
        <label className="space-y-1 text-sm"><span>الكمية المطلوبة</span><Input required aria-label="الكمية المطلوبة" type="number" min={0.0001} step="any" dir="ltr" value={form.quantity} onChange={e => setForm({ ...form, quantity: Number(e.target.value) })} /></label>
        {store("materialWarehouseId", "مخزن الخامات")}{store("outputWarehouseId", "مخزن استلام الإنتاج")}
        <label className="space-y-1 text-sm"><span>التاريخ</span><DateSegmentInput value={form.orderDate} onChange={orderDate => setForm({ ...form, orderDate })} standalone className="!h-9 w-full" /></label>
        <label className="space-y-1 text-sm"><span>العميل (لأمر شغل لعميل)</span><select aria-label="العميل" className="h-9 w-full rounded border px-2" value={form.customerId || ""} onChange={e => setForm({ ...form, customerId: Number(e.target.value) })}>
          <option value="">— بدون —</option>{(customers as any[]).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className="space-y-1 text-sm sm:col-span-2"><span>ملاحظات</span><Input aria-label="ملاحظات" value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} /></label>
      </div>
    </FormSection>
    <FormSection title="المكونات">
      <label className="mb-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={form.byHand} onChange={e => setForm({ ...form, byHand: e.target.checked })} />مكونات بالكميات الفعلية (بدون بطاقة المكونات)</label>
      {form.byHand && <div className="space-y-2">
        <ListTable heads={["المكوّن", "الكمية", ""]} empty={!lines.length && "أضف ما دخل في التصنيع."}>
          {lines.map((l, i) => <tr key={l.componentId}><td className="p-2">{l.name}</td>
            <td className="p-1"><Input aria-label={`كمية ${l.name}`} type="number" min={0.0001} step="any" dir="ltr" className="h-7 w-28" value={l.quantity} onChange={e => setLines(lines.map((x, k) => (k === i ? { ...x, quantity: Number(e.target.value) } : x)))} /></td>
            <td className="p-1"><Button type="button" size="icon" variant="ghost" aria-label={`حذف ${l.name}`} onClick={() => setLines(lines.filter((_, k) => k !== i))}><Trash2 className="h-4 w-4" /></Button></td></tr>)}
        </ListTable>
        <ProductSearch label="إضافة مكوّن" products={(products as Product[]).filter(p => !p.itemType || p.itemType === "stock")} exclude={[form.productId, ...lines.map(l => l.componentId)]} onPick={p => setLines([...lines, { componentId: p.id, name: p.name, quantity: 1 }])} />
      </div>}
    </FormSection>
  </FormWindow>;
}

function OrderWindow({ id, records, onClose }: { id: number; records: { ids: number[]; current: number; onOpen: (id: number) => void }; onClose: () => void }) {
  const utils = trpc.useUtils();
  const { data: order } = trpc.manufacturing.order.useQuery({ id });
  const [date, setDate] = useState(today());
  const [issue, setIssue] = useState<Record<number, string>>({});
  const [receive, setReceive] = useState("");
  const refresh = async () => { await utils.manufacturing.order.invalidate({ id }); await utils.manufacturing.orders.invalidate(); };
  const after = (message: string) => ({ onSuccess: async (r: any) => { toast.success(r?.number ? `${message} ${r.number}` : message); setIssue({}); setReceive(""); await refresh(); }, onError: (e: { message: string }) => toast.error(e.message) });
  const doIssue = trpc.manufacturing.issue.useMutation(after("تم صرف الخامات"));
  const doReceive = trpc.manufacturing.receive.useMutation(after("تم استلام الإنتاج"));
  const undo = trpc.manufacturing.undoLast.useMutation(after("تم إلغاء آخر حركة"));
  const status = trpc.manufacturing.setStatus.useMutation(after("تم تحديث حالة الأمر"));
  const busy = doIssue.isPending || doReceive.isPending || undo.isPending || status.isPending;
  const [related, setRelated] = useState(false);
  if (!order) return null;
  const posted = "حركات الأمر تُرحَّل عند تنفيذها";
  const tools = [
    { id: "reverse", label: "إلغاء آخر حركة", enabled: order.status === "open" && order.steps.length > 0, disabledReason: order.steps.length ? "الأمر ليس مفتوحًا" : "لا حركات على الأمر",
      onClick: () => { if (window.confirm("إلغاء آخر حركة على الأمر مع قيدها؟")) undo.mutate({ orderId: id }); } },
    { id: "post", label: "ترحيل المستند", enabled: false, disabledReason: posted },
    { id: "unpost", label: "إلغاء ترحيل المستند", enabled: false, disabledReason: "استخدم «إلغاء آخر حركة»" },
    { id: "related", label: "مستندات مرتبطة", separatorBefore: true, enabled: order.steps.length > 0, disabledReason: "لا حركات على الأمر بعد",
      badge: order.steps.length ? <span className="rounded bg-muted px-1.5 text-xs">{order.steps.length}</span> : undefined, onClick: () => setRelated(true) },
    { id: "attachments", label: "إرفاق المستندات", enabled: false, disabledReason: "المرفقات لم تُفعَّل بعد في البرنامج" },
  ];
  const open = order.status === "open";
  const left = (l: { plannedQuantity: number; issuedQuantity: number }) => Math.max(l.plannedQuantity - l.issuedQuantity, 0);
  const toMake = Math.max(order.quantity - order.receivedQuantity, 0);
  return <FormWindow wide icon={Factory} title={`أمر التصنيع ${order.orderNumber}`} hint={`${order.product?.name ?? ""} — ${num(order.quantity, 4)} ${order.product?.unit ?? ""} — ${STATUS[order.status] ?? order.status}`}
    saving={busy} submitLabel="إغلاق" records={records} tools={tools} onClose={onClose} onSubmit={onClose}>
    {related && <Dialog open onOpenChange={open => { if (!open) setRelated(false); }}>
      <DialogContent dir="rtl" className="max-w-3xl rounded-2xl p-0 sm:max-w-3xl">
        <DialogHeader className="border-b px-4 py-2 text-right"><DialogTitle className="text-base">مستندات مرتبطة — {order.orderNumber}</DialogTitle></DialogHeader>
        <div className="max-h-[60vh] overflow-y-auto p-4">
          <ListTable heads={["المستند", "الرقم", "التاريخ", "القيمة", "القيد"]} empty={!order.steps.length && "لا مستندات بعد."}>
            {order.steps.map(s => <tr key={s.id}><td className="p-2">{s.type === "issue" ? "سند صرف خامات" : "سند استلام إنتاج تام"}</td>
              <td className="p-2 font-mono" dir="ltr">{s.number}</td><td className="p-2" dir="ltr">{String(s.date).slice(0, 10)}</td>
              <td className="p-2" dir="ltr">{num(s.total)}</td><td className="p-2 font-mono" dir="ltr">{s.entryNumber ?? "بلا قيد"}</td></tr>)}
          </ListTable>
        </div>
      </DialogContent>
    </Dialog>}
    <FormSection title="الحالة">
      <div className="grid gap-2 text-sm sm:grid-cols-4">
        <div>المطلوب: <b dir="ltr">{num(order.quantity, 4)}</b></div><div>المستلم: <b dir="ltr">{num(order.receivedQuantity, 4)}</b></div>
        <div>تكلفة المصروف: <b dir="ltr">{num(order.issuedCost)}</b></div><div>تحت التشغيل: <b dir="ltr">{order.issuedCost == null ? "—" : num((order.issuedCost ?? 0) - (order.receivedCost ?? 0))}</b></div>
      </div>
      {open && <label className="mt-3 flex max-w-xs items-center gap-2 text-sm">تاريخ الحركة<DateSegmentInput value={date} onChange={setDate} standalone className="!h-9 w-40" /></label>}
    </FormSection>
    <FormSection title="صرف الخامات" hint={open ? "اكتب ما يُصرف الآن من كل مكوّن؛ «الباقي» يملأ ما لم يُصرف من المخطط." : undefined}>
      <ListTable heads={["المكوّن", "المخطط", "المصروف", "تكلفة المصروف", ...(open ? ["يُصرف الآن"] : [])]} empty={!order.lines.length && "لا مكونات على الأمر."}>
        {order.lines.map(l => <tr key={l.id}><td className="p-2">{l.name} <span className="text-muted-foreground">{l.unit}</span></td>
          <td className="p-2" dir="ltr">{num(l.plannedQuantity, 4)}</td><td className="p-2" dir="ltr">{num(l.issuedQuantity, 4)}</td><td className="p-2" dir="ltr">{num(l.issuedCost)}</td>
          {open && <td className="p-1"><Input aria-label={`يُصرف الآن من ${l.name}`} type="number" min={0} step="any" dir="ltr" className="h-7 w-28" value={issue[l.componentId] ?? ""} placeholder={left(l) ? String(left(l)) : "0"} onChange={e => setIssue({ ...issue, [l.componentId]: e.target.value })} /></td>}
        </tr>)}
      </ListTable>
      {open && <div className="mt-2 flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => setIssue(Object.fromEntries(order.lines.map(l => [l.componentId, left(l) ? String(left(l)) : ""])))}>الباقي</Button>
        <Button type="button" disabled={busy} onClick={() => {
          const lines = order.lines.map(l => ({ componentId: l.componentId, quantity: Number(issue[l.componentId] || 0) })).filter(l => l.quantity > 0);
          if (!lines.length) return void toast.error("اكتب الكميات التي تُصرف، أو اضغط «الباقي»");
          doIssue.mutate({ orderId: id, date, lines });
        }}>صرف</Button>
      </div>}
    </FormSection>
    {open && <FormSection title="استلام إنتاج تام" hint="الاستلام بتكلفة ما صُرف على الأمر: آخر استلام يأخذ كل الباقي تحت التشغيل.">
      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label="الكمية المستلمة" type="number" min={0.0001} step="any" dir="ltr" className="w-40" placeholder={toMake ? String(toMake) : ""} value={receive} onChange={e => setReceive(e.target.value)} />
        <span className="text-sm text-muted-foreground">{order.product?.unit} — الباقي للتصنيع {num(toMake, 4)}</span>
        <Button type="button" disabled={busy} onClick={() => { const quantity = Number(receive || toMake); if (!(quantity > 0)) return void toast.error("اكتب الكمية المستلمة"); doReceive.mutate({ orderId: id, date, quantity }); }}>استلام</Button>
      </div>
    </FormSection>}
    <FormSection title="الحركات">
      <ListTable heads={["رقم الحركة", "النوع", "التاريخ", "التكلفة", "القيد"]} empty={!order.steps.length && "لا حركات بعد."}>
        {order.steps.map(s => <tr key={s.id}><td className="p-2" dir="ltr">{s.number}</td><td className="p-2">{s.type === "issue" ? "صرف خامات" : "استلام إنتاج"}</td>
          <td className="p-2" dir="ltr">{String(s.date).slice(0, 10)}</td><td className="p-2" dir="ltr">{num(s.total)}</td><td className="p-2 font-mono" dir="ltr">{s.entryNumber ?? "—"}</td></tr>)}
      </ListTable>
      <div className="mt-2 flex flex-wrap gap-2">
        {open && order.steps.length > 0 && <Button type="button" variant="outline" disabled={busy} onClick={() => { if (window.confirm("إلغاء آخر حركة على الأمر مع قيدها؟")) undo.mutate({ orderId: id }); }}><Undo2 className="h-4 w-4" />إلغاء آخر حركة</Button>}
        {open && order.steps.length > 0 && <Button type="button" disabled={busy} onClick={() => status.mutate({ id, status: "done" })}>إنهاء الأمر</Button>}
        {open && order.steps.length === 0 && <Button type="button" variant="outline" disabled={busy} onClick={() => { if (window.confirm("إلغاء أمر التصنيع؟")) status.mutate({ id, status: "cancelled" }); }}>إلغاء الأمر</Button>}
        {!open && <Button type="button" variant="outline" disabled={busy} onClick={() => status.mutate({ id, status: "open" })}>إعادة فتح الأمر</Button>}
      </div>
    </FormSection>
  </FormWindow>;
}
