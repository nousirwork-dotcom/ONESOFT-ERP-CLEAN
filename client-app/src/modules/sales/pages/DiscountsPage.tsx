import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Plus, Trash2, X } from "lucide-react";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { Input } from "@/core/ui/input";
import { trpc } from "@/shared/lib/trpc";

type Kind = "customer" | "product" | "invoice" | "tier" | "offer" | "coupon";
/** Every kind's fields; the server keeps the ones of the rule's kind and checks them. */
type Terms = {
  from: string | null; to: string | null; branches: number[]; customers: number[]; excluded: number[]; exclusive: boolean;
  value: number; valueType: "percent" | "fixed"; minAmount: number; products: number[]; groups: number[]; minQty: number;
  period: "month" | "year" | "fiscal_year" | "rolling_12" | "all"; includeCurrent: boolean; tiers: Array<{ name: string; minAmount: number; value: number }>;
  buy: number; free: number; code: string; maxUses: number;
};
type Draft = { id?: number; name: string; kind: Kind; isActive: boolean; terms: Terms };
type Option = { id: number; name: string };

const EMPTY: Terms = {
  from: null, to: null, branches: [], customers: [], excluded: [], exclusive: false, value: 0, valueType: "percent", minAmount: 0, products: [], groups: [], minQty: 0,
  period: "fiscal_year", includeCurrent: false, tiers: [{ name: "الشريحة 1", minAmount: 0, value: 0 }], buy: 1, free: 1, code: "", maxUses: 0,
};
const KINDS: Array<{ kind: Kind; tab: string; add: string; hint: string }> = [
  { kind: "customer", tab: "خصومات العملاء", add: "خصم عميل", hint: "نسبة على كل أصناف الفاتورة لعملاء محددين، أو لكل العملاء." },
  { kind: "product", tab: "الأصناف والمجموعات", add: "خصم صنف", hint: "نسبة على أصناف أو مجموعات محددة، وممكن من كمية معينة." },
  { kind: "invoice", tab: "خصم الفاتورة", add: "خصم فاتورة", hint: "نسبة أو مبلغ على الفاتورة كلها لما توصل قيمة معينة. بيتوزع على السطور عشان الضريبة تتحسب صح." },
  { kind: "tier", tab: "الشرائح التراكمية", add: "خصم تراكمي", hint: "نسبة العميل بتزيد حسب صافي مشترياته في الفترة، بعد المرتجعات وقبل الضريبة." },
  { kind: "offer", tab: "العروض", add: "عرض", hint: "اشتري كمية وخد كمية مجانًا من نفس الصنف." },
  { kind: "coupon", tab: "الكوبونات", add: "كوبون", hint: "كود البائع يكتبه في الفاتورة، وممكن تحدد عدد مرات استخدامه." },
];
const PERIODS = { month: "الشهر الحالي", year: "السنة الميلادية", fiscal_year: "السنة المالية", rolling_12: "آخر 12 شهر", all: "من البداية" };
const POLICIES = { sequential: "الاتنين بالتتابع (10% وبعده 5% = 14.5%)", highest: "الأعلى بس", customer_first: "خصم العميل الأول", product_first: "خصم الصنف الأول" };
const SELECT = "h-8 w-full rounded-md border border-input bg-background px-2 text-xs";
const money = (value: number | string) => Number(value).toLocaleString("en-US", { maximumFractionDigits: 2 });

const Field = ({ label, children }: { label: string; children: ReactNode }) => <label className="block space-y-1 text-xs"><span>{label}</span>{children}</label>;
const NumberField = ({ label, value, onChange, max }: { label: string; value: number; onChange: (value: number) => void; max?: number }) => (
  <Field label={label}><Input type="number" min={0} max={max} step="any" className="h-8 text-xs" value={value || ""} placeholder="0" onChange={e => onChange(Math.max(0, Number(e.target.value) || 0))} /></Field>
);

