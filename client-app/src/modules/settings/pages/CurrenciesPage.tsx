import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Coins, Plus } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/core/ui/badge";
import { Button } from "@/core/ui/button";
import { Card } from "@/core/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { Input } from "@/core/ui/input";
import { Label } from "@/core/ui/label";
import { Switch } from "@/core/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/core/ui/table";
import { useAuth } from "@/core/hooks/useAuth";
import { useSavedForm } from "@/shared/hooks/useSavedForm";
import { trpc } from "@/shared/lib/trpc";

const EMPTY = {
  code: "", nameAr: "", nameEn: "", symbol: "", symbolIntl: "",
  exchangeRate: "", decimalPlaces: 2, isBase: false, isActive: true,
  mainUnitAr: "", subUnitAr: "", mainUnitEn: "", subUnitEn: "", branches: [] as number[],
};
type CurrencyForm = typeof EMPTY & { id?: number };

/** Rates are stored with six decimals; show only the ones that matter. */
const shortRate = (rate: string) => String(Number(rate));

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border bg-muted/20 p-4">
      <h3 className="text-sm font-semibold">{title}</h3>
      {note && <p className="mt-1 text-xs text-muted-foreground">{note}</p>}
      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">{children}</div>
    </section>
  );
}

type Branch = { id: number; name: string; currency: string | null };

