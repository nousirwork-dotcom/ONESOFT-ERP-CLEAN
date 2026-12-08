import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Plus, Tag, Trash2, Users } from "lucide-react";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import DateSegmentInput from "@/shared/components/DateSegmentInput";
import { FormSection, FormWindow, ListPicker, ListTable } from "@/shared/components/FormWindow";
import { trpc } from "@/shared/lib/trpc";

type Kind = "customer" | "product" | "invoice" | "tier" | "offer" | "coupon";
type State = "draft" | "active" | "paused";
/** Every kind's fields; the server keeps the ones of the rule's kind and checks them. */
type Terms = {
  from: string | null; to: string | null; branches: number[]; customers: number[]; customerGroups: number[]; users: number[]; userGroups: number[]; excluded: number[]; exclusive: boolean; priority: number; maxPct: number;
  value: number; valueType: "percent" | "fixed"; minAmount: number; products: number[]; groups: number[]; minQty: number;
  period: "month" | "year" | "fiscal_year" | "rolling_12" | "all"; includeCurrent: boolean; paidOnly: boolean; accrualBranches: number[]; allowDowngrade: boolean; retentionDays: number;
  tiers: Array<{ name: string; minAmount: number; value: number }>;
  buy: number; free: number; asDiscount: boolean; code: string; maxUses: number;
};
type Draft = { id?: number; name: string; kind: Kind; state: State; terms: Terms };

const EMPTY: Terms = {
  from: null, to: null, branches: [], customers: [], customerGroups: [], users: [], userGroups: [], excluded: [], exclusive: false, priority: 10, maxPct: 0,
  value: 0, valueType: "percent", minAmount: 0, products: [], groups: [], minQty: 0,
  period: "fiscal_year", includeCurrent: false, paidOnly: false, accrualBranches: [], allowDowngrade: true, retentionDays: 0,
  tiers: [{ name: "الشريحة 1", minAmount: 1000, value: 0 }], buy: 1, free: 1, asDiscount: false, code: "", maxUses: 0,
};
const KINDS: Array<{ kind: Kind; tab: string; label: string; hint: string }> = [
  { kind: "customer", tab: "خصومات العملاء", label: "خصم عميل", hint: "نسبة على كل أصناف الفاتورة، لعملاء أو مجموعات عملاء محددة." },
  { kind: "product", tab: "الأصناف والمجموعات", label: "خصم صنف / مجموعة", hint: "نسبة على أصناف أو مجموعات محددة، وممكن من كمية معينة." },
  { kind: "invoice", tab: "خصم الفاتورة", label: "خصم فاتورة", hint: "نسبة أو مبلغ على الفاتورة كلها لما توصل قيمة معينة." },
  { kind: "tier", tab: "الشرائح التراكمية", label: "خصم تراكمي (شرائح)", hint: "نسبة العميل بتزيد حسب صافي مشترياته، بعد المرتجعات وقبل الضريبة." },
  { kind: "offer", tab: "العروض", label: "عرض", hint: "اشتري كمية وخد كمية مجانًا من نفس الصنف." },
  { kind: "coupon", tab: "الكوبونات", label: "كوبون", hint: "كود البائع يكتبه في الفاتورة." },
];
const STATES: Record<State, string> = { active: "نشطة", draft: "مسودة", paused: "موقوفة" };
const PERIODS = { month: "الشهر الحالي", year: "السنة الميلادية", fiscal_year: "السنة المالية", rolling_12: "آخر 12 شهر", all: "من بداية التعامل" };
const POLICIES = { sequential: "بالتتابع على الصافي (10% وبعده 5% = 14.5%)", highest: "الخصم الأعلى فقط", customer_first: "أولوية خصم العميل", product_first: "أولوية خصم الصنف" };
const SELECT = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";
const money = (value: number | string) => Number(value).toLocaleString("en-US", { maximumFractionDigits: 2 });

const Field = ({ label, children, required }: { label: string; children: ReactNode; required?: boolean }) => (
  <label className="block space-y-1.5 text-sm"><span>{label}{required && <span className="text-destructive"> *</span>}</span>{children}</label>
);
const NumberField = ({ label, value, onChange, max, required }: { label: string; value: number; onChange: (value: number) => void; max?: number; required?: boolean }) => (
  <Field label={label} required={required}><Input type="number" min={0} max={max} step="any" dir="ltr" className="text-left" value={value || ""} placeholder="0" onChange={e => onChange(Math.max(0, Number(e.target.value) || 0))} /></Field>
);
const Check = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) => (
  <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />{label}</label>
);