/** Search and add; what is chosen shows as removable chips. */
function Picker({ label, empty, options, value, onChange }: { label: string; empty: string; options: Option[]; value: number[]; onChange: (value: number[]) => void }) {
  const [search, setSearch] = useState("");
  const found = search.trim() ? options.filter(o => !value.includes(o.id) && o.name.toLowerCase().includes(search.trim().toLowerCase())).slice(0, 8) : [];
  const add = (id: number) => { onChange([...value, id]); setSearch(""); };
  return (
    <div className="space-y-1 text-xs">
      <span>{label}</span>
      <div className="relative">
        <Input aria-label={label} className="h-8 text-xs" placeholder={value.length ? "ضيف كمان..." : empty} value={search} onChange={e => setSearch(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); if (found[0]) add(found[0].id); } }} />
        {found.length > 0 && (
          <div className="absolute z-20 mt-1 w-full rounded-md border bg-popover shadow-lg">
            {found.map(o => <button key={o.id} type="button" className="block w-full px-2 py-1.5 text-right hover:bg-accent" onClick={() => add(o.id)}>{o.name}</button>)}
          </div>
        )}
      </div>
      {value.length > 0 && (
        <div className="flex max-h-20 flex-wrap gap-1 overflow-y-auto">
          {value.map(id => {
            const name = options.find(o => o.id === id)?.name ?? `#${id}`;
            return <button key={id} type="button" aria-label={`شيل ${name}`} className="flex items-center gap-1 rounded-full border bg-muted/50 px-2 py-0.5" onClick={() => onChange(value.filter(x => x !== id))}>{name}<X className="h-3 w-3" /></button>;
          })}
        </div>
      )}
    </div>
  );
}