function CurrencyWindow({ initial, baseCode, branches, onClose }: { initial: CurrencyForm; baseCode?: string; branches: Branch[]; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [form, setForm] = useState(initial);
  const savedForm = useSavedForm<CurrencyForm>();
  useEffect(() => { savedForm.mark(initial); }, [initial, savedForm]);
  // The base can only move by making another currency the base.
  const [wasBase, setWasBase] = useState(initial.isBase);

  const [savedBranches, setSavedBranches] = useState(initial.branches);
  const setBranches = trpc.currencies.setBranches.useMutation({ onError: e => { toast.error(e.message); } });
  const options = {
    onSuccess: async (row: { id: number; exchangeRate: string; isBase: boolean; isActive: boolean }) => {
      if (form.branches.join() !== savedBranches.join()) {
        await setBranches.mutateAsync({ id: row.id, warehouseIds: form.branches });
        setSavedBranches(form.branches);
        void Promise.all([utils.warehouses.list.invalidate(), utils.documentJournals.invalidate()]);
      }
      const saved = { ...form, id: row.id, exchangeRate: shortRate(row.exchangeRate), isBase: row.isBase, isActive: row.isActive };
      setForm(saved);
      savedForm.mark(saved);
      setWasBase(row.isBase);
      void utils.currencies.list.invalidate();
      toast.success("تم الحفظ");
    },
    onError: (e: { message: string }) => { toast.error(e.message); },
  };
  const create = trpc.currencies.create.useMutation(options);
  const update = trpc.currencies.update.useMutation(options);
  const saving = create.isPending || update.isPending || setBranches.isPending;
  // Branches already on the base currency leave it by being given another one.
  const fixed = wasBase ? savedBranches : [];
  const chooseBranches = (ids: number[]) => setForm(f => ({ ...f, branches: branches.filter(b => ids.includes(b.id) || fixed.includes(b.id)).map(b => b.id) }));
  const [scope, setScope] = useState<"none" | "all" | "custom">(
    initial.branches.length === 0 ? "none" : initial.branches.length === branches.length ? "all" : "custom");

  const save = (event: React.FormEvent) => {
    event.preventDefault();
    const { id, branches: _branches, ...fields } = form;
    if (id && savedForm.nothingToSave(form)) return;
    if (!wasBase && !(Number(form.exchangeRate) > 0)) { toast.error("سعر الصرف يجب أن يكون أكبر من صفر"); return; }
    const payload = { ...fields, exchangeRate: wasBase ? "1" : form.exchangeRate, symbolIntl: form.symbolIntl || null };
    if (id) update.mutate({ id, ...payload });
    else create.mutate(payload);
  };

  const field = (key: "code" | "symbolIntl" | "nameAr" | "nameEn" | "symbol" | "mainUnitAr" | "subUnitAr" | "mainUnitEn" | "subUnitEn", label: string, placeholder: string, extra: React.ComponentProps<typeof Input> = {}) => (
    <div className="space-y-1.5">
      <Label htmlFor={`currency-${key}`}>{label} {extra.required && <span className="text-destructive">*</span>}</Label>
      <Input id={`currency-${key}`} value={form[key]} placeholder={placeholder} {...extra}
        onChange={e => setForm(f => ({ ...f, [key]: key === "code" ? e.target.value.toUpperCase() : e.target.value }))} />
    </div>
  );

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent dir="rtl" showCloseButton={false}
        className="w-[620px] max-w-[calc(100vw-32px)] overflow-hidden rounded-2xl border-border bg-card p-0 shadow-2xl">
        <form onSubmit={save} className="flex max-h-[calc(100vh-120px)] flex-col">
          <DialogHeader className="shrink-0 border-b px-6 py-3 text-right">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary"><Coins className="h-5 w-5" /></div>
                <div>
                  <DialogTitle className="text-xl">{form.id ? "تعديل العملة" : "إضافة عملة"}</DialogTitle>
                  <p className="mt-1 text-xs text-muted-foreground">بيانات العملة وسعر صرفها في الفواتير.</p>
                </div>
              </div>
              <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label="إغلاق" className="shrink-0 text-muted-foreground hover:text-foreground">
                <span className="text-lg leading-none">×</span>
              </Button>
            </div>
          </DialogHeader>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4">
            <Section title="هوية العملة">
              {field("code", "الكود", "SAR", { required: true, maxLength: 10, dir: "ltr", className: "text-left font-mono" })}
              {field("symbol", "الرمز", "ر.س", { required: true, maxLength: 10 })}
              {field("nameAr", "الاسم بالعربي", "ريال سعودي", { required: true, maxLength: 100 })}
              {field("nameEn", "الاسم بالإنجليزي", "Saudi Riyal", { required: true, maxLength: 100, dir: "ltr", className: "text-left" })}
              {field("symbolIntl", "الرمز الدولي", "SAR", { maxLength: 10, dir: "ltr", className: "text-left" })}
            </Section>

            <Section title="السعر والحالة" note={form.isBase
              ? "العملة الأساسية سعرها 1 دائمًا، وبها تُسجَّل القيود والتكلفة والأرصدة."
              : `سعر الصرف: الوحدة الواحدة من هذه العملة تساوي كام ${baseCode ?? "من العملة الأساسية"}.`}>
              <div className="space-y-1.5">
                <Label htmlFor="currency-rate">سعر الصرف <span className="text-destructive">*</span></Label>
                <Input id="currency-rate" type="number" min="0.000001" step="0.000001" dir="ltr" className="text-left" placeholder="3.75"
                  disabled={wasBase} required={!wasBase} value={form.exchangeRate}
                  onChange={e => setForm(f => ({ ...f, exchangeRate: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="currency-decimals">المنازل العشرية</Label>
                <Input id="currency-decimals" type="number" min={0} max={8} dir="ltr" className="text-left" value={form.decimalPlaces}
                  onChange={e => setForm(f => ({ ...f, decimalPlaces: Number(e.target.value) }))} />
              </div>
              <div className="flex items-center justify-between rounded-xl border bg-background px-4 py-3">
                <Label htmlFor="currency-base" className="cursor-pointer">عملة أساسية</Label>
                <Switch id="currency-base" checked={form.isBase} disabled={wasBase}
                  onCheckedChange={isBase => setForm(f => ({ ...f, isBase, isActive: isBase || f.isActive }))} />
              </div>
              <div className="flex items-center justify-between rounded-xl border bg-background px-4 py-3">
                <Label htmlFor="currency-active" className="cursor-pointer">تظهر في الفواتير الجديدة</Label>
                <Switch id="currency-active" checked={form.isActive} disabled={form.isBase} onCheckedChange={isActive => setForm(f => ({ ...f, isActive }))} />
              </div>
            </Section>

            {branches.length > 0 && (
              <Section title="تطبيق العملة على" note="دفاتر الفروع المختارة وفواتيرها وسنداتها تفتح بهذه العملة، والقيود تتحول للعملة الأساسية.">
                <div className="col-span-2 flex flex-wrap gap-4 text-sm">
                  {([["none", "بدون فروع"], ["all", "كل الفروع"], ["custom", "اختيار مخصص"]] as const).filter(([value]) => !(wasBase && value === "none")).map(([value, label]) => (
                    <label key={value} className="flex items-center gap-2 cursor-pointer">
                      <input type="radio" name="currency-scope" checked={scope === value}
                        onChange={() => { setScope(value); if (value !== "custom") chooseBranches(value === "all" ? branches.map(b => b.id) : []); }} />
                      {label}
                    </label>
                  ))}
                </div>
                {scope === "custom" && branches.map(branch => (
                  <label key={branch.id} className="flex items-center gap-2 rounded-lg border bg-background px-3 py-2 text-sm cursor-pointer">
                    <input type="checkbox" checked={form.branches.includes(branch.id)} disabled={fixed.includes(branch.id)}
                      onChange={e => chooseBranches(e.target.checked ? [...form.branches, branch.id] : form.branches.filter(id => id !== branch.id))} />
                    {branch.name}
                    {branch.currency && branch.currency !== form.code && <span className="text-xs text-muted-foreground">({branch.currency})</span>}
                  </label>
                ))}
              </Section>
            )}

            <Section title="المبلغ بالحروف">
              {field("mainUnitAr", "الوحدة الرئيسية", "ريال", { maxLength: 50 })}
              {field("subUnitAr", "الوحدة الفرعية", "هللة", { maxLength: 50 })}
              {field("mainUnitEn", "Main unit", "Riyal", { maxLength: 50, dir: "ltr", className: "text-left" })}
              {field("subUnitEn", "Sub unit", "Halala", { maxLength: 50, dir: "ltr", className: "text-left" })}
            </Section>
          </div>

          <div className="flex shrink-0 items-center justify-start gap-2 border-t px-6 py-3">
            <Button type="submit" disabled={saving}>{saving ? "جاري الحفظ..." : "حفظ"}</Button>
            <Button type="button" variant="outline" onClick={onClose}>إلغاء</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function CurrenciesPage() {
  const utils = trpc.useUtils();
  const { user } = useAuth();
  const canEdit = user?.role === "admin" || user?.role === "superadmin";
  const listQ = trpc.currencies.list.useQuery();
  const rows = listQ.data ?? [];
  const { data: branches = [] } = trpc.warehouses.list.useQuery();
  const branchesOf = (code: string, isBase: boolean) => branches.filter(b => (b.currency ? b.currency === code : isBase));
  const [editing, setEditing] = useState<CurrencyForm | null>(null);

  const options = {
    onSuccess: () => { toast.success("تم الحفظ"); void utils.currencies.list.invalidate(); },
    onError: (e: { message: string }) => { toast.error(e.message); },
  };
  const setActive = trpc.currencies.setActive.useMutation(options);
  const remove = trpc.currencies.delete.useMutation({ ...options, onSuccess: () => { toast.success("تم حذف العملة"); void utils.currencies.list.invalidate(); } });

  const seed = trpc.currencies.seedDefaults.useMutation({ onSettled: () => { void utils.currencies.list.invalidate(); } });
  const seededRef = useRef(false);
  useEffect(() => {
    if (listQ.data?.length === 0 && !seededRef.current) { seededRef.current = true; seed.mutate(); }
  }, [listQ.data, seed]);

  const openEdit = (c: (typeof rows)[number]) => setEditing({
    id: c.id, code: c.code, nameAr: c.nameAr, nameEn: c.nameEn, symbol: c.symbol, symbolIntl: c.symbolIntl ?? "",
    exchangeRate: shortRate(c.exchangeRate), decimalPlaces: c.decimalPlaces, isBase: c.isBase, isActive: c.isActive,
    mainUnitAr: c.mainUnitAr ?? "", subUnitAr: c.subUnitAr ?? "", mainUnitEn: c.mainUnitEn ?? "", subUnitEn: c.subUnitEn ?? "",
    branches: branchesOf(c.code, c.isBase).map(b => b.id),
  });

  return (
    <div className="space-y-4" dir="rtl">
      <div className="flex justify-between items-center">
        <h3 className="font-semibold text-sm">إدارة العملات</h3>
        {canEdit && <Button className="h-8 text-sm" onClick={() => setEditing({ ...EMPTY })}><Plus className="w-3.5 h-3.5 ml-1" />إضافة عملة</Button>}
      </div>
      <Card className="border-border/50">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-xs">الكود</TableHead>
              <TableHead className="text-xs">اسم العملة عربي</TableHead>
              <TableHead className="text-xs">Currency Name</TableHead>
              <TableHead className="text-xs text-center">الرمز</TableHead>
              <TableHead className="text-xs text-center">سعر الصرف</TableHead>
              <TableHead className="text-xs text-center">العملة الأساسية</TableHead>
              <TableHead className="text-xs">الفروع</TableHead>
              <TableHead className="text-xs text-center">الحالة</TableHead>
              {canEdit && <TableHead className="text-xs">الإجراءات</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow><TableCell colSpan={9} className="text-center text-xs text-muted-foreground py-6">{listQ.isLoading ? "جاري التحميل..." : "لا توجد عملات"}</TableCell></TableRow>
            )}
            {rows.map(c => (
              <TableRow key={c.id} className={c.isActive ? undefined : "bg-muted/30 text-muted-foreground"}>
                <TableCell className="text-xs font-mono font-bold">{c.code}</TableCell>
                <TableCell className="text-xs">{c.nameAr}</TableCell>
                <TableCell className="text-xs" dir="ltr">{c.nameEn}</TableCell>
                <TableCell className="text-xs text-center font-mono">{c.symbol}</TableCell>
                <TableCell className="text-xs text-center" dir="ltr">{shortRate(c.exchangeRate)}</TableCell>
                <TableCell className="text-center">
                  {c.isBase ? <Badge className="text-xs bg-primary/10 text-primary border-primary/20">أساسية</Badge> : <span className="text-xs text-muted-foreground">—</span>}
                </TableCell>
                <TableCell className="text-xs">
                  {branches.length > 0 && branchesOf(c.code, c.isBase).length === branches.length ? "كل الفروع" : branchesOf(c.code, c.isBase).map(b => b.name).join("، ") || "—"}
                </TableCell>
                <TableCell className="text-center">
                  <Badge variant="secondary" className={`text-xs ${c.isActive ? "bg-green-50 text-green-700 border-green-200" : "bg-red-50 text-red-700 border-red-200"}`}>{c.isActive ? "نشطة" : "موقوفة"}</Badge>
                </TableCell>
                {canEdit && (
                  <TableCell>
                    <div className="flex gap-3">
                      <button className="text-primary text-xs hover:underline" onClick={() => openEdit(c)}>تعديل</button>
                      {!c.isBase && <>
                        <button className="text-amber-700 text-xs hover:underline" disabled={setActive.isPending}
                          onClick={() => setActive.mutate({ id: c.id, isActive: !c.isActive })}>{c.isActive ? "إيقاف" : "تشغيل"}</button>
                        <button className="text-destructive text-xs hover:underline" disabled={remove.isPending}
                          onClick={() => { if (window.confirm(`حذف عملة «${c.nameAr}» نهائيًا؟`)) remove.mutate({ id: c.id }); }}>حذف</button>
                      </>}
                    </div>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      {editing && <CurrencyWindow initial={editing} branches={branches} baseCode={rows.find(c => c.isBase)?.nameAr} onClose={() => setEditing(null)} />}
    </div>
  );
}
