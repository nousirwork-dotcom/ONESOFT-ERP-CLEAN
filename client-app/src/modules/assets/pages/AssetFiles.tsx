import { useState } from "react";
import { Building2, FolderTree, Pencil, Plus, Printer, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { FormSection, FormTab, FormWindow, ListTable, type FormRecords } from "@/shared/components/FormWindow";
import { trpc } from "@/shared/lib/trpc";
import { Textarea } from "@/core/ui/textarea";
import { AssetPhotos } from "./AssetPhotos";
import { AccountSelect, Badge, BranchSelect, Card, CostCenterSelect, DateField, Field, FIELD, GroupSelect, KIND_NAMES, money, Page, printReport, today, type Asset, type Group } from "./parts";

const failed = (e: { message: string }) => toast.error(e.message);

// ── Groups ──
type GroupForm = Omit<Group, "assets" | "id" | "level" | "children" | "currentSeq"> & { id?: number };
const NEW_GROUP = (parentId: number | null = null): GroupForm => ({ code: "", name: "", name2: "", parentId, autoSerial: true, firstNumber: 1, lastNumber: 99999, increment: 1, digits: 5, lifeMonths: 60, salvagePercent: 0, assetAccountId: null, accumulatedAccountId: null, expenseAccountId: null, resultAccountId: null, isActive: true });
/** The groups in tree order: each under the one it sits in. */
const treeOf = (groups: Group[]) => { const out: Group[] = []; const walk = (parent: number | null) => groups.filter(g => g.parentId === parent).forEach(g => { out.push(g); walk(g.id); }); walk(null); return out.concat(groups.filter(g => !out.includes(g))); };
const sample = (g: Pick<GroupForm, "firstNumber" | "digits">) => String(g.firstNumber).padStart(g.digits, "0");

function GroupWindow({ group, onClose }: { group: GroupForm; onClose: () => void }) {
  const utils = trpc.useUtils(); const { data: groups } = trpc.fixedAssets.groups.useQuery(); const [form, setForm] = useState(group); const set = (values: Partial<GroupForm>) => setForm(now => ({ ...now, ...values }));
  const save = trpc.fixedAssets.saveGroup.useMutation({ onSuccess: async () => { toast.success("تم حفظ المجموعة"); await utils.fixedAssets.invalidate(); onClose(); }, onError: failed });
  const parent = groups?.find(g => g.id === form.parentId);
  return (
    <FormWindow wide icon={FolderTree} title={form.id ? `مجموعة ${form.name}` : "إضافة مجموعة أصول ثابتة"} hint="المجموعة شجرة: جذرية أو تصب في مجموعة أعلى، ولها تسلسل أرقام لأصولها." saving={save.isPending} onClose={onClose} onSubmit={() => save.mutate(form)}>
      <FormSection title="الأوصاف">
        <Field label="رقم المجموعة"><Input required maxLength={20} dir="ltr" value={form.code} onChange={e => set({ code: e.target.value })} /></Field>
        <Field label="اسم 1"><Input required maxLength={150} value={form.name} onChange={e => set({ name: e.target.value })} /></Field>
        <Field label="اسم 2" wide><Input maxLength={150} value={form.name2} onChange={e => set({ name2: e.target.value })} /></Field>
      </FormSection>
      <FormSection title="حدود الاستخدام">
        <Field label="النوع"><select aria-label="النوع" className={FIELD} value={form.parentId ? "sub" : "root"} onChange={e => set({ parentId: e.target.value === "root" ? null : form.parentId ?? groups?.find(g => g.id !== form.id)?.id ?? null })}><option value="root">جذري</option><option value="sub">فرعي</option></select></Field>
        <Field label="يصب في"><select aria-label="يصب في" className={FIELD} disabled={!form.parentId} value={form.parentId ?? ""} onChange={e => set({ parentId: Number(e.target.value) || null })}><option value="">لا شيء</option>{groups && treeOf(groups).filter(g => g.id !== form.id).map(g => <option key={g.id} value={g.id}>{"\u00a0\u00a0".repeat(g.level - 1)}{g.code} - {g.name}</option>)}</select></Field>
        <Field label="المستوى"><b className="h-9 leading-9">{parent ? parent.level + 1 : 1}</b></Field>
        <label className="flex items-center gap-2 self-end text-sm"><input type="checkbox" checked={form.isActive} onChange={e => set({ isActive: e.target.checked })} />مجموعة نشطة</label>
      </FormSection>
      <FormSection title="الأرقام" hint={form.autoSerial ? `أول أصل في المجموعة يأخذ الرقم ${sample(form)}` : "يُكتب رقم الأصل يدويًا، أو يأخذ FA- إن تُرك فارغًا."}>
        <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={form.autoSerial} onChange={e => set({ autoSerial: e.target.checked })} />تسلسل أرقام أوتوماتيكي</label>
        <Field label="أول رقم"><Input type="number" min={0} dir="ltr" disabled={!form.autoSerial} value={form.firstNumber} onChange={e => set({ firstNumber: Number(e.target.value) })} /></Field>
        <Field label="آخر رقم"><Input type="number" min={0} dir="ltr" disabled={!form.autoSerial} value={form.lastNumber} onChange={e => set({ lastNumber: Number(e.target.value) })} /></Field>
        <Field label="حد الخانات"><Input type="number" min={1} max={12} dir="ltr" disabled={!form.autoSerial} value={form.digits} onChange={e => set({ digits: Number(e.target.value) })} /></Field>
        <Field label="معدل الزيادة"><Input type="number" min={1} max={1000} dir="ltr" disabled={!form.autoSerial} value={form.increment} onChange={e => set({ increment: Number(e.target.value) })} /></Field>
      </FormSection>
      <FormSection title="افتراضيات أصول المجموعة" hint="اختيارية: تملأ الأصل الجديد عند اختيار المجموعة، ويُعدَّل الأصل بعدها كما تشاء. الحساب الفارغ يؤخذ من المجموعة الأعلى.">
        <Field label="العمر الإنتاجي بالأشهر" hint={`${(form.lifeMonths / 12).toFixed(1)} سنة، إهلاك سنوي ${(100 / (form.lifeMonths / 12)).toFixed(2)}%`}><Input type="number" required min={1} max={1200} dir="ltr" value={form.lifeMonths || ""} onChange={e => set({ lifeMonths: Number(e.target.value) })} /></Field>
        <Field label="قيمة الخردة % من التكلفة"><Input type="number" min={0} max={99} step="0.01" dir="ltr" value={form.salvagePercent} onChange={e => set({ salvagePercent: Number(e.target.value) })} /></Field>
        <Field label="حساب الأصول"><AccountSelect label="حساب الأصول" value={form.assetAccountId} onChange={assetAccountId => set({ assetAccountId })} /></Field>
        <Field label="حساب الاستهلاك"><AccountSelect label="حساب الاستهلاك" value={form.expenseAccountId} onChange={expenseAccountId => set({ expenseAccountId })} /></Field>
        <Field label="حساب مجمع الإهلاك"><AccountSelect label="حساب مجمع الإهلاك" value={form.accumulatedAccountId} onChange={accumulatedAccountId => set({ accumulatedAccountId })} /></Field>
        <Field label="حساب الربح / الخسارة"><AccountSelect label="حساب الربح / الخسارة" value={form.resultAccountId} onChange={resultAccountId => set({ resultAccountId })} /></Field>
      </FormSection>
    </FormWindow>
  );
}

/** An asset's state: disposed; waiting for its cost (recorded on its account by an entry or a payment voucher); worn down to its salvage; or standing. */
function statusOf(a: Asset): ["off" | "draft" | "ok", string] {
  if (a.disposedOn) return ["off", `متخلص منه ${a.disposedOn}`];
  if (a.cost <= 0.005) return ["draft", "بانتظار التكلفة"];
  if (a.accumulated > 0.005 && a.bookValue <= a.salvage + 0.005) return ["off", "مُهلك بالكامل"];
  return ["ok", "قائم"];
}

export function AssetGroups() {
  const utils = trpc.useUtils(); const { data } = trpc.fixedAssets.groups.useQuery(); const [editing, setEditing] = useState<GroupForm | null>(null);
  const remove = trpc.fixedAssets.removeGroup.useMutation({ onSuccess: () => { toast.success("تم حذف المجموعة"); void utils.fixedAssets.invalidate(); }, onError: failed });
  // Each asset its own account under its group's asset account (and accumulated depreciation one).
  const openAll = trpc.ownAccounts.openAll.useMutation({
    onSuccess: async r => { if (r.skipped) toast.warning(`لم يُفتح ${r.skipped} حساب: حساب مجموعتها عليه قيود، فتبقى على حساب المجموعة`); else toast.success(r.opened ? `فُتح ${r.opened} حساب` : "لكل أصل حسابه"); await Promise.all([utils.fixedAssets.invalidate(), utils.accounts.invalidate()]); },
    onError: failed,
  });
  return (
    <Page>
      {editing && <GroupWindow group={editing} onClose={() => setEditing(null)} />}
      <div className="flex items-center justify-between"><h1 className="!text-xl font-bold">مجموعات الأصول الثابتة</h1><div className="flex gap-2"><Button variant="outline" disabled={openAll.isPending} onClick={() => openAll.mutate({ kind: "asset" })}>فتح حسابات الأصول</Button><Button onClick={() => setEditing(NEW_GROUP())}><Plus className="ml-1 h-4 w-4" />مجموعة جديدة</Button></div></div>
      <ListTable heads={["رقم المجموعة", "المجموعة", "النوع", "أرقام الأصول", "التالي", "الأصول", "الحالة", ""]} empty={!data?.length && (data ? "لا توجد مجموعات. ابدأ بمجموعة جذرية مثل الأصول الثابتة، ثم فرعية مثل السيارات والأثاث." : "جاري التحميل...")}>
        {data && treeOf(data).map(g => { const next = Math.max(g.currentSeq + g.increment, g.firstNumber); return (
          <tr key={g.id} className="border-t"><td className="p-2 font-mono">{g.code}</td><td className="p-2 font-semibold" style={{ paddingRight: `${0.5 + (g.level - 1) * 1.5}rem` }}>{g.level > 1 && <span className="text-muted-foreground">↳ </span>}{g.name}</td><td className="p-2">{g.parentId ? `فرعي، مستوى ${g.level}` : "جذري"}</td>
            <td className="p-2" dir="ltr">{g.autoSerial ? `${sample(g)} - ${String(g.lastNumber).padStart(g.digits, "0")}` : "يدوي"}</td><td className="p-2 font-mono" dir="ltr">{g.autoSerial ? (next > g.lastNumber ? "انتهت" : String(next).padStart(g.digits, "0")) : "-"}</td>
            <td className="p-2">{g.assets}</td><td className="p-2"><Badge tone={g.isActive ? "ok" : "off"}>{g.isActive ? "نشطة" : "موقوفة"}</Badge></td>
            <td className="p-2"><div className="flex gap-1"><Button size="icon" variant="ghost" aria-label={`مجموعة تحت ${g.name}`} title="إضافة مجموعة فرعية" onClick={() => setEditing(NEW_GROUP(g.id))}><Plus className="h-4 w-4" /></Button><Button size="icon" variant="ghost" aria-label={`تعديل ${g.name}`} onClick={() => setEditing(g)}><Pencil className="h-4 w-4" /></Button>{!g.assets && !g.children && <Button size="icon" variant="ghost" className="text-destructive" aria-label={`حذف ${g.name}`} onClick={() => { if (window.confirm(`حذف المجموعة ${g.name}؟`)) remove.mutate({ id: g.id }); }}><Trash2 className="h-4 w-4" /></Button>}</div></td></tr>
        ); })}
      </ListTable>
    </Page>
  );
}

// ── The asset file ──
type AssetForm = { id?: number; code: string; name: string; name2: string; groupId: number | null; warehouseId: number | null; costCenter: string; expenseCostCenter: string; serialNo: string; location: string; custodian: string; supplier: string; purchaseRef: string; purchaseDate: string; startDate: string; cost: number; salvage: number; lifeMonths: number; notes: string; method: "straight" | "declining"; rate: number | null; basis: "day" | "month" | "usage"; usageRate: number; usageMax: number; hourCost: number; idleAccountId: number | null; idleCostCenter: string; extraText: string; extraValues: string[];
  assetAccountId: number | null; accumulatedAccountId: number | null; expenseAccountId: number | null; resultAccountId: number | null; manufacturerNo: string; warrantyDate: string | null; warrantyTerms: string; insurancePolicy: string; insuranceExpiry: string | null; marketValue: number };
const NEW_ASSET = (): AssetForm => ({ code: "", name: "", name2: "", groupId: null, warehouseId: null, costCenter: "", expenseCostCenter: "", serialNo: "", location: "", custodian: "", supplier: "", purchaseRef: "", purchaseDate: today(), startDate: today(), cost: 0, salvage: 0, lifeMonths: 60, method: "straight", rate: null, basis: "day", usageRate: 0, usageMax: 0, hourCost: 0, idleAccountId: null, idleCostCenter: "", extraText: "", extraValues: [], notes: "",
  assetAccountId: null, accumulatedAccountId: null, expenseAccountId: null, resultAccountId: null, manufacturerNo: "", warrantyDate: null, warrantyTerms: "", insurancePolicy: "", insuranceExpiry: null, marketValue: 0 });
const OptionalDate = ({ label, value, onChange }: { label: string; value: string | null; onChange: (value: string | null) => void }) => <DateField label={label} value={value ?? ""} onChange={v => onChange(v || null)} />;

export function AssetWindow({ id, records, onNew, onClose }: { id?: number; records?: FormRecords; onNew?: () => void; onClose: () => void }) {
  const utils = trpc.useUtils(); const { data: groups } = trpc.fixedAssets.groups.useQuery();
  const { data: stored } = trpc.fixedAssets.get.useQuery({ id: id! }, { enabled: !!id });
  const [typed, setForm] = useState<AssetForm | null>(id ? null : NEW_ASSET());
  const form = typed ?? (stored ? { ...stored } : null); const set = (values: Partial<AssetForm>) => setForm({ ...form!, ...values });
  const save = trpc.fixedAssets.saveAsset.useMutation({ onSuccess: async r => { toast.success(`تم حفظ الأصل ${r.code}`); await utils.fixedAssets.invalidate(); onClose(); }, onError: failed });
  const [copied, setCopied] = useState(false); const locked = !copied && !!stored?.locked; const [autoCode, setAutoCode] = useState("");
  /** «نسخة»: this asset as a new one: the group's next code, its own accounts left to be opened for it, no photos or balances. */
  const duplicate = () => {
    if (!form) return; setCopied(true);
    setForm({ ...form, id: undefined, code: "", name: `نسخة من ${form.name}`.slice(0, 200), assetAccountId: null, accumulatedAccountId: null });
    if (form.groupId) void utils.fixedAssets.nextCode.fetch({ groupId: form.groupId }, { staleTime: 0 }).then(r => { setAutoCode(r.code); setForm(now => (now && !now.id && !now.code ? { ...now, code: r.code } : now)); }).catch(() => undefined);
    toast.info("نسخة من الأصل: عدّل ما يلزم ثم احفظ");
  };
  /** A group's defaults, each from the nearest group up the tree that has it. */
  const pickGroup = (groupId: number | null) => {
    const chain: Group[] = []; for (let g = groups?.find(x => x.id === groupId); g && chain.length < 20; g = groups?.find(x => x.id === g!.parentId)) chain.push(g);
    const first = <K extends keyof Group>(key: K) => chain.find(g => g[key])?.[key] ?? null; const g = chain[0];
    set({ groupId, ...(g && !locked ? { lifeMonths: g.lifeMonths, salvage: Math.round(form!.cost * g.salvagePercent) / 100 } : {}),
      ...(form!.id ? {} : { assetAccountId: first("assetAccountId") as number | null, accumulatedAccountId: first("accumulatedAccountId") as number | null, expenseAccountId: first("expenseAccountId") as number | null, resultAccountId: first("resultAccountId") as number | null }) });
  };
  /** A new asset takes its group's next number when chosen, unless the user typed one of their own. */
  const pickGroupAndCode = (groupId: number | null) => {
    pickGroup(groupId); if (form!.id || !groupId || (form!.code && form!.code !== autoCode)) return;
    void utils.fixedAssets.nextCode.fetch({ groupId }, { staleTime: 0 }).then(r => { setAutoCode(r.code); setForm(now => (now && (!now.code || now.code === autoCode) ? { ...now, code: r.code } : now)); }).catch(() => undefined);
  };
  if (!form) return null;
  const group = groups?.find(g => g.id === form.groupId);
  /** What is to be depreciated over the life: the cost the asset stands at (its accounts count too), less its salvage. */
  const worth = Math.max(0, (stored?.standing.cost ?? form.cost) - form.salvage); const lifeHours = form.usageRate * form.lifeMonths * 30.44;
  return (
    <FormWindow wide records={copied ? undefined : records} onNew={onNew} onDuplicate={form.id ? duplicate : undefined} icon={Building2} title={form.id ? `ملف الأصل ${stored?.code ?? ""}` : "إضافة أصل ثابت"} hint={locked ? "للأصل مستندات مرحّلة: التكلفة والعمر والخردة تتغير بمستند خصائص أصل ثابت." : "يُسجَّل الأصل بتكلفته. قيد شرائه يكون من فاتورة المشتريات أو سند الصرف على حساب الأصل."} saving={save.isPending}
      onClose={onClose} onSubmit={() => { if (!form.groupId) return void toast.error("اختر مجموعة الأصل"); save.mutate({ ...form, groupId: form.groupId }); }}>
      <FormTab id="main" label="البيانات الأساسية">
        <FormSection title="البيانات الرئيسية">
          <Field label="رقم المجموعة"><GroupSelect value={form.groupId} onChange={pickGroupAndCode} empty="اختر المجموعة" onlyActive disabled={locked} /></Field>
          <Field label="رقم الأصل" hint={!form.id && form.code && form.code === autoCode ? "الرقم التالي في تسلسل المجموعة، ويمكن تغييره" : "يُترك فارغًا ليُرقَّم تلقائيًا"}><Input maxLength={30} dir="ltr" value={form.code} onChange={e => set({ code: e.target.value })} /></Field>
          <Field label="اسم 1"><Input required maxLength={200} value={form.name} onChange={e => set({ name: e.target.value })} /></Field>
          <Field label="اسم 2"><Input maxLength={200} value={form.name2} onChange={e => set({ name2: e.target.value })} /></Field>
          <Field label="الفرع"><BranchSelect value={form.warehouseId} onChange={warehouseId => set({ warehouseId })} empty="بدون فرع" /></Field>
        </FormSection>
          <FormSection title="الإهلاك" hint="من تاريخ بدء الإهلاك حتى نهاية العمر، باليوم أو بالشهر.">
          <DateField label="تاريخ الشراء" disabled={locked} value={form.purchaseDate} onChange={purchaseDate => set({ purchaseDate, ...(form.startDate < purchaseDate ? { startDate: purchaseDate } : {}) })} />
          <DateField label="تاريخ بدء الإهلاك" disabled={locked} value={form.startDate} onChange={startDate => set({ startDate })} />
          {form.id && form.cost > 0 ? <Field label="التكلفة في الملف"><Input type="number" min={0} step="0.01" dir="ltr" disabled={locked} value={form.cost || ""} onChange={e => set({ cost: Number(e.target.value) })} /></Field>
            : <Field label="التكلفة ومجمع الإهلاك" hint="تُسجَّل بقيد أو سند صرف على حساب الأصل وتُحسب من الحفظ، والمجمع لأصل قديم بقيد افتتاحي. بعد أول مستند للأصل لا يتعدل قيدها ولا يُحذف ولا يُفك ترحيله إلا بعد حذف مستنداته"><p className="h-9 text-sm leading-9 text-muted-foreground">{form.id ? "من حسابات الأصل" : "بعد الحفظ، على حسابات الأصل"}</p></Field>}
          <Field label="قيمة الأصل كخردة"><Input type="number" min={0} step="0.01" dir="ltr" disabled={locked} value={form.salvage || ""} onChange={e => set({ salvage: Number(e.target.value) })} /></Field>
          <Field label="العمر الافتراضي بالأشهر" hint={form.lifeMonths && worth > 0 ? `إهلاك شهري تقريبي ${money(worth / form.lifeMonths)}` : undefined}><Input type="number" required min={1} max={1200} dir="ltr" disabled={locked} value={form.lifeMonths || ""} onChange={e => set({ lifeMonths: Number(e.target.value) })} /></Field>
          <Field label="طريقة الإهلاك" hint="وتتغير بعد ذلك بمستند خصائص أصل ثابت"><select aria-label="طريقة الإهلاك" className={FIELD} disabled={locked} value={form.method} onChange={e => set({ method: e.target.value as "straight" | "declining", rate: e.target.value === "declining" ? form.rate ?? Math.round(10000 / (form.lifeMonths / 12)) / 100 : null })}><option value="straight">القسط الثابت</option><option value="declining">القسط المتناقص</option></select></Field>
          <Field label="حساب الإهلاك" hint={form.basis === "usage" ? "آلة إنتاج: تُهلك بساعات تشغيلها في كل مستند إهلاك" : form.basis === "month" ? "كل شهر بالقسط نفسه أيًّا كان عدد أيامه، وجزء الشهر بنسبة أيامه" : "بعدد أيام كل شهر: يناير 31 يومًا وفبراير 28 يومًا"}><select aria-label="حساب الإهلاك" className={FIELD} disabled={locked} value={form.basis} onChange={e => set({ basis: e.target.value as AssetForm["basis"] })}><option value="day">باليوم</option><option value="month">بالشهر</option><option value="usage">بساعات التشغيل (آلة إنتاج)</option></select></Field>
        </FormSection>
        {form.basis === "usage" && <FormSection title="آلة إنتاج" hint={lifeHours > 0 ? `ساعات العمر المتوقعة نحو ${Math.round(lifeHours).toLocaleString("en")} ساعة${worth > 0 ? `، وإهلاك الساعة نحو ${money(worth / lifeHours)}` : ""}` : "الإهلاك بالساعات التي تعملها الآلة: إهلاك الساعة = ما بقي للإهلاك ÷ ساعات العمل الطبيعية الباقية من العمر."}>
          <Field label="معدل العمل في اليوم (ساعة)"><Input type="number" required min={0.01} max={24} step="0.01" dir="ltr" disabled={locked} value={form.usageRate || ""} onChange={e => set({ usageRate: Number(e.target.value) })} /></Field>
          <Field label="أقصى عمل في اليوم (ساعة)" hint="فارغ: 24 ساعة"><Input type="number" min={0} max={24} step="0.01" dir="ltr" value={form.usageMax || ""} onChange={e => set({ usageMax: Number(e.target.value) })} /></Field>
          <Field label="معدل التكلفة للساعة" hint="تكلفة تشغيل الساعة، تدخل في تكلفة الإنتاج"><Input type="number" min={0} step="0.01" dir="ltr" value={form.hourCost || ""} onChange={e => set({ hourCost: Number(e.target.value) })} /></Field>
          <Field label="حساب الوقت الضائع"><AccountSelect label="حساب الوقت الضائع" value={form.idleAccountId} onChange={idleAccountId => set({ idleAccountId })} /></Field>
          <Field label="م.ت الوقت الضائع"><CostCenterSelect value={form.idleCostCenter} onChange={idleCostCenter => set({ idleCostCenter })} /></Field>
          {form.method === "declining" && <Field label="نسبة الإهلاك السنوية %" hint="من القيمة الدفترية كل سنة"><Input type="number" min={0.01} max={100} step="0.01" dir="ltr" disabled={locked} value={form.rate ?? ""} onChange={e => set({ rate: e.target.value ? Number(e.target.value) : null })} /></Field>}
        </FormSection>}
        </FormTab>
      <FormTab id="accounts" label="الحسابات">
        <FormSection title="الحسابات ومراكز التكلفة" hint="الحساب الفارغ يؤخذ من المجموعة. وللأصل الجديد يُفتح عند الحفظ حسابه تحت حساب أصول مجموعته، فيصير حساب المجموعة تجميعيًا.">
          <Field label="حساب الأصول"><AccountSelect label="حساب الأصول" value={form.assetAccountId} onChange={assetAccountId => set({ assetAccountId })} empty="من المجموعة" /></Field>
          <Field label="م.ت الأصول"><CostCenterSelect value={form.costCenter} onChange={costCenter => set({ costCenter })} /></Field>
          <Field label="حساب الاستهلاك"><AccountSelect label="حساب الاستهلاك" value={form.expenseAccountId} onChange={expenseAccountId => set({ expenseAccountId })} empty="من المجموعة" /></Field>
          <Field label="م.ت المصروفات"><CostCenterSelect value={form.expenseCostCenter} onChange={expenseCostCenter => set({ expenseCostCenter })} /></Field>
          <Field label="حساب مجمع الإهلاك"><AccountSelect label="حساب مجمع الإهلاك" value={form.accumulatedAccountId} onChange={accumulatedAccountId => set({ accumulatedAccountId })} empty="من المجموعة" /></Field>
          <Field label="حساب الربح / الخسارة عند التخلص"><AccountSelect label="حساب الربح / الخسارة" value={form.resultAccountId} onChange={resultAccountId => set({ resultAccountId })} empty="من المجموعة" /></Field>
        </FormSection>
        </FormTab>
      <FormTab id="details" label="التفاصيل">
        <FormSection title="الشراء والعهدة">
          <Field label="سند الشراء"><Input maxLength={100} value={form.purchaseRef} onChange={e => set({ purchaseRef: e.target.value })} /></Field>
          <Field label="المورد"><Input maxLength={200} value={form.supplier} onChange={e => set({ supplier: e.target.value })} /></Field>
          <Field label="رقم المصنع"><Input maxLength={100} dir="ltr" value={form.manufacturerNo} onChange={e => set({ manufacturerNo: e.target.value })} /></Field>
          <Field label="رقم مسلسل"><Input maxLength={100} dir="ltr" value={form.serialNo} onChange={e => set({ serialNo: e.target.value })} /></Field>
          <Field label="أمين العهدة"><Input maxLength={150} value={form.custodian} onChange={e => set({ custodian: e.target.value })} /></Field>
          <Field label="الموقع"><Input maxLength={150} value={form.location} onChange={e => set({ location: e.target.value })} /></Field>
        </FormSection>
          <FormSection title="الضمان والتأمين والقيمة السوقية">
          <OptionalDate label="تاريخ الضمان" value={form.warrantyDate} onChange={warrantyDate => set({ warrantyDate })} />
          <Field label="شروط الضمان"><Input maxLength={300} value={form.warrantyTerms} onChange={e => set({ warrantyTerms: e.target.value })} /></Field>
          <Field label="رقم وثيقة التأمين"><Input maxLength={100} dir="ltr" value={form.insurancePolicy} onChange={e => set({ insurancePolicy: e.target.value })} /></Field>
          <OptionalDate label="انتهاء التأمين" value={form.insuranceExpiry} onChange={insuranceExpiry => set({ insuranceExpiry })} />
          <Field label="القيمة السوقية"><Input type="number" min={0} step="0.01" dir="ltr" value={form.marketValue || ""} onChange={e => set({ marketValue: Number(e.target.value) })} /></Field>
          <Field label="ملاحظات"><Input maxLength={1000} value={form.notes} onChange={e => set({ notes: e.target.value })} /></Field>
        </FormSection>
        </FormTab>
      <FormTab id="extra" label="وصف إضافي">
        <FormSection title="وصف إضافي">
          <div className="col-span-2"><Textarea aria-label="وصف إضافي" rows={4} maxLength={2000} value={form.extraText} onChange={e => set({ extraText: e.target.value })} /></div>
          {[0, 1, 2, 3, 4].map(i => <Field key={i} label={`وصف إضافي ${i + 1}`}><Input maxLength={300} value={form.extraValues[i] ?? ""} onChange={e => { const values = [0, 1, 2, 3, 4].map(k => form.extraValues[k] ?? ""); values[i] = e.target.value; set({ extraValues: values }); }} /></Field>)}
        </FormSection>
        <FormSection title="الصور" hint={form.id ? "PNG أو JPEG أو WebP. الصورة الكبيرة تُصغَّر قبل رفعها." : undefined}>
          {form.id ? <AssetPhotos assetId={form.id} /> : <p className="col-span-2 text-sm text-muted-foreground">تُرفق الصور بعد حفظ الأصل.</p>}
        </FormSection>
        </FormTab>
      {stored && !copied && (
        <FormTab id="balances" label="الأرصدة والحركات">
          <FormSection title="الأرصدة والحركات">
            <Field label="التكلفة الحالية"><b dir="ltr" className="block text-right">{money(stored.standing.cost)}</b></Field><Field label="مجمع الإهلاك"><b dir="ltr" className="block text-right">{money(stored.standing.accumulated)}</b></Field>
            <Field label="القيمة الدفترية"><b dir="ltr" className="block text-right">{money(stored.standing.bookValue)}</b></Field><Field label="آخر إهلاك حتى"><b className="block">{stored.standing.depreciatedTo ?? "لم يُهلك بعد"}</b></Field>
            {stored.standing.additions.length > 0 && <div className="col-span-2"><p className="mb-1 text-sm font-semibold">إضافات تُهلك مستقلة</p><ListTable heads={["من تاريخ", "العمر (شهر)", "نهاية العمر", "التكلفة", "مجمع الإهلاك", "القيمة الدفترية"]}>{stored.standing.additions.map(a => <tr key={a.id} className="border-t"><td className="p-2">{a.start}</td><td className="p-2">{a.lifeMonths}</td><td className="p-2">{a.endOfLife}</td><td className="p-2" dir="ltr">{money(a.cost)}</td><td className="p-2" dir="ltr">{money(a.accumulated)}</td><td className="p-2" dir="ltr">{money(a.cost - a.accumulated)}</td></tr>)}</ListTable><p className="mt-1 text-xs text-muted-foreground">داخل تكلفة الأصل ومجمعه أعلاه. ما ليس هنا من الإضافات يُهلك مع الأصل.</p></div>}
            {stored.history.length > 0 && <div className="col-span-2"><ListTable heads={["المستند", "النوع", "التاريخ", "الفترة", "المبلغ", "الحالة"]}>{stored.history.map(h => <tr key={`${h.id}`} className="border-t"><td className="p-2 font-mono">{h.number}</td><td className="p-2">{KIND_NAMES[h.kind]}</td><td className="p-2">{h.date}</td><td className="p-2">{h.from ? `${h.from} - ${h.to}` : ""}</td><td className="p-2" dir="ltr">{money(h.amount)}</td><td className="p-2"><Badge tone={h.posted ? "ok" : "draft"}>{h.posted ? "مرحّل" : "مسودة"}</Badge></td></tr>)}</ListTable></div>}
          </FormSection>
          </FormTab>
        )}
    </FormWindow>
  );
}

/** «ملف الأصول الثابتة» and «استعراض ملفات الأصول الثابتة»: the same list, on a day of one's choosing. */
export function AssetList({ browse }: { browse?: boolean }) {
  const utils = trpc.useUtils(); const [asOf, setAsOf] = useState(today()); const [group, setGroup] = useState<number | null>(null); const [branch, setBranch] = useState<number | null>(null); const [status, setStatus] = useState("active"); const [search, setSearch] = useState("");
  const { data, isLoading } = trpc.fixedAssets.list.useQuery({ asOf }); const { data: org } = trpc.orgs.currentOrg.useQuery();
  const [open, setOpen] = useState<number | "new" | null>(null);
  const remove = trpc.fixedAssets.removeAsset.useMutation({ onSuccess: () => { toast.success("تم حذف الأصل"); void utils.fixedAssets.invalidate(); }, onError: failed });
  const words = search.trim().toLowerCase();
  const list = (data ?? []).filter(a => (!group || a.groupId === group) && (!branch || a.warehouseId === branch) && (status === "all" || (status === "disposed" ? !!a.disposedOn : !a.disposedOn)) && (!words || `${a.code} ${a.name} ${a.serialNo} ${a.custodian} ${a.location}`.toLowerCase().includes(words)));
  const sum = (pick: (a: Asset) => number) => list.reduce((s, a) => s + pick(a), 0);
  const print = () => printReport({ title: browse ? "لوحة البيانات" : "ملف الأصول الثابتة", period: `حتى ${asOf}`, company: String(org?.name ?? ""), heads: ["الرمز", "الأصل", "المجموعة", "الفرع", "تاريخ الشراء", "التكلفة", "مجمع الإهلاك", "القيمة الدفترية"], rows: list.map(a => [a.code, a.name, a.groupName, a.warehouse, a.purchaseDate, a.cost, a.accumulated, a.bookValue]), totals: ["", `${list.length} أصل`, "", "", "", sum(a => a.cost), sum(a => a.accumulated), sum(a => a.bookValue)] });
  return (
    <Page>
      {open && <AssetWindow key={open} id={open === "new" ? undefined : open} records={{ ids: list.map(a => a.id), current: open === "new" ? null : open, onOpen: id => void utils.fixedAssets.get.fetch({ id }).then(() => setOpen(id)) }} onNew={browse ? undefined : () => setOpen("new")} onClose={() => setOpen(null)} />}
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="!text-xl font-bold">{browse ? "لوحة البيانات" : "ملف الأصول الثابتة"}</h1>
        <div className="flex gap-2"><Button variant="outline" disabled={!list.length} onClick={print}><Printer className="ml-1 h-4 w-4" />طباعة</Button>{!browse && <Button onClick={() => setOpen("new")}><Plus className="ml-1 h-4 w-4" />أصل جديد</Button>}</div></div>
      <Card><div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <DateField label="القيم حتى تاريخ" value={asOf} onChange={setAsOf} />
        <Field label="المجموعة"><GroupSelect value={group} onChange={setGroup} /></Field><Field label="الفرع"><BranchSelect value={branch} onChange={setBranch} /></Field>
        <Field label="الحالة"><select aria-label="الحالة" className={FIELD} value={status} onChange={e => setStatus(e.target.value)}><option value="active">قائمة</option><option value="disposed">متخلص منها</option><option value="all">الكل</option></select></Field>
        <Field label="بحث"><div className="relative"><Search className="absolute right-2 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden="true" /><Input className="h-9 pr-8" placeholder="رمز، اسم، رقم تسلسلي، عهدة" value={search} onChange={e => setSearch(e.target.value)} /></div></Field>
      </div></Card>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{([["عدد الأصول", String(list.length)], ["التكلفة", money(sum(a => a.cost))], ["مجمع الإهلاك", money(sum(a => a.accumulated))], ["القيمة الدفترية", money(sum(a => a.bookValue))]] as const).map(([label, value]) => <Card key={label} className="!p-3"><p className="text-xs text-muted-foreground">{label}</p><b className="text-lg" dir="ltr">{value}</b></Card>)}</div>
      <ListTable heads={["الرمز", "الأصل", "المجموعة", "الفرع", "تاريخ الشراء", "التكلفة", "مجمع الإهلاك", "القيمة الدفترية", "آخر إهلاك", "الحالة", ""]} empty={!list.length && (isLoading ? "جاري التحميل..." : data?.length ? "لا توجد أصول بهذه الشروط" : "لا توجد أصول بعد. ابدأ بالمجموعات ثم أضف الأصول.")}>
        {list.map(a => <tr key={a.id} className="cursor-pointer border-t hover:bg-muted/40" onDoubleClick={() => setOpen(a.id)}>
          <td className="p-2 font-mono">{a.code}</td><td className="p-2 font-semibold">{a.name}{a.serialNo && <span className="block text-[11px] font-normal text-muted-foreground" dir="ltr">{a.serialNo}</span>}</td><td className="p-2">{a.groupName}</td><td className="p-2">{a.warehouse}</td><td className="p-2">{a.purchaseDate}</td>
          <td className="p-2" dir="ltr">{money(a.cost)}</td><td className="p-2" dir="ltr">{money(a.accumulated)}</td><td className="p-2 font-semibold" dir="ltr">{money(a.bookValue)}</td><td className="p-2">{a.depreciatedTo ?? "-"}</td>
          <td className="p-2">{(() => { const [tone, text] = statusOf(a); return <Badge tone={tone}>{text}</Badge>; })()}</td>
          <td className="p-2"><div className="flex gap-1"><Button size="icon" variant="ghost" aria-label={`فتح ${a.name}`} onClick={() => setOpen(a.id)}><Pencil className="h-4 w-4" /></Button>{!browse && <Button size="icon" variant="ghost" className="text-destructive" aria-label={`حذف ${a.name}`} onClick={() => { if (window.confirm(`حذف الأصل ${a.name}؟`)) remove.mutate({ id: a.id }); }}><Trash2 className="h-4 w-4" /></Button>}</div></td></tr>)}
      </ListTable>
    </Page>
  );
}