function RuleForm({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [rule, setRule] = useState(draft);
  const { terms, kind } = rule;
  const set = (values: Partial<Terms>) => setRule(r => ({ ...r, terms: { ...r.terms, ...values } }));
  const { data: customers = [] } = trpc.customers.list.useQuery();
  const { data: products = [] } = trpc.products.list.useQuery();
  const { data: groups = [] } = trpc.productGroups.list.useQuery();
  const { data: branches = [] } = trpc.warehouses.list.useQuery();
  const productOptions = products.map(p => ({ id: p.id, name: [p.code, p.name].filter(Boolean).join(" - ") }));
  const save = trpc.discounts.save.useMutation({
    onSuccess: () => { toast.success("تم حفظ الخصم"); void utils.discounts.invalidate(); onClose(); },
    onError: e => toast.error(e.message),
  });
  const submit = () => {
    if (!rule.name.trim()) return toast.error("اكتب اسم الخصم");
    save.mutate(rule);
  };
  const onProducts = kind === "product" || kind === "offer";
  const onAmount = kind === "invoice" || kind === "coupon";
  return (
    <Dialog open onOpenChange={open => { if (!open && !save.isPending) onClose(); }}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto" dir="rtl">
        <DialogHeader><DialogTitle className="text-sm">{rule.id ? `تعديل: ${draft.name}` : `${KINDS.find(k => k.kind === kind)!.add} جديد`}</DialogTitle></DialogHeader>
        <form className="space-y-4" onSubmit={e => { e.preventDefault(); submit(); }}>
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2"><Field label="الاسم"><Input autoFocus className="h-8 text-xs" maxLength={200} value={rule.name} onChange={e => setRule({ ...rule, name: e.target.value })} /></Field></div>
            <label className="flex items-end gap-2 pb-2 text-xs"><input type="checkbox" checked={rule.isActive} onChange={() => setRule({ ...rule, isActive: !rule.isActive })} />شغال</label>

            {kind === "coupon" && <Field label="كود الكوبون"><Input className="h-8 text-xs uppercase" dir="ltr" maxLength={40} value={terms.code} onChange={e => set({ code: e.target.value })} /></Field>}
            {onAmount && <Field label="نوع الخصم"><select className={SELECT} value={terms.valueType} onChange={e => set({ valueType: e.target.value as Terms["valueType"] })}><option value="percent">نسبة %</option><option value="fixed">مبلغ ثابت</option></select></Field>}
            {kind !== "tier" && kind !== "offer" && <NumberField label={onAmount && terms.valueType === "fixed" ? "المبلغ (بالعملة الأساسية)" : "النسبة %"} value={terms.value} max={onAmount && terms.valueType === "fixed" ? undefined : 100} onChange={value => set({ value })} />}
            {onAmount && <NumberField label="من قيمة فاتورة" value={terms.minAmount} onChange={minAmount => set({ minAmount })} />}
            {kind === "coupon" && <NumberField label="عدد مرات الاستخدام (0 = بلا حد)" value={terms.maxUses} onChange={value => set({ maxUses: Math.floor(value) })} />}
            {kind === "product" && <NumberField label="من كمية" value={terms.minQty} onChange={minQty => set({ minQty })} />}
            {kind === "offer" && <>
              <NumberField label="اشتري" value={terms.buy} onChange={value => set({ buy: Math.floor(value) })} />
              <NumberField label="وخد مجانًا" value={terms.free} onChange={value => set({ free: Math.floor(value) })} />
            </>}
            {kind === "tier" && <>
              <Field label="مشترياته خلال"><select className={SELECT} value={terms.period} onChange={e => set({ period: e.target.value as Terms["period"] })}>{Object.entries(PERIODS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
              <label className="col-span-2 flex items-end gap-2 pb-2 text-xs"><input type="checkbox" checked={terms.includeCurrent} onChange={() => set({ includeCurrent: !terms.includeCurrent })} />احسب الفاتورة الحالية معاها</label>
            </>}
          </div>
          {kind === "tier" && (
            <div className="space-y-2 rounded-xl border p-3">
              {terms.tiers.map((tier, i) => {
                const change = (values: Partial<typeof tier>) => set({ tiers: terms.tiers.map((t, x) => (x === i ? { ...t, ...values } : t)) });
                return (
                  <div key={i} className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2">
                    <Field label="الشريحة"><Input className="h-8 text-xs" value={tier.name} onChange={e => change({ name: e.target.value })} /></Field>
                    <NumberField label="من مشتريات" value={tier.minAmount} onChange={minAmount => change({ minAmount })} />
                    <NumberField label="الخصم %" max={100} value={tier.value} onChange={value => change({ value })} />
                    <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-destructive" aria-label={`حذف ${tier.name}`} disabled={terms.tiers.length === 1} onClick={() => set({ tiers: terms.tiers.filter((_, x) => x !== i) })}><Trash2 className="h-4 w-4" /></Button>
                  </div>
                );
              })}
              <Button type="button" variant="outline" className="h-7 text-xs" onClick={() => set({ tiers: [...terms.tiers, { name: `الشريحة ${terms.tiers.length + 1}`, minAmount: Math.max(...terms.tiers.map(t => t.minAmount)) + 1000, value: 0 }] })}>إضافة شريحة</Button>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            {onProducts && <>
              <Picker label="الأصناف" empty="ابحث بالكود أو الاسم" options={productOptions} value={terms.products} onChange={value => set({ products: value })} />
              <Picker label="مجموعات الأصناف" empty="ابحث باسم المجموعة" options={groups} value={terms.groups} onChange={value => set({ groups: value })} />
            </>}
            <Picker label="العملاء" empty={kind === "tier" ? "كل العملاء المسجلين" : "كل العملاء"} options={customers} value={terms.customers} onChange={value => set({ customers: value })} />
            <Picker label="الفروع" empty="كل الفروع" options={branches} value={terms.branches} onChange={value => set({ branches: value })} />
            <Picker label="أصناف مستثناة" empty="مفيش" options={productOptions} value={terms.excluded} onChange={value => set({ excluded: value })} />
            <div className="grid grid-cols-2 gap-2">
              <Field label="من تاريخ"><Input type="date" className="h-8 text-xs" value={terms.from ?? ""} onChange={e => set({ from: e.target.value || null })} /></Field>
              <Field label="إلى تاريخ"><Input type="date" className="h-8 text-xs" value={terms.to ?? ""} onChange={e => set({ to: e.target.value || null })} /></Field>
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={terms.exclusive} onChange={() => set({ exclusive: !terms.exclusive })} />لوحده: ما يتجمعش مع أي خصم تاني</label>
          <Button type="submit" className="h-8 text-xs" disabled={save.isPending}>{save.isPending ? "جاري الحفظ..." : "حفظ"}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function describe({ kind, terms }: Draft): string {
  const off = terms.valueType === "fixed" ? money(terms.value) : `${terms.value}%`;
  if (kind === "tier") return terms.tiers.map(t => `من ${money(t.minAmount)}: ${t.value}%`).join("، ");
  if (kind === "offer") return `اشتري ${terms.buy} وخد ${terms.free}`;
  if (kind === "product") return `${terms.value}%${terms.minQty ? ` من كمية ${terms.minQty}` : ""}`;
  if (kind === "customer") return `${terms.value}%`;
  return `${kind === "coupon" ? `${terms.code}: ` : ""}${off}${terms.minAmount ? ` من فاتورة ${money(terms.minAmount)}` : ""}`;
}

function stateOf(rule: Draft): [string, string] {
  const today = new Date().toLocaleDateString("en-CA");
  if (!rule.isActive) return ["موقوف", "text-muted-foreground"];
  if (rule.terms.to && today > rule.terms.to) return ["منتهي", "text-destructive"];
  if (rule.terms.from && today < rule.terms.from) return [`يبدأ ${rule.terms.from}`, "text-sky-700"];
  return ["شغال", "text-emerald-700"];
}

function SettingsTab() {
  const utils = trpc.useUtils();
  const { data } = trpc.discounts.settings.useQuery();
  const save = trpc.discounts.saveSettings.useMutation({ onSuccess: () => { toast.success("تم الحفظ"); }, onError: e => toast.error(e.message), onSettled: () => void utils.discounts.settings.invalidate() });
  if (!data) return <p className="text-xs text-muted-foreground">جاري التحميل...</p>;
  return (
    <div className="max-w-xl space-y-4 rounded-xl border bg-card p-4">
      <Field label="لو الصنف عليه خصم عميل وخصم صنف"><select className={SELECT} disabled={save.isPending} value={data.policy} onChange={e => save.mutate({ ...data, policy: e.target.value as typeof data.policy })}>{Object.entries(POLICIES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
      <Field label="أقصى خصم تلقائي على أي صنف %"><Input key={data.cap} type="number" min={0} max={100} className="h-8 w-32 text-xs" defaultValue={data.cap} disabled={save.isPending}
        onBlur={e => { const cap = Math.min(100, Math.max(0, Number(e.target.value) || 0)); if (cap !== data.cap) save.mutate({ ...data, cap }); }} /></Field>
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" disabled={save.isPending} checked={!data.belowCost} onChange={() => save.mutate({ ...data, belowCost: !data.belowCost })} />الخصم التلقائي ما ينزلش السعر تحت التكلفة</label>
      <p className="text-xs leading-relaxed text-muted-foreground">لو البائع كتب خصم بإيده على سطر، خصمه يحل محل التلقائي في السطر ده، ويتحسب على حدود خصمه في الصلاحيات. وحد الخصم في كارت العميل بيتطبق على التلقائي كمان.</p>
    </div>
  );
}

function LogTab() {
  const { data, error } = trpc.discounts.log.useQuery(undefined, { staleTime: 0 });
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full text-xs">
        <thead className="bg-muted/40"><tr>{["التاريخ", "الفاتورة", "العميل", "الخصم", "القيمة", "المستخدم"].map(h => <th key={h} className="p-2 text-right">{h}</th>)}</tr></thead>
        <tbody>
          {!data?.length && <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">{error?.message ?? (data ? "مفيش خصومات تلقائية اتطبقت لسه" : "جاري التحميل...")}</td></tr>}
          {data?.map(row => <tr key={row.id} className="border-t"><td className="p-2">{row.day}</td><td className="p-2 font-mono">{row.number}</td><td className="p-2">{row.customer}</td><td className="p-2">{row.name}</td><td className="p-2 font-mono">{money(row.amount)}</td><td className="p-2">{row.user}</td></tr>)}
        </tbody>
      </table>
    </div>
  );
}

/** Discounts that apply by themselves on the sales invoice, offers and coupons. */
export default function DiscountsPage() {
  const utils = trpc.useUtils();
  const [tab, setTab] = useState<Kind | "all" | "log" | "settings">("all");
  const [draft, setDraft] = useState<Draft | null>(null);
  const { data, error } = trpc.discounts.list.useQuery(undefined, { staleTime: 0 });
  const options = { onError: (e: { message: string }) => { toast.error(e.message); }, onSettled: () => void utils.discounts.invalidate() };
  const save = trpc.discounts.save.useMutation(options);
  const remove = trpc.discounts.remove.useMutation(options);
  const rules = (data ?? []).map(rule => ({ ...rule, terms: { ...EMPTY, ...(rule.terms as Partial<Terms>) } }));
  const shown = rules.filter(rule => tab === "all" || rule.kind === tab);
  const current = KINDS.find(k => k.kind === tab);
  const start = (kind: Kind) => setDraft({ name: "", kind, isActive: true, terms: EMPTY });
  const tabs: Array<[typeof tab, string]> = [["all", "كل الخصومات"], ...KINDS.map(k => [k.kind, k.tab] as [typeof tab, string]), ["log", "السجل"], ["settings", "الإعدادات"]];
  return (
    <div className="space-y-3 p-3" dir="rtl">
      <div role="tablist" className="flex flex-wrap gap-1">
        {tabs.map(([key, label]) => <Button key={key} role="tab" aria-selected={tab === key} size="sm" variant={tab === key ? "default" : "outline"} className="h-8 text-xs" onClick={() => setTab(key)}>{label}</Button>)}
      </div>
      {tab === "log" ? <LogTab /> : tab === "settings" ? <SettingsTab /> : <>
        <div className="flex flex-wrap items-center gap-2">
          {(current ? [current] : KINDS).map(k => <Button key={k.kind} size="sm" variant="outline" className="h-8 gap-1 text-xs" onClick={() => start(k.kind)}><Plus className="h-3 w-3" />{k.add}</Button>)}
          <p className="text-xs text-muted-foreground">{current?.hint ?? "الخصم الشغال بينزل لوحده في فاتورة المبيعات."}</p>
        </div>
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-xs">
            <thead className="bg-muted/40"><tr>{["الاسم", "النوع", "الخصم", "الفترة", "اتستخدم", "إجمالي الخصم", "الحالة", ""].map((h, i) => <th key={i} className="p-2 text-right">{h}</th>)}</tr></thead>
            <tbody>
              {!shown.length && <tr><td colSpan={8} className="p-8 text-center text-muted-foreground">{error?.message ?? (data ? "مفيش خصومات هنا لسه" : "جاري التحميل...")}</td></tr>}
              {shown.map(rule => {
                const { uses, given, ...edit } = rule;
                const [state, color] = stateOf(rule);
                return (
                  <tr key={rule.id} className="border-t hover:bg-muted/20">
                    <td className="p-2 font-semibold">{rule.name}</td><td className="p-2">{KINDS.find(k => k.kind === rule.kind)!.add}</td><td className="p-2">{describe(rule)}</td>
                    <td className="p-2">{rule.terms.from || rule.terms.to ? `${rule.terms.from ?? "..."} - ${rule.terms.to ?? "..."}` : "دائم"}</td>
                    <td className="p-2">{uses || ""}</td><td className="p-2 font-mono">{given ? money(given) : ""}</td><td className={`p-2 font-semibold ${color}`}>{state}</td>
                    <td className="whitespace-nowrap p-2">
                      <Button size="sm" variant="outline" className="ml-1 h-7 text-xs" onClick={() => setDraft(edit)}>تعديل</Button>
                      <Button size="sm" variant="outline" className="ml-1 h-7 text-xs" disabled={save.isPending} onClick={() => save.mutate({ ...edit, isActive: !rule.isActive })}>{rule.isActive ? "إيقاف" : "تشغيل"}</Button>
                      <Button size="sm" variant="outline" className="h-7 text-xs text-destructive" disabled={remove.isPending} onClick={() => { if (window.confirm(`حذف «${rule.name}»؟ الفواتير القديمة مش هتتغير.`)) remove.mutate({ id: rule.id }); }}>حذف</Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </>}
      {draft && <RuleForm draft={draft} onClose={() => setDraft(null)} />}
    </div>
  );
}
