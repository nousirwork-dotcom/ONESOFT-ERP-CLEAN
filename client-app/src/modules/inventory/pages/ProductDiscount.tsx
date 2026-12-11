import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { trpc } from "@/shared/lib/trpc";

const INPUT = "h-8 w-24 rounded border border-slate-300 bg-white px-2 text-xs";

/** On the product card: its own discount, the most it may be discounted, and whether rules leave it alone. Saved by itself. */
export default function ProductDiscount({ productId, readOnly }: { productId: number; readOnly: boolean }) {
  const utils = trpc.useUtils();
  const { data: products } = trpc.products.list.useQuery();
  const product = products?.find(p => p.id === productId);
  const [edited, setEdited] = useState<{ own: string; most: string; alone: boolean } | null>(null);
  const save = trpc.products.setDiscount.useMutation({
    onSuccess: async () => { toast.success("تم حفظ خصم الصنف"); await utils.products.invalidate(); setEdited(null); },
    onError: e => toast.error(e.message),
  });
  if (!product) return null;
  const form = edited ?? { own: String(Number(product.defaultDiscount)), most: product.maxDiscount === null ? "" : String(Number(product.maxDiscount)), alone: product.noPromotions };
  return (
    <div className="rounded border border-slate-200 dark:border-slate-700">
      <div className="border-b border-[#CFCFCF] bg-[var(--tone-EBE7DF)] px-3 py-1.5 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">خصم الصنف</div>
      <fieldset disabled={readOnly || save.isPending} className="flex flex-wrap items-center gap-4 p-3 text-xs">
        <label className="flex items-center gap-2">خصم افتراضي %<input type="number" min={0} max={100} step="any" className={INPUT} value={form.own} onChange={e => setEdited({ ...form, own: e.target.value })} /></label>
        <label className="flex items-center gap-2">أقصى خصم %<input type="number" min={0} max={100} step="any" placeholder="بلا حد" className={INPUT} value={form.most} onChange={e => setEdited({ ...form, most: e.target.value })} /></label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={form.alone} onChange={e => setEdited({ ...form, alone: e.target.checked })} />مستثنى من العروض والخصومات التلقائية</label>
        {edited && <Button type="button" size="sm" className="h-8 text-xs" onClick={() => save.mutate({ id: productId, defaultDiscount: Number(form.own) || 0, maxDiscount: form.most.trim() === "" ? null : Number(form.most) || 0, noPromotions: form.alone })}>حفظ الخصم</Button>}
      </fieldset>
    </div>
  );
}
