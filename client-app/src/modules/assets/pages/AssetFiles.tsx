import { useState } from "react";
import { Building2, FolderTree, Pencil, Plus, Printer, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { FormSection, FormWindow, ListTable } from "@/shared/components/FormWindow";
import { trpc } from "@/shared/lib/trpc";
import { AccountSelect, Badge, BranchSelect, Card, DateField, Field, FIELD, GroupSelect, KIND_NAMES, money, Page, printReport, today, type Asset, type Group } from "./parts";

const failed = (e: { message: string }) => toast.error(e.message);

// ── Groups ──
type GroupForm = Omit<Group, "assets" | "id"> & { id?: number };
const NEW_GROUP: GroupForm = { code: "", name: "", lifeMonths: 60, salvagePercent: 0, assetAccountId: null, accumulatedAccountId: null, expenseAccountId: null, resultAccountId: null, isActive: true };

function GroupWindow({ group, onClose }: { group: GroupForm; onClose: () => void }) {
  const utils = trpc.useUtils(); const [form, setForm] = useState(group); const set = (values: Partial<GroupForm>) => setForm(now => ({ ...now, ...values }));
  const save = trpc.fixedAssets.saveGroup.useMutation({ onSuccess: async () => { toast.success("تم حفظ المجموعة"); await utils.fixedAssets.invalidate(); onClose(); }, onError: failed });
  return (
    <FormWindow icon={FolderTree} title={form.id ? `مجموعة ${form.name}` : "مجموعة أصول جديدة"} hint="حسابات المجموعة تُستخدم في قيود كل أصولها، وعمرها وخردتها تبدأ بهما أصولها الجديدة." saving={save.isPending} onClose={onClose} onSubmit={() => save.mutate(form)}>
      <FormSection title="المجموعة">
        <Field label="الرمز"><Input required maxLength={20} value={form.code} onChange={e => set({ code: e.target.value })} /></Field>
        <Field label="الاسم"><Input required maxLength={150} value={form.name} onChange={e => set({ name: e.target.value })} /></Field>
        <Field label="العمر الإنتاجي بالأشهر" hint={`${(form.lifeMonths / 12).toFixed(1)} سنة، إهلاك سنوي ${(100 / (form.lifeMonths / 12)).toFixed(2)}%`}><Input type="number" required min={1} max={1200} dir="ltr" value={form.lifeMonths || ""} onChange={e => set({ lifeMonths: Number(e.target.value) })} /></Field>
        <Field label="قيمة الخردة % من التكلفة"><Input type="number" min={0} max={99} step="0.01" dir="ltr" value={form.salvagePercent} onChange={e => set({ salvagePercent: Number(e.target.value) })} /></Field>
      </FormSection>
      <FormSection title="الحسابات" hint="تحتاجها المجموعة لترحيل مستنداتها.">
        <Field label="حساب الأصل"><AccountSelect label="حساب الأصل" value={form.assetAccountId} onChange={assetAccountId => set({ assetAccountId })} /></Field>
        <Field label="حساب مجمع الإهلاك"><AccountSelect label="حساب مجمع الإهلاك" value={form.accumulatedAccountId} onChange={accumulatedAccountId => set({ accumulatedAccountId })} /></Field>
        <Field label="حساب مصروف الإهلاك"><AccountSelect label="حساب مصروف الإهلاك" value={form.expenseAccountId} onChange={expenseAccountId => set({ expenseAccountId })} /></Field>
        <Field label="حساب أرباح وخسائر التخلص"><AccountSelect label="حساب أرباح وخسائر التخلص" value={form.resultAccountId} onChange={resultAccountId => set({ resultAccountId })} /></Field>
      </FormSection>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.isActive} onChange={e => set({ isActive: e.target.checked })} />مجموعة نشطة</label>
    </FormWindow>
  );
}

export function AssetGroups() {
  const utils = trpc.useUtils(); const { data } = trpc.fixedAssets.groups.useQuery(); const [editing, setEditing] = useState<GroupForm | null>(null);
  const remove = trpc.fixedAssets.removeGroup.useMutation({ onSuccess: () => { toast.success("تم حذف المجموعة"); void utils.fixedAssets.invalidate(); }, onError: failed });
  return (
    <Page>
      {editing && <GroupWindow group={editing} onClose={() => setEditing(null)} />}
      <div className="flex items-center justify-between"><h1 className="!text-xl font-bold">مجموعات الأصول الثابتة</h1><Button onClick={() => setEditing(NEW_GROUP)}><Plus className="ml-1 h-4 w-4" />مجموعة جديدة</Button></div>
      <ListTable heads={["الرمز", "المجموعة", "العمر", "الخردة", "الحسابات", "الأصول", "الحالة", ""]} empty={!data?.length && (data ? "لا توجد مجموعات. ابدأ بمجموعة مثل الأثاث أو السيارات أو الأجهزة." : "جاري التحميل...")}>
        {data?.map(g => { const missing = [g.assetAccountId, g.accumulatedAccountId, g.expenseAccountId, g.resultAccountId].filter(a => !a).length; return (
          <tr key={g.id} className="border-t"><td className="p-2 font-mono">{g.code}</td><td className="p-2 font-semibold">{g.name}</td><td className="p-2">{g.lifeMonths} شهر</td><td className="p-2" dir="ltr">{g.salvagePercent}%</td>
            <td className="p-2">{missing ? <span className="text-amber-700">ناقص {missing} حساب</span> : <span className="text-emerald-700">مكتملة</span>}</td><td className="p-2">{g.assets}</td><td className="p-2"><Badge tone={g.isActive ? "ok" : "off"}>{g.isActive ? "نشطة" : "موقوفة"}</Badge></td>
            <td className="p-2"><div className="flex gap-1"><Button size="icon" variant="ghost" aria-label={`تعديل ${g.name}`} onClick={() => setEditing(g)}><Pencil className="h-4 w-4" /></Button>{!g.assets && <Button size="icon" variant="ghost" className="text-destructive" aria-label={`حذف ${g.name}`} onClick={() => { if (window.confirm(`حذف المجموعة ${g.name}؟`)) remove.mutate({ id: g.id }); }}><Trash2 className="h-4 w-4" /></Button>}</div></td></tr>
        ); })}
      </ListTable>
    </Page>
  );
}

