import { useState } from "react";
import { PackageMinus } from "lucide-react";
import { toast } from "sonner";
import { Switch } from "@/core/ui/switch";
import { FormPage, FormSection, ListPicker } from "@/shared/components/FormWindow";
import { trpc, type RouterInputs, type RouterOutputs } from "@/shared/lib/trpc";

type Rule = RouterOutputs["warehouses"]["stockRule"];
/** Selling with none in stock: by branch, and products that differ from their branch. */
export default function StockRulePage() {
  const { data, error } = trpc.warehouses.stockRule.useQuery(undefined, { staleTime: 0, refetchOnWindowFocus: false });
  return data ? <RuleForm data={data} /> : <p dir="rtl" role={error ? "alert" : "status"} className="p-10 text-center">{error?.message ?? "جاري التحميل..."}</p>;
}
function RuleForm({ data }: { data: Rule }) {
  const utils = trpc.useUtils(); const [form, setForm] = useState<RouterInputs["warehouses"]["saveStockRule"]>(() => ({ branches: data.branches.filter(b => b.allowed).map(b => b.id), allowed: data.products.filter(p => p.own === true).map(p => p.id), refused: data.products.filter(p => p.own === false).map(p => p.id) })); const all = data.branches.length > 0 && data.branches.every(b => form.branches.includes(b.id));
  const save = trpc.warehouses.saveStockRule.useMutation({ onSuccess: () => { toast.success("تم الحفظ"); void utils.warehouses.invalidate(); void utils.products.invalidate(); void utils.pos.invalidate(); }, onError: e => toast.error(e.message) }); const turn = (ids: number[], on: boolean) => setForm(now => ({ ...now, branches: on ? [...new Set([...now.branches, ...ids])] : now.branches.filter(id => !ids.includes(id)) }));
  const row = (key: string | number, label: string, on: boolean, change: (on: boolean) => void) => <div key={key} className="flex items-center justify-between gap-3 rounded-xl border bg-background p-3 text-sm"><span>{label}</span><Switch aria-label={label} checked={on} onCheckedChange={change} /></div>;
  return <FormPage icon={PackageMinus} title="البيع بدون رصيد" hint="عند السماح تصبح كمية الصنف بالسالب حتى تسجيل الشراء." saving={save.isPending} onSubmit={() => save.mutate(form)}>
    <FormSection title="الفروع" hint="القاعدة العامة لكل فرع، في الفواتير ونقطة البيع وسندات الصرف.">{row("all", "كل الفروع", all, on => turn(data.branches.map(b => b.id), on))}{data.branches.map(b => row(b.id, b.name, form.branches.includes(b.id), on => turn([b.id], on)))}</FormSection>
    <FormSection title="استثناء أصناف" hint="تُطبق في كل الفروع قبل قاعدة الفرع."><ListPicker label="أصناف مسموح بيعها بدون رصيد" empty="لا يوجد" options={data.products} value={form.allowed} onChange={allowed => setForm(now => ({ ...now, allowed, refused: now.refused.filter(id => !allowed.includes(id)) }))} /><ListPicker label="أصناف ممنوع بيعها بدون رصيد" empty="لا يوجد" options={data.products} value={form.refused} onChange={refused => setForm(now => ({ ...now, refused, allowed: now.allowed.filter(id => !refused.includes(id)) }))} /></FormSection>
  </FormPage>;
}
