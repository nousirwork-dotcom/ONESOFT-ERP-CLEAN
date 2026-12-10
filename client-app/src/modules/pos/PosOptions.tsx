import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { trpc, type RouterOutputs } from "@/shared/lib/trpc";
import { Box, money } from "./parts";

type Product = RouterOutputs["pos"]["till"]["products"][number];
type Option = Product["options"][number];
/** What goes on the order: the product sold (a variant, when chosen), its name with the choices, and its price with theirs. */
export type Picked = { product: Product; id: number; name: string; price: number };

/**
 * The window a product with attributes opens: its variant (size, colour) and its choices (side dishes,
 * extras), as large buttons for a touch screen. A variant not made yet is made now, when its
 * attributes make them on the first sale.
 */
export function PickOptions({ product, products, onDone, onClose }: { product: Product; products: Product[]; onDone: (picked: Picked) => void; onClose: () => void }) {
  const template = product.variantOf ? products.find(p => p.id === product.variantOf) ?? product : product;
  const variantOptions = product.variantOf ? [] : product.options.filter(o => o.createVariant !== "never");
  const choices = product.options.filter(o => o.createVariant === "never");
  const [chosen, setChosen] = useState<Record<number, number[]>>(() => Object.fromEntries(product.options.filter(o => o.display === "select" || o.display === "radio").filter(o => o.values.length === 1).map(o => [o.id, [o.values[0].id]])));
  const make = trpc.attributes.variant.useMutation(); const utils = trpc.useUtils();
  const pick = (o: Option, valueId: number) => setChosen(now => {
    const was = now[o.id] ?? [];
    if (o.display === "multi") return { ...now, [o.id]: was.includes(valueId) ? was.filter(v => v !== valueId) : [...was, valueId] };
    return { ...now, [o.id]: was[0] === valueId && !(o.required || o.createVariant !== "never") ? [] : [valueId] };
  });
  const extras = choices.flatMap(o => o.values.filter(v => chosen[o.id]?.includes(v.id)));
  const missing = [...variantOptions, ...choices.filter(o => o.required)].find(o => !chosen[o.id]?.length);
  const variantValues = variantOptions.map(o => chosen[o.id]?.[0]).filter((v): v is number => !!v);
  const variant = variantOptions.length ? products.find(p => p.variantOf === product.id && p.variantValues.length === variantValues.length && p.variantValues.every(v => variantValues.includes(v))) : undefined;
  const base = variant ?? product;
  const variantExtra = variant ? 0 : variantOptions.flatMap(o => o.values.filter(v => chosen[o.id]?.includes(v.id))).reduce((sum, v) => sum + v.extra, 0);
  const price = Math.round((base.price + variantExtra + extras.reduce((sum, v) => sum + v.extra, 0)) * 100) / 100;

  const done = async () => {
    if (missing) return void toast.error(`اختر «${missing.name}»`);
    let id = base.id; let name = base.name;
    if (variantOptions.length && !variant) {
      if (variantOptions.some(o => o.createVariant !== "dynamic")) return void toast.error("هذه التوليفة غير متاحة لهذا الصنف");
      try {
        id = (await make.mutateAsync({ productId: product.id, valueIds: variantValues })).id;
        name = `${template.name} (${variantOptions.map(o => o.values.find(v => v.id === chosen[o.id]?.[0])?.name).join("، ")})`;
        void utils.pos.till.invalidate();
      } catch (e) { return void toast.error((e as Error).message); }
    }
    onDone({ product: base, id, name: extras.length ? `${name} — ${extras.map(v => v.name).join("، ")}` : name, price });
  };

  return (
    <Box title={template.name} wide onClose={onClose} foot={<><Button type="button" className="h-11 min-w-40 text-base" disabled={make.isPending} onClick={() => void done()}>إضافة {money(price)}</Button><Button type="button" variant="outline" className="h-11" onClick={onClose}>إلغاء</Button></>}>
      {[...variantOptions, ...choices].map(o => (
        <fieldset key={o.id} className="space-y-2">
          <legend className="mb-1 text-sm font-semibold">{o.name}{(o.required || o.createVariant !== "never") && <span className="text-destructive"> *</span>}{o.display === "multi" && <span className="font-normal text-muted-foreground"> (اختيار متعدد)</span>}</legend>
          <div className="flex flex-wrap gap-2">{o.values.map(v => {
            const on = !!chosen[o.id]?.includes(v.id);
            return <button key={v.id} type="button" aria-pressed={on} onClick={() => pick(o, v.id)} className={`flex min-h-12 min-w-28 items-center justify-center gap-2 rounded-xl border-2 px-4 py-2 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring ${on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted"}`}>
              {o.display === "color" && v.color && <span aria-hidden className="h-5 w-5 rounded-full border border-black/20" style={{ background: v.color }} />}
              <span>{v.name}</span>{v.extra > 0 && <span dir="ltr" className={`text-xs ${on ? "opacity-90" : "text-muted-foreground"}`}>+{money(v.extra)}</span>}
            </button>;
          })}</div>
        </fieldset>
      ))}
    </Box>
  );
}

