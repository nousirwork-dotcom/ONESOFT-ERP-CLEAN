import { trpc } from "@/shared/lib/trpc";
import { toast } from "sonner";

/** A product's sale price in each branch, in the branch's currency. Saved on leaving the box. */
export default function BranchPrices({ productId, salePrice, readOnly }: { productId: number; salePrice: string; readOnly?: boolean }) {
  const utils = trpc.useUtils();
  const { data: warehouses = [] } = trpc.warehouses.list.useQuery();
  const { data: currencies = [] } = trpc.currencies.list.useQuery();
  const { data: products = [] } = trpc.products.list.useQuery({});
  const prices = products.find(p => p.id === productId)?.branchPrices ?? {};
  const base = currencies.find(c => c.isBase);
  const save = trpc.products.setBranchPrice.useMutation({
    onSuccess: () => { toast.success("تم الحفظ"); void utils.products.list.invalidate(); },
    onError: e => { toast.error(e.message); },
  });
  if (warehouses.length === 0) return null;

  return (
    <div className="border border-slate-200 rounded">
      <div className="bg-[var(--tone-EBE7DF)] px-3 py-1.5 border-b border-[#CFCFCF]">
        <span className="text-xs font-semibold text-slate-700">سعر البيع في كل فرع</span>
        <span className="text-[11px] text-slate-500 mr-2">لو فاضي، يتحسب من السعر الأساسي بسعر الصرف.</span>
      </div>
      <table className="w-full text-sm">
        <tbody>
          {warehouses.map(branch => {
            const currency = currencies.find(c => c.code === branch.currency) ?? base;
            const rate = currency?.isBase ? 1 : Number(currency?.exchangeRate) || 1;
            const price = prices[branch.id] ?? "";
            return (
              <tr key={branch.id} className="border-b border-slate-100 last:border-0">
                <td className="px-3 py-1.5 text-slate-700">{branch.name}</td>
                <td className="px-3 py-1.5 w-40">
                  <input key={price} type="number" min="0" step="0.001" dir="ltr" defaultValue={price} disabled={readOnly || save.isPending}
                    aria-label={`سعر ${branch.name}`} placeholder={String(Number((Number(salePrice || 0) / rate).toFixed(3)))}
                    className="h-7 w-full text-sm border border-slate-300 rounded px-2 bg-white focus:outline-none focus:border-blue-500"
                    onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }}
                    onBlur={e => {
                      const next = e.target.value.trim();
                      if (next !== price) save.mutate({ id: productId, warehouseId: branch.id, price: Number(next) > 0 ? next : null });
                    }} />
                </td>
                <td className="px-3 py-1.5 w-32 text-xs text-slate-500">{currency?.nameAr}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