function RuleForm({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [rule, setRule] = useState(draft);
  const { terms, kind } = rule;
  const set = (values: Partial<Terms>) => setRule(r => ({ ...r, terms: { ...r.terms, ...values } }));
  const { data: customers = [] } = trpc.customers.list.useQuery();
  const { data: customerGroups = [] } = trpc.customerGroups.list.useQuery();
  const { data: products = [] } = trpc.products.list.useQuery();
  const { data: groups = [] } = trpc.productGroups.list.useQuery();
  const { data: branches = [] } = trpc.warehouses.list.useQuery();
  const { data: users = [] } = trpc.users.listBasic.useQuery();
  const { data: userGroups = [] } = trpc.userGroups.list.useQuery();
  const productOptions = products.map(p => ({ id: p.id, name: [p.code, p.name].filter(Boolean).join(" - ") }));
  const save = trpc.discounts.save.useMutation({
    onSuccess: () => { toast.success("تم حفظ الخصم"); void utils.discounts.invalidate(); onClose(); },
    onError: e => toast.error(e.message),
  });
  const onAmount = kind === "invoice" || kind === "coupon";
  const fixed = onAmount && terms.valueType === "fixed";
  return (
    <FormWindow icon={Tag} title={rule.id ? `تعديل: ${draft.name}` : "قاعدة خصم جديدة"} hint="الخصم بينزل لوحده في الفاتورة والعروض والأوامر ونقطة البيع." saving={save.isPending} onClose={onClose}
      onSubmit={() => save.mutate(rule)}>
      <FormSection title="القاعدة" hint={KINDS.find(k => k.kind === kind)!.hint}>
        <Field label="اسم القاعدة" required><Input autoFocus required maxLength={200} placeholder="مثال: خصم عملاء الجملة 5%" value={rule.name} onChange={e => setRule({ ...rule, name: e.target.value })} /></Field>
        <Field label="الحالة"><select className={SELECT} value={rule.state} onChange={e => setRule({ ...rule, state: e.target.value as State })}>{Object.entries(STATES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
        <Field label="نوع القاعدة"><select className={SELECT} disabled={!!rule.id} value={kind} onChange={e => setRule({ ...rule, kind: e.target.value as Kind })}>{KINDS.map(k => <option key={k.kind} value={k.kind}>{k.label}</option>)}</select></Field>
        {onAmount && <Field label="نوع القيمة"><select className={SELECT} value={terms.valueType} onChange={e => set({ valueType: e.target.value as Terms["valueType"] })}><option value="percent">نسبة %</option><option value="fixed">مبلغ ثابت</option></select></Field>}
        {kind !== "tier" && kind !== "offer" && <NumberField required label={fixed ? "المبلغ (بالعملة الأساسية)" : "قيمة الخصم %"} value={terms.value} max={fixed ? undefined : 100} onChange={value => set({ value })} />}
        {kind === "coupon" && <Field label="كود الكوبون" required><Input className="text-left uppercase" dir="ltr" maxLength={40} value={terms.code} onChange={e => set({ code: e.target.value })} /></Field>}
        {kind === "coupon" && <NumberField label="عدد مرات الاستخدام (0 = بلا حد)" value={terms.maxUses} onChange={value => set({ maxUses: Math.floor(value) })} />}
        {onAmount && <NumberField label="حد أدنى لقيمة الفاتورة" value={terms.minAmount} onChange={minAmount => set({ minAmount })} />}
        {kind === "product" && <NumberField label="حد أدنى للكمية في السطر" value={terms.minQty} onChange={minQty => set({ minQty })} />}
        {kind === "offer" && <NumberField required label="اشتري" value={terms.buy} onChange={value => set({ buy: Math.floor(value) })} />}
        {kind === "offer" && <NumberField required label="وخد مجانًا" value={terms.free} onChange={value => set({ free: Math.floor(value) })} />}
        {kind === "offer" && <Field label="المجاني يظهر">
          <select className={SELECT} value={String(terms.asDiscount)} onChange={e => set({ asDiscount: e.target.value === "true" })}><option value="false">سطر مجاني تحت الصنف</option><option value="true">خصم في نفس السطر</option></select>
          <span className="block text-xs text-muted-foreground">{terms.asDiscount ? `اكتب الكمية بالمجاني: ${terms.buy + terms.free}، والعميل يدفع ${terms.buy}` : `اكتب ${terms.buy}، والمجاني (${terms.free}) ينزل لوحده`}</span>
        </Field>}
      </FormSection>

      {kind === "tier" && (
        <FormSection title="الشرائح" hint="العميل ياخد نسبة أعلى شريحة وصلها.">
          <div className="col-span-2 space-y-2">
            {terms.tiers.map((tier, i) => {
              const change = (values: Partial<typeof tier>) => set({ tiers: terms.tiers.map((t, x) => (x === i ? { ...t, ...values } : t)) });
              return (
                <div key={i} className="grid grid-cols-[1.3fr_1fr_0.8fr_auto] items-end gap-2">
                  <Field label="الشريحة"><Input value={tier.name} maxLength={100} onChange={e => change({ name: e.target.value })} /></Field>
                  <NumberField label="من مشتريات" value={tier.minAmount} onChange={minAmount => change({ minAmount })} />
                  <NumberField label="الخصم %" max={100} value={tier.value} onChange={value => change({ value })} />
                  <Button type="button" variant="ghost" size="icon" className="text-destructive" aria-label={`حذف ${tier.name}`} disabled={terms.tiers.length === 1} onClick={() => set({ tiers: terms.tiers.filter((_, x) => x !== i) })}><Trash2 className="h-4 w-4" /></Button>
                </div>
              );
            })}
            <Button type="button" variant="outline" size="sm" onClick={() => set({ tiers: [...terms.tiers, { name: `الشريحة ${terms.tiers.length + 1}`, minAmount: Math.max(...terms.tiers.map(t => t.minAmount)) + 1000, value: 0 }] })}>إضافة شريحة</Button>
          </div>
          <Field label="فترة التراكم"><select className={SELECT} value={terms.period} onChange={e => set({ period: e.target.value as Terms["period"] })}>{Object.entries(PERIODS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
          <Field label="تطبيق الشريحة الجديدة"><select className={SELECT} value={String(terms.includeCurrent)} onChange={e => set({ includeCurrent: e.target.value === "true" })}><option value="false">من الفاتورة التالية</option><option value="true">على الفاتورة الحالية</option></select></Field>
          <NumberField label="مدة الاحتفاظ بالشريحة (أيام)" value={terms.retentionDays} onChange={value => set({ retentionDays: Math.floor(value) })} />
          <div className="space-y-2 self-end"><Check label="السماح بتخفيض الشريحة" checked={terms.allowDowngrade} onChange={allowDowngrade => set({ allowDowngrade })} /><Check label="الفواتير المدفوعة فقط" checked={terms.paidOnly} onChange={paidOnly => set({ paidOnly })} /></div>
          <div className="col-span-2"><ListPicker label="فروع التراكم" empty="مشترياته من كل الفروع" options={branches} value={terms.accrualBranches} onChange={accrualBranches => set({ accrualBranches })} /></div>
        </FormSection>
      )}

      <FormSection title="لمين وعلى إيه" hint="لو اخترت مجموعات وعملاء، الخصم للاتنين. من غير اختيار = كل العملاء.">
        <ListPicker label="مجموعات العملاء" empty="كل العملاء" options={customerGroups} value={terms.customerGroups} onChange={value => set({ customerGroups: value })} />
        <ListPicker label="العملاء" empty="كل العملاء" options={customers} value={terms.customers} onChange={value => set({ customers: value })} />
        {(kind === "product" || kind === "offer") && <>
          <ListPicker label="الأصناف" empty="اختار الأصناف" options={productOptions} value={terms.products} onChange={value => set({ products: value })} />
          <ListPicker label="مجموعات الأصناف" empty="اختار المجموعات" options={groups} value={terms.groups} onChange={value => set({ groups: value })} />
        </>}
        <Field label="من تاريخ"><DateSegmentInput value={terms.from ?? ""} onChange={from => set({ from: from || null })} standalone className="h-10 w-full" /></Field>
        <Field label="إلى تاريخ"><DateSegmentInput value={terms.to ?? ""} onChange={to => set({ to: to || null })} standalone className="h-10 w-full" /></Field>
      </FormSection>

      <FormSection title="حدود الاستخدام" hint="القاعدة تنزل لما اللي بيعمل الفاتورة يكون من المستخدمين أو المجموعات دي، وفي الفروع دي. من غير اختيار = الكل.">
        <ListPicker label="المستخدمين" empty="كل المستخدمين" options={users} value={terms.users} onChange={value => set({ users: value })} />
        <ListPicker label="مجموعات المستخدمين" empty="كل المجموعات" options={userGroups} value={terms.userGroups} onChange={value => set({ userGroups: value })} />
        <ListPicker label="الفروع" empty="كل الفروع" options={branches} value={terms.branches} onChange={value => set({ branches: value })} />
      </FormSection>

      <FormSection title="إعدادات متقدمة">
        <NumberField label="الأولوية (الأصغر أولًا عند التساوي)" value={terms.priority} onChange={value => set({ priority: Math.floor(value) })} />
        {!fixed && kind !== "offer" && <NumberField label="أقصى نسبة خصم % (0 = بلا حد)" max={100} value={terms.maxPct} onChange={maxPct => set({ maxPct })} />}
        <ListPicker label="أصناف مستثناة" empty="مفيش" options={productOptions} value={terms.excluded} onChange={value => set({ excluded: value })} />
        {!onAmount && <Field label="الجمع مع خصومات أخرى"><select className={SELECT} value={String(terms.exclusive)} onChange={e => set({ exclusive: e.target.value === "true" })}><option value="false">يجمع مع غيره حسب الإعدادات</option><option value="true">حصري (لا يجمع)</option></select></Field>}
      </FormSection>
    </FormWindow>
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
  if (rule.state !== "active") return [STATES[rule.state], "text-muted-foreground"];
  if (rule.terms.to && today > rule.terms.to) return ["منتهية", "text-destructive"];
  if (rule.terms.from && today < rule.terms.from) return [`تبدأ ${rule.terms.from}`, "text-sky-700"];
  return ["نشطة", "text-emerald-700"];
}

/** Customer groups and who is in each; also the customers' own screen for them. */
export function CustomerGroupsTab() {
  const utils = trpc.useUtils();
  const { data, error } = trpc.customerGroups.list.useQuery(undefined, { staleTime: 0 });
  const { data: customers = [] } = trpc.customers.list.useQuery();
  const [edit, setEdit] = useState<{ id?: number; name: string; customers: number[] } | null>(null);
  const refresh = () => { void utils.customerGroups.invalidate(); void utils.customers.invalidate(); };
  const save = trpc.customerGroups.save.useMutation({ onSuccess: () => { toast.success("تم حفظ المجموعة"); refresh(); setEdit(null); }, onError: e => toast.error(e.message) });
  const remove = trpc.customerGroups.remove.useMutation({ onSuccess: refresh, onError: e => toast.error(e.message) });
  return (
    <div className="space-y-3" dir="rtl">
      <div className="flex items-center gap-2">
        <Button size="sm" variant="outline" className="h-8 gap-1 text-xs" onClick={() => setEdit({ name: "", customers: [] })}><Plus className="h-3 w-3" />مجموعة عملاء</Button>
        <p className="text-xs text-muted-foreground">زي ذهبي وفضي وجملة. العميل في مجموعة واحدة، وتديها خصمها من «خصم عميل».</p>
      </div>
      <ListTable heads={["المجموعة", "عدد العملاء", ""]} empty={!data?.length && (error?.message ?? (data ? "مفيش مجموعات لسه" : "جاري التحميل..."))}>
        {data?.map(group => (
          <tr key={group.id} className="border-t"><td className="p-2 font-semibold">{group.name}</td><td className="p-2">{group.customers.length}</td>
            <td className="p-2"><Button size="sm" variant="outline" className="ml-1 h-7 text-xs" onClick={() => setEdit(group)}>تعديل</Button>
              <Button size="sm" variant="outline" className="h-7 text-xs text-destructive" disabled={remove.isPending} onClick={() => { if (window.confirm(`حذف مجموعة «${group.name}»؟ العملاء نفسهم مش هيتحذفوا.`)) remove.mutate({ id: group.id }); }}>حذف</Button></td></tr>
        ))}
      </ListTable>
      {edit && (
        <FormWindow icon={Users} title={edit.id ? "تعديل مجموعة عملاء" : "مجموعة عملاء جديدة"} hint="العميل اللي في مجموعة تانية هيتنقل لهنا." saving={save.isPending} onClose={() => setEdit(null)} onSubmit={() => save.mutate(edit)}>
          <FormSection title="المجموعة">
            <Field label="الاسم" required><Input autoFocus required maxLength={200} placeholder="مثال: ذهبي" value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} /></Field>
            <div className="col-span-2"><ListPicker label="العملاء" empty="اختار العملاء" options={customers} value={edit.customers} onChange={value => setEdit({ ...edit, customers: value })} /></div>
          </FormSection>
        </FormWindow>
      )}
    </div>
  );
}

function TierStatusTab() {
  const { data, error } = trpc.discounts.tiers.useQuery(undefined, { staleTime: 0 });
  return (
    <ListTable heads={["العميل", "القاعدة", "مشترياته", "الشريحة الحالية", "الخصم", "الشريحة التالية", "الباقي عليها"]} empty={!data?.length && (error?.message ?? (data ? "ضيف «خصم تراكمي» نشط عشان تظهر شرائح العملاء" : "جاري التحميل..."))}>
      {data?.map(row => (
        <tr key={`${row.ruleId}:${row.customerId}`} className="border-t"><td className="p-2 font-semibold">{row.customer}</td><td className="p-2">{row.rule}</td><td className="p-2 font-mono">{money(row.amount)}</td>
          <td className="p-2">{row.tier ? `${row.tier.name}${row.isKept ? " (محتفظ بها)" : ""}` : "لسه ما وصلش"}</td><td className="p-2">{row.tier ? `${row.tier.value}%` : ""}</td>
          <td className="p-2">{row.next ? `${row.next.name} (${row.next.value}%)` : "أعلى شريحة"}</td><td className="p-2 font-mono">{row.toNext === null ? "" : money(row.toNext)}</td></tr>
      ))}
    </ListTable>
  );
}

function LogTab() {
  const { data, error } = trpc.discounts.log.useQuery(undefined, { staleTime: 0 });
  return (
    <ListTable heads={["التاريخ", "الفاتورة", "العميل", "الخصم", "القيمة", "المستخدم"]} empty={!data?.length && (error?.message ?? (data ? "مفيش خصومات تلقائية اتطبقت لسه" : "جاري التحميل..."))}>
      {data?.map(row => <tr key={row.id} className="border-t"><td className="p-2">{row.day}</td><td className="p-2 font-mono">{row.number}</td><td className="p-2">{row.customer}</td><td className="p-2">{row.name}</td><td className="p-2 font-mono">{money(row.amount)}</td><td className="p-2">{row.user}</td></tr>)}
    </ListTable>
  );
}

function SettingsTab() {
  const utils = trpc.useUtils();
  const { data } = trpc.discounts.settings.useQuery();
  const save = trpc.discounts.saveSettings.useMutation({ onSuccess: () => { toast.success("تم الحفظ"); }, onError: e => toast.error(e.message), onSettled: () => void utils.discounts.settings.invalidate() });
  if (!data) return <p className="text-xs text-muted-foreground">جاري التحميل...</p>;
  const number = (key: "cap" | "minMargin", label: string, max: number) => (
    <Field label={label}><Input key={data[key]} type="number" min={0} max={max} step="any" className="w-40" defaultValue={data[key]} disabled={save.isPending}
      onBlur={e => { const value = Math.min(max, Math.max(0, Number(e.target.value) || 0)); if (value !== data[key]) save.mutate({ ...data, [key]: value }); }} /></Field>
  );
  return (
    <div className="max-w-xl space-y-4 rounded-2xl border bg-card p-4">
      <Field label="سياسة تداخل الخصومات"><select className={SELECT} disabled={save.isPending} value={data.policy} onChange={e => save.mutate({ ...data, policy: e.target.value as typeof data.policy })}>{Object.entries(POLICIES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
      {number("cap", "السقف العام للخصم على أي سطر % (تلقائي ويدوي)", 100)}
      <Check label="الخصم التلقائي لا ينزل تحت التكلفة" checked={!data.belowCost} onChange={on => save.mutate({ ...data, belowCost: !on })} />
      {!data.belowCost && number("minMargin", "أقل هامش ربح فوق التكلفة %", 1000)}
      <p className="text-xs leading-relaxed text-muted-foreground">لو البائع كتب خصم أكبر من التلقائي، الزيادة بس بتتحسب على حده في الصلاحيات. والسقف العام وحد الصنف على الكل ما عدا مدير النظام.</p>
    </div>
  );
}

/** Discounts that apply by themselves, customer groups and tiers, offers and coupons. */
export default function DiscountsPage() {
  const utils = trpc.useUtils();
  const [tab, setTab] = useState<Kind | "all" | "groups" | "standing" | "log" | "settings">("all");
  const [draft, setDraft] = useState<Draft | null>(null);
  const { data, error } = trpc.discounts.list.useQuery(undefined, { staleTime: 0 });
  const options = { onError: (e: { message: string }) => { toast.error(e.message); }, onSettled: () => void utils.discounts.invalidate() };
  const save = trpc.discounts.save.useMutation(options);
  const remove = trpc.discounts.remove.useMutation(options);
  const rules = (data ?? []).map(rule => ({ ...rule, terms: { ...EMPTY, ...(rule.terms as Partial<Terms>) } }));
  const shown = rules.filter(rule => tab === "all" || rule.kind === tab);
  const current = KINDS.find(k => k.kind === tab);
  const tabs: Array<[typeof tab, string]> = [["all", "كل القواعد"], ...KINDS.map(k => [k.kind, k.tab] as [typeof tab, string]), ["groups", "مجموعات العملاء"], ["standing", "شرائح العملاء"], ["log", "السجل"], ["settings", "الإعدادات"]];
  const other = { groups: CustomerGroupsTab, standing: TierStatusTab, log: LogTab, settings: SettingsTab }[tab as string];
  const Other = other;
  return (
    <div className="space-y-3 p-3" dir="rtl">
      <div role="tablist" className="flex flex-wrap gap-1">
        {tabs.map(([key, label]) => <Button key={key} role="tab" aria-selected={tab === key} size="sm" variant={tab === key ? "default" : "outline"} className="h-8 text-xs" onClick={() => setTab(key)}>{label}</Button>)}
      </div>
      {Other ? <Other /> : <>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" className="h-8 gap-1 text-xs" onClick={() => setDraft({ name: "", kind: current?.kind ?? "customer", state: "active", terms: EMPTY })}><Plus className="h-3 w-3" />{current ? `${current.label} جديد` : "قاعدة جديدة"}</Button>
          <p className="text-xs text-muted-foreground">{current?.hint ?? "القاعدة النشطة بتنزل لوحدها في الفاتورة والعروض والأوامر ونقطة البيع."}</p>
        </div>
        <ListTable heads={["الاسم", "النوع", "الخصم", "الفترة", "اتستخدم", "إجمالي الخصم", "الحالة", ""]} empty={!shown.length && (error?.message ?? (data ? "مفيش خصومات هنا لسه" : "جاري التحميل..."))}>
          {shown.map(rule => {
            const { uses, given, ...edit } = rule;
            const [state, color] = stateOf(rule);
            return (
              <tr key={rule.id} className="border-t hover:bg-muted/20">
                <td className="p-2 font-semibold">{rule.name}</td><td className="p-2">{KINDS.find(k => k.kind === rule.kind)!.label}</td><td className="p-2">{describe(rule)}</td>
                <td className="p-2">{rule.terms.from || rule.terms.to ? `${rule.terms.from ?? "..."} - ${rule.terms.to ?? "..."}` : "دائم"}</td>
                <td className="p-2">{uses || ""}</td><td className="p-2 font-mono">{given ? money(given) : ""}</td><td className={`p-2 font-semibold ${color}`}>{state}</td>
                <td className="whitespace-nowrap p-2">
                  <Button size="sm" variant="outline" className="ml-1 h-7 text-xs" onClick={() => setDraft(edit)}>تعديل</Button>
                  <Button size="sm" variant="outline" className="ml-1 h-7 text-xs" disabled={save.isPending} onClick={() => save.mutate({ ...edit, state: rule.state === "active" ? "paused" : "active" })}>{rule.state === "active" ? "إيقاف" : "تفعيل"}</Button>
                  <Button size="sm" variant="outline" className="h-7 text-xs text-destructive" disabled={remove.isPending} onClick={() => { if (window.confirm(`حذف «${rule.name}»؟ الفواتير القديمة مش هتتغير.`)) remove.mutate({ id: rule.id }); }}>حذف</Button>
                </td>
              </tr>
            );
          })}
        </ListTable>
      </>}
      {draft && <RuleForm draft={draft} onClose={() => setDraft(null)} />}
    </div>
  );
}
