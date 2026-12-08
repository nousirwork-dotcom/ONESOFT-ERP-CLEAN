import { useState } from "react";
import { LayoutGrid, List, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { mayDo } from "@/shared/lib/rights";
import { trpc } from "@/shared/lib/trpc";
import { FIELD, money, Table } from "./parts";

export const GOODS_SHOWN = { till: "متاحة في نقطة البيع", all: "كل المنتجات", off: "غير متاحة" };
export type GoodsShown = keyof typeof GOODS_SHOWN;
const MOST = 300;

/** The products, with what the till shows of them. Pressing one opens its card. */
export function PosProducts({ shown, onShown, openProduct }: { shown: GoodsShown; onShown: (shown: GoodsShown) => void; openProduct: (id: number | "new") => void }) {
  const utils = trpc.useUtils(); const { data, error } = trpc.pos.goods.useQuery(undefined, { staleTime: 0 }); const { data: categories } = trpc.pos.categories.useQuery(); const [search, setSearch] = useState(""); const [category, setCategory] = useState<number>(); const [cards, setCards] = useState(true); const edits = mayDo("/inv/products", "edit");
  const put = trpc.pos.setProduct.useMutation({ onSuccess: (_r, { visible }) => toast.success(visible ? "أصبح المنتج متاحًا في نقطة البيع" : "تم إخفاء المنتج من نقطة البيع"), onSettled: () => Promise.all([utils.pos.invalidate(), utils.products.invalidate()]), onError: e => toast.error(e.message) });
  const words = search.trim().toLowerCase(); const inView = (view: GoodsShown) => (data ?? []).filter(p => view === "all" || p.visible === (view === "till")); const list = inView(shown).filter(p => (!words || [p.name, p.code, p.barcode].some(v => v.toLowerCase().includes(words))) && (!category || p.categoryId === category)); const tick = (p: (typeof list)[number]) => <label className="flex items-center gap-2 text-xs"><input type="checkbox" disabled={!edits || put.isPending} checked={p.visible} onChange={e => put.mutate({ id: p.id, visible: e.target.checked, categoryId: p.own })} />متاح في نقطة البيع</label>; const nameOf = (id: number | null) => categories?.find(c => c.id === id)?.name ?? "";
  return <div className="space-y-4"><div className="flex flex-wrap items-center gap-2">{mayDo("/inv/products", "add") && <Button type="button" onClick={() => openProduct("new")}><Plus className="ml-1 h-4 w-4" />منتج جديد</Button>}{(Object.keys(GOODS_SHOWN) as GoodsShown[]).map(key => <Button key={key} type="button" variant={shown === key ? "default" : "outline"} aria-pressed={shown === key} onClick={() => onShown(key)}>{GOODS_SHOWN[key]}{data && ` (${inView(key).length})`}</Button>)}
      <Input aria-label="بحث عن منتج" placeholder="الاسم أو الرمز أو الباركود" className="h-10 w-64" value={search} onChange={e => setSearch(e.target.value)} />{!!categories?.length && <select aria-label="الفئة" className={`${FIELD} !w-44`} value={category ?? ""} onChange={e => setCategory(Number(e.target.value) || undefined)}><option value="">كل الفئات</option>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
      <div className="mr-auto flex gap-1"><Button type="button" size="icon" variant={cards ? "default" : "outline"} aria-pressed={cards} aria-label="عرض البطاقات" title="عرض البطاقات" onClick={() => setCards(true)}><LayoutGrid className="h-4 w-4" /></Button><Button type="button" size="icon" variant={cards ? "outline" : "default"} aria-pressed={!cards} aria-label="عرض القائمة" title="عرض القائمة" onClick={() => setCards(false)}><List className="h-4 w-4" /></Button></div></div>
    {error && <p role="alert" className="text-destructive">{error.message}</p>}{!data && !error && <p className="text-muted-foreground">جاري التحميل...</p>}
    {data && (cards ? <>{!list.length && <p className="p-10 text-center text-muted-foreground">لا توجد منتجات</p>}<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{list.slice(0, MOST).map(p => <article key={p.id} className={`flex flex-col gap-3 rounded-2xl border bg-card p-4 ${p.visible ? "" : "opacity-70"}`}><button type="button" className="flex-1 rounded-lg text-right focus-visible:ring-2 focus-visible:ring-ring" onClick={() => openProduct(p.id)}><span className="block font-semibold">{p.name}</span><span className="block text-xs text-muted-foreground">{[p.code && `[${p.code}]`, nameOf(p.categoryId)].filter(Boolean).join(" ")}</span><span className="mt-2 block text-sm">السعر شامل الضريبة: <b>{money(p.price)}</b></span>{p.stock !== null && <span className={`block text-sm ${p.stock <= 0 ? "text-destructive" : ""}`}>الكمية المتاحة: {p.stock} {p.unit}</span>}</button>{tick(p)}</article>)}</div></>
      : <Table empty="لا توجد منتجات" head={["المنتج", "الرمز", "الفئة", "السعر شامل الضريبة", "الكمية المتاحة", "نقطة البيع"]} rows={list.slice(0, MOST).map(p => [<button type="button" className="text-right font-semibold hover:underline" onClick={() => openProduct(p.id)}>{p.name}</button>, p.code, nameOf(p.categoryId), money(p.price), p.stock === null ? "خدمة" : `${p.stock} ${p.unit}`, tick(p)])} />)}
    {list.length > MOST && <p className="text-center text-sm text-muted-foreground">يظهر أول {MOST} من {list.length}. استخدم البحث للوصول إلى الباقي.</p>}</div>;
}
