import { useMemo, useState, type ReactNode } from "react";
import { LayoutGrid, Minus, Plus, RotateCcw } from "lucide-react";
import { Button } from "@/core/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/core/ui/popover";
import { PrintScreenCheck } from "@/shared/components/PrinterPicker";
import { ALL_SETTINGS, readPosSettings, type PosSettings } from "@/shared/lib/posSettings";

/** What a cashier may arrange on this device. The register's own settings stay as they are. */
const KEYS = ["sessionTotal", "look", "barcodeLook", "orderSide", "categories", "productView", "highlight", "fly", "categoryRows", "columns", "categoryZoom", "productZoom", "lineTools", "uncategorized", "productImages", "categoryImages", "pricePlace", "showPrice", "showStock"] as const;
type View = Partial<Record<(typeof KEYS)[number], string | number | boolean>>;
const setting = (key: string) => ALL_SETTINGS.find(s => s.key === key)!;

/** The register's settings, with this device's arrangement over them. */
export function useTillView(registerId: number, settings: PosSettings) {
  const store = `onesoft_pos_view_${registerId}`;
  const [own, setOwn] = useState<View>(() => { try { const kept = JSON.parse(localStorage.getItem(store) ?? "{}"); return kept && typeof kept === "object" ? Object.fromEntries(KEYS.filter(key => Object.hasOwn(kept, key)).map(key => [key, kept[key]])) : {}; } catch { return {}; } });
  const keep = (next: View) => { setOwn(next); try { if (Object.keys(next).length) localStorage.setItem(store, JSON.stringify(next)); else localStorage.removeItem(store); } catch { /* until the till closes */ } };
  return { s: useMemo(() => readPosSettings({ ...settings, ...own }), [settings, own]), arrange: (values: View) => keep({ ...own, ...values }), reset: () => keep({}), changed: Object.keys(own).length > 0 };
}

const Part = ({ title, children }: { title: string; children: ReactNode }) => <fieldset className="border-b py-2 last:border-b-0"><legend className="float-right w-full px-3 pb-1 text-sm font-semibold">{title}</legend><div className="clear-both">{children}</div></fieldset>;
const ROW = "flex cursor-pointer items-center gap-2 px-3 py-1.5 text-sm hover:bg-muted";

/** The till's own menu for how it looks. */
export function TillViewMenu({ view, sessionTotal, scan, onScan, onCategories }: { /** Who the register shows it to, when that is this user: the device may only hide it. */ sessionTotal: string | null; view: ReturnType<typeof useTillView>; scan: boolean; onScan: (on: boolean) => void; onCategories: (place: string) => void }) {
  const { s, arrange } = view;
  const choose = (key: (typeof KEYS)[number], then?: (value: string) => void) => Object.entries(setting(key).options!).map(([value, label]) => <label key={value} className={`${ROW} ${s[key] === value ? "bg-primary/10 font-medium" : ""}`}><input type="radio" name={`till-${key}`} checked={s[key] === value} onChange={() => { arrange({ [key]: value }); then?.(value); }} />{label}</label>);
  const check = (label: string, on: boolean, put: (on: boolean) => void) => <label className={ROW}><input type="checkbox" checked={on} onChange={e => put(e.target.checked)} />{label}</label>;
  const size = (key: "categoryZoom" | "productZoom", label: string) => { const { min, max } = setting(key); const step = (by: number) => arrange({ [key]: s[key] + by, ...(key === "productZoom" ? { columns: "auto" } : {}) }); return <div className="flex items-center gap-2 px-3 py-1 text-sm"><span className="flex-1">{label}</span><Button type="button" size="icon" variant="outline" aria-label={`تصغير ${label}`} disabled={s[key] <= min!} onClick={() => step(-1)}><Minus className="h-4 w-4" /></Button><output dir="ltr" className="w-12 text-center font-semibold">{s[key]}/{max}</output><Button type="button" size="icon" variant="outline" aria-label={`تكبير ${label}`} disabled={s[key] >= max!} onClick={() => step(1)}><Plus className="h-4 w-4" /></Button></div>; };
  return (
    <Popover>
      <PopoverTrigger asChild><Button type="button" size="icon" variant="outline" aria-label="العرض" title="طريقة عرض شاشة البيع"><LayoutGrid className="h-5 w-5" /></Button></PopoverTrigger>
      <PopoverContent dir="rtl" align="end" aria-label="طريقة عرض شاشة البيع" className="w-80 overflow-y-auto p-0" style={{ maxHeight: "var(--radix-popover-content-available-height)" }}>
        <Part title="شكل الشاشة">{choose("look")}{sessionTotal && check("إظهار إجمالي مبيعات الجلسة", s.sessionTotal !== "off", on => arrange({ sessionTotal: on ? sessionTotal : "off" }))}</Part>
        <Part title="الطباعة"><PrintScreenCheck className="px-3 py-1.5 hover:bg-muted" /></Part>
        <Part title="وضع الباركود">{check("إخفاء الأصناف والفئات", scan, onScan)}{choose("barcodeLook", () => onScan(true))}</Part>
        <Part title="شاشة الطلب">{choose("orderSide")}{check("أزرار الملاحظات والخصم تحت الإجمالي", s.lineTools, lineTools => arrange({ lineTools }))}</Part>
        <Part title="أماكن الفئات">{choose("categories", onCategories)}</Part>
        <Part title="طرق عرض الأصناف">{choose("productView")}{check("تمييز الأصناف المختارة", s.highlight, highlight => arrange({ highlight }))}{check("حركة الصنف إلى الطلب عند الضغط عليه", s.fly, fly => arrange({ fly }))}{check("إظهار الأصناف التي ليس لها فئة", s.uncategorized, uncategorized => arrange({ uncategorized }))}{check("إظهار صور المنتجات", s.productImages, productImages => arrange({ productImages }))}{check("إظهار السعر", s.showPrice, showPrice => arrange({ showPrice }))}{s.showPrice && <div className="px-3 py-1 text-sm"><p className="mb-1">مكان السعر على الصنف</p><div role="radiogroup" aria-label="مكان السعر على الصنف" className="grid grid-cols-3 gap-1">{Object.entries(setting("pricePlace").options!).map(([place, label]) => <button key={place} type="button" role="radio" aria-checked={s.pricePlace === place} className={`rounded border px-1 py-1.5 text-xs focus-visible:ring-2 focus-visible:ring-ring ${s.pricePlace === place ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`} onClick={() => arrange({ pricePlace: place })}>{label}</button>)}</div></div>}{check("إظهار الرصيد", s.showStock, showStock => arrange({ showStock }))}</Part>
        <Part title="طرق عرض الفئات">{choose("categoryRows")}{check("إظهار صور الفئات", s.categoryImages, categoryImages => arrange({ categoryImages }))}</Part>
        <Part title="حجم الأيقونات">{size("categoryZoom", "الفئات")}{size("productZoom", "الأصناف")}<p className="px-3 pt-1 text-xs text-muted-foreground">1 أصغر، 8 طبيعي، 15 أكبر. عند التصغير يتسع الصف لعناصر أكثر.</p></Part>
        <div className="p-3"><Button type="button" variant="outline" className="w-full" disabled={!view.changed} onClick={() => { view.reset(); onCategories("reset"); }}><RotateCcw className="ml-1 h-4 w-4" />العودة إلى إعدادات نقطة البيع</Button><p className="pt-2 text-xs text-muted-foreground">يُحفظ هذا العرض على هذا الجهاز فقط.</p></div>
      </PopoverContent>
    </Popover>);
}