/** What a combo puts on the order: the meal, its name with what was chosen, its price, and the products in it with their shares. */
export type PickedCombo = { product: Product; name: string; price: number; parts: Array<{ productId: number; name: string; code: string; unit: string; share: number }> };

/**
 * A combo's window: one product from each of its groups. The meal's price is shared among them by
 * their own prices, each with its extra price on top, so each takes its part of the sale.
 */
export function PickCombo({ product, onDone, onClose }: { product: Product; onDone: (picked: PickedCombo) => void; onClose: () => void }) {
  const [chosen, setChosen] = useState<Record<number, number>>(() => Object.fromEntries(product.combo.filter(g => g.items.length === 1).map(g => [g.id, g.items[0].productId])));
  const items = product.combo.map(g => g.items.find(i => i.productId === chosen[g.id]));
  const price = Math.round((product.price + items.reduce((sum, i) => sum + (i?.extra ?? 0), 0)) * 100) / 100;
  const done = () => {
    const missing = product.combo.find(g => !chosen[g.id]); if (missing) return void toast.error(`اختر من «${missing.name}»`);
    const picked = items as NonNullable<(typeof items)[number]>[]; const own = picked.reduce((sum, i) => sum + i.price, 0);
    const alloc = picked.map(i => (own > 0 ? (product.price * i.price) / own : product.price / picked.length) + i.extra);
    const parts = picked.map((i, k) => ({ productId: i.productId, name: i.name, code: i.code, unit: i.unit, share: price > 0 ? alloc[k] / price : 1 / picked.length }));
    onDone({ product, price, name: `${product.name} — ${picked.map(i => i.name).join("، ")}`, parts });
  };
  return (
    <Box title={product.name} wide onClose={onClose} foot={<><Button type="button" className="h-11 min-w-40 text-base" onClick={done}>إضافة {money(price)}</Button><Button type="button" variant="outline" className="h-11" onClick={onClose}>إلغاء</Button></>}>
      {product.combo.map(g => (
        <fieldset key={g.id} className="space-y-2">
          <legend className="mb-1 text-sm font-semibold">{g.name}<span className="text-destructive"> *</span></legend>
          <div className="flex flex-wrap gap-2">{g.items.map(i => {
            const on = chosen[g.id] === i.productId;
            return <button key={i.productId} type="button" aria-pressed={on} onClick={() => setChosen(now => ({ ...now, [g.id]: i.productId }))} className={`flex min-h-12 min-w-28 items-center justify-center gap-2 rounded-xl border-2 px-4 py-2 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring ${on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted"}`}>
              <span>{i.name}</span>{i.extra > 0 && <span dir="ltr" className={`text-xs ${on ? "opacity-90" : "text-muted-foreground"}`}>+{money(i.extra)}</span>}
            </button>;
          })}</div>
        </fieldset>
      ))}
    </Box>
  );
}