// ── The asset file ──
type AssetForm = { id?: number; code: string; name: string; groupId: number | null; warehouseId: number | null; costCenter: string; serialNo: string; location: string; custodian: string; supplier: string; purchaseRef: string; purchaseDate: string; startDate: string; cost: number; salvage: number; lifeMonths: number; notes: string };
const NEW_ASSET = (): AssetForm => ({ code: "", name: "", groupId: null, warehouseId: null, costCenter: "", serialNo: "", location: "", custodian: "", supplier: "", purchaseRef: "", purchaseDate: today(), startDate: today(), cost: 0, salvage: 0, lifeMonths: 60, notes: "" });

export function AssetWindow({ id, onClose }: { id?: number; onClose: () => void }) {
  const utils = trpc.useUtils(); const { data: groups } = trpc.fixedAssets.groups.useQuery();
  const { data: stored } = trpc.fixedAssets.get.useQuery({ id: id! }, { enabled: !!id });
  const [typed, setForm] = useState<AssetForm | null>(id ? null : NEW_ASSET());
  const form = typed ?? (stored ? { ...stored } : null); const set = (values: Partial<AssetForm>) => setForm({ ...form!, ...values });
  const save = trpc.fixedAssets.saveAsset.useMutation({ onSuccess: async r => { toast.success(`تم حفظ الأصل ${r.code}`); await utils.fixedAssets.invalidate(); onClose(); }, onError: failed });
  const locked = !!stored?.locked;
  const pickGroup = (groupId: number | null) => { const g = groups?.find(x => x.id === groupId); set({ groupId, ...(g && !locked ? { lifeMonths: g.lifeMonths, salvage: Math.round(form!.cost * g.salvagePercent) / 100 } : {}) }); };
  if (!form) return null;
  return (
    <FormWindow wide icon={Building2} title={form.id ? `ملف الأصل ${stored?.code ?? ""}` : "أصل ثابت جديد"} hint={locked ? "للأصل مستندات مرحّلة: التكلفة والعمر والخردة تتغير بمستند خصائص أصل ثابت." : "يُسجَّل الأصل بتكلفته. قيد شرائه يكون من فاتورة المشتريات أو سند الصرف على حساب الأصل."} saving={save.isPending}
      onClose={onClose} onSubmit={() => { if (!form.groupId) return void toast.error("اختر مجموعة الأصل"); save.mutate({ ...form, groupId: form.groupId }); }}>
      <FormSection title="البيانات الأساسية">
        <Field label="الرمز" hint="يُترك فارغًا ليُرقَّم تلقائيًا"><Input maxLength={30} dir="ltr" value={form.code} onChange={e => set({ code: e.target.value })} /></Field>
        <Field label="اسم الأصل"><Input required maxLength={200} value={form.name} onChange={e => set({ name: e.target.value })} /></Field>
        <Field label="المجموعة"><GroupSelect value={form.groupId} onChange={pickGroup} empty="اختر المجموعة" onlyActive disabled={locked} /></Field>
        <Field label="الفرع"><BranchSelect value={form.warehouseId} onChange={warehouseId => set({ warehouseId })} empty="بدون فرع" /></Field>
      </FormSection>
      <FormSection title="القيمة والإهلاك" hint="القسط الثابت باليوم من تاريخ بدء الإهلاك حتى نهاية العمر.">
        <DateField label="تاريخ الشراء" disabled={locked} value={form.purchaseDate} onChange={purchaseDate => set({ purchaseDate, ...(form.startDate < purchaseDate ? { startDate: purchaseDate } : {}) })} />
        <DateField label="تاريخ بدء الإهلاك" disabled={locked} value={form.startDate} onChange={startDate => set({ startDate })} />
        <Field label="التكلفة"><Input type="number" required min={0} step="0.01" dir="ltr" disabled={locked} value={form.cost || ""} onChange={e => set({ cost: Number(e.target.value) })} /></Field>
        <Field label="قيمة الخردة"><Input type="number" min={0} step="0.01" dir="ltr" disabled={locked} value={form.salvage || ""} onChange={e => set({ salvage: Number(e.target.value) })} /></Field>
        <Field label="العمر الإنتاجي بالأشهر" hint={form.lifeMonths ? `إهلاك شهري تقريبي ${money((form.cost - form.salvage) / form.lifeMonths)}` : undefined}><Input type="number" required min={1} max={1200} dir="ltr" disabled={locked} value={form.lifeMonths || ""} onChange={e => set({ lifeMonths: Number(e.target.value) })} /></Field>
        <Field label="مركز التكلفة"><Input maxLength={100} value={form.costCenter} onChange={e => set({ costCenter: e.target.value })} /></Field>
      </FormSection>
      <FormSection title="الموقع والعهدة والشراء">
        <Field label="الرقم التسلسلي"><Input maxLength={100} dir="ltr" value={form.serialNo} onChange={e => set({ serialNo: e.target.value })} /></Field>
        <Field label="الموقع"><Input maxLength={150} value={form.location} onChange={e => set({ location: e.target.value })} /></Field>
        <Field label="المسؤول عن العهدة"><Input maxLength={150} value={form.custodian} onChange={e => set({ custodian: e.target.value })} /></Field>
        <Field label="المورد"><Input maxLength={200} value={form.supplier} onChange={e => set({ supplier: e.target.value })} /></Field>
        <Field label="مرجع الشراء" hint="رقم فاتورة الشراء أو السند"><Input maxLength={100} value={form.purchaseRef} onChange={e => set({ purchaseRef: e.target.value })} /></Field>
        <Field label="ملاحظات" wide><textarea className={`${FIELD} h-16 py-1`} maxLength={1000} value={form.notes} onChange={e => set({ notes: e.target.value })} /></Field>
      </FormSection>
      {stored && <FormSection title="الحالة الآن">
        <Field label="التكلفة الحالية"><b dir="ltr">{money(stored.standing.cost)}</b></Field><Field label="مجمع الإهلاك"><b dir="ltr">{money(stored.standing.accumulated)}</b></Field>
        <Field label="القيمة الدفترية"><b dir="ltr">{money(stored.standing.bookValue)}</b></Field><Field label="آخر إهلاك حتى"><b>{stored.standing.depreciatedTo ?? "لم يُهلك بعد"}</b></Field>
        {stored.history.length > 0 && <div className="col-span-2"><ListTable heads={["المستند", "النوع", "التاريخ", "الفترة", "المبلغ", "الحالة"]}>{stored.history.map(h => <tr key={`${h.id}`} className="border-t"><td className="p-2 font-mono">{h.number}</td><td className="p-2">{KIND_NAMES[h.kind]}</td><td className="p-2">{h.date}</td><td className="p-2">{h.from ? `${h.from} - ${h.to}` : ""}</td><td className="p-2" dir="ltr">{money(h.amount)}</td><td className="p-2"><Badge tone={h.posted ? "ok" : "draft"}>{h.posted ? "مرحّل" : "مسودة"}</Badge></td></tr>)}</ListTable></div>}
      </FormSection>}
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
  const print = () => printReport({ title: browse ? "استعراض ملفات الأصول الثابتة" : "ملف الأصول الثابتة", period: `حتى ${asOf}`, company: String(org?.name ?? ""), heads: ["الرمز", "الأصل", "المجموعة", "الفرع", "تاريخ الشراء", "التكلفة", "مجمع الإهلاك", "القيمة الدفترية"], rows: list.map(a => [a.code, a.name, a.groupName, a.warehouse, a.purchaseDate, a.cost, a.accumulated, a.bookValue]), totals: ["", `${list.length} أصل`, "", "", "", sum(a => a.cost), sum(a => a.accumulated), sum(a => a.bookValue)] });
  return (
    <Page>
      {open && <AssetWindow id={open === "new" ? undefined : open} onClose={() => setOpen(null)} />}
      <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="!text-xl font-bold">{browse ? "استعراض ملفات الأصول الثابتة" : "ملف الأصول الثابتة"}</h1>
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
          <td className="p-2"><Badge tone={a.disposedOn ? "off" : a.bookValue <= a.salvage + 0.005 ? "draft" : "ok"}>{a.disposedOn ? `متخلص منه ${a.disposedOn}` : a.bookValue <= a.salvage + 0.005 ? "مُهلك بالكامل" : "قائم"}</Badge></td>
          <td className="p-2"><div className="flex gap-1"><Button size="icon" variant="ghost" aria-label={`فتح ${a.name}`} onClick={() => setOpen(a.id)}><Pencil className="h-4 w-4" /></Button>{!browse && <Button size="icon" variant="ghost" className="text-destructive" aria-label={`حذف ${a.name}`} onClick={() => { if (window.confirm(`حذف الأصل ${a.name}؟`)) remove.mutate({ id: a.id }); }}><Trash2 className="h-4 w-4" /></Button>}</div></td></tr>)}
      </ListTable>
    </Page>
  );
}
