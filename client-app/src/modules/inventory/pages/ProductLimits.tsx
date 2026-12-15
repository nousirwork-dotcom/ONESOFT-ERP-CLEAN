import { useDeferredValue, useMemo, useState } from "react";
import { Ban, EyeOff, RotateCcw, Search, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/core/ui/alert-dialog";
import { ListTable } from "@/shared/components/FormWindow";
import { sameTarget, type UseLimit } from "@/shared/lib/productLimits";
import { trpc } from "@/shared/lib/trpc";
import { fmtDate } from "@/shared/utils/dateUtils";

const SHOWN = 300;
const SELECT = "h-9 rounded-md border border-input bg-background px-2 text-sm";
const VIEWS = { all: "الكل", free: "بلا قيود", stop: "الموقوفة", hide: "المخفية" } as const;
type View = keyof typeof VIEWS;
const KINDS = [["stop", "توقيف", "يراه في البحث، ولا يستطيع بيعه أو شراءه."], ["hide", "إخفاء", "لا يظهر له إطلاقًا، لا في القوائم ولا في البحث ولا بالباركود."]] as const;
const TARGETS = [["all", "الكل"], ["users", "بائعون محددون"], ["branches", "فروع محددة"]] as const;
type Target = typeof TARGETS[number][0];

/** The limits on products, and who they are on, by name. */
function useLimits() {
  const { data = [], isLoading } = trpc.products.limits.useQuery(undefined, { staleTime: 0 });
  const { data: users = [] } = trpc.users.listBasic.useQuery(undefined, { staleTime: 60_000 });
  const { data: branches = [] } = trpc.warehouses.list.useQuery(undefined, { staleTime: 60_000 });
  const byProduct = useMemo(() => new Map(data.map(row => [row.productId, row.limits])), [data]);
  const nameOf = (limit: UseLimit) => (limit.userId !== null ? users.find(u => u.id === limit.userId)?.name ?? `مستخدم #${limit.userId}` : limit.warehouseId !== null ? branches.find(b => b.id === limit.warehouseId)?.name ?? `فرع #${limit.warehouseId}` : "الكل");
  return { byProduct, nameOf, isLoading, users: users.map(u => ({ id: u.id, name: u.name || u.username })), branches: branches.map(b => ({ id: b.id, name: b.name })) };
}

/** Ticks in the window itself: a list opened over it would open behind it. */
function Ticks({ label, options, value, onChange }: { label: string; options: Array<{ id: number; name: string }>; value: number[]; onChange: (value: number[]) => void }) {
  return (
    <div role="group" aria-label={label} className="max-h-40 overflow-y-auto rounded-md border bg-background p-2">
      {!options.length && <p className="text-xs text-muted-foreground">لا يوجد</p>}
      {options.map(option => (
        <label key={option.id} className="flex items-center gap-2 py-0.5 text-sm">
          <input type="checkbox" checked={value.includes(option.id)} onChange={e => onChange(e.target.checked ? [...value, option.id] : value.filter(id => id !== option.id))} /> {option.name}
        </label>
      ))}
    </div>
  );
}

/** Taking limits off: all of some products', or one. */
function useClear(onDone?: () => void) {
  const utils = trpc.useUtils();
  return trpc.products.clearLimits.useMutation({ onSuccess: async () => { toast.success("أُلغي القيد، وعاد الصنف إلى الاستخدام"); await utils.products.invalidate(); onDone?.(); }, onError: e => toast.error(e.message) });
}

/** One limit, and taking it off. */
function LimitChip({ limit, name, busy, onClear }: { limit: UseLimit; name: string; busy: boolean; onClear: () => void }) {
  const Icon = limit.kind === "hide" ? EyeOff : Ban; const kind = limit.kind === "hide" ? "مخفي عن" : "موقوف على";
  return (
    <span title={[limit.reason, limit.by, limit.at && fmtDate(limit.at)].filter(Boolean).join(" - ")} className="inline-flex items-center gap-1 rounded-full border border-destructive/30 bg-destructive/5 py-0.5 pl-1 pr-2 text-xs text-destructive">
      <Icon className="h-3 w-3" aria-hidden /> {kind} {name}{limit.reason && <span className="text-muted-foreground">({limit.reason})</span>}
      <button type="button" disabled={busy} aria-label={`إلغاء: ${kind} ${name}`} className="rounded-full p-0.5 hover:bg-destructive/15" onClick={e => { e.stopPropagation(); onClear(); }}><X className="h-3 w-3" aria-hidden /></button>
    </span>
  );
}

/** Stops products for, or hides them from, everyone, some sellers or some branches. For one product, what it has already is there too. */
export function ProductLimitsDialog({ products, onDone, onClose }: { products: Array<{ id: number; name: string }>; onDone?: () => void; onClose: () => void }) {
  const utils = trpc.useUtils();
  const { byProduct, nameOf, users, branches } = useLimits();
  const [kind, setKind] = useState<UseLimit["kind"]>("stop");
  const [target, setTarget] = useState<Target>("all");
  const [userIds, setUserIds] = useState<number[]>([]);
  const [warehouseIds, setWarehouseIds] = useState<number[]>([]);
  const [reason, setReason] = useState("");
  const clear = useClear();
  const save = trpc.products.setLimits.useMutation({
    onSuccess: async ({ count }) => { toast.success(`${kind === "stop" ? "تم توقيف" : "تم إخفاء"} ${count === 1 ? `«${products[0].name}»` : `${count} صنف`}`); await utils.products.invalidate(); onDone?.(); onClose(); },
    onError: e => toast.error(e.message),
  });
  const now = products.length === 1 ? byProduct.get(products[0].id) ?? [] : [];
  const incomplete = (target === "users" && !userIds.length) || (target === "branches" && !warehouseIds.length);
  const busy = save.isPending || clear.isPending;
  const submit = () => save.mutate({ ids: products.map(p => p.id), kind, reason, userIds: target === "users" ? userIds : [], warehouseIds: target === "branches" ? warehouseIds : [] });
  return (
    <AlertDialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
      <AlertDialogContent dir="rtl" className="max-h-[90vh] overflow-y-auto">
        <form className="grid gap-4" onSubmit={e => { e.preventDefault(); if (!incomplete) submit(); }}>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-right">توقيف أو إخفاء {products.length === 1 ? `الصنف «${products[0].name}»` : `${products.length} صنف`}</AlertDialogTitle>
            <AlertDialogDescription className="text-right leading-7">يسري على فواتير البيع والشراء وعروض الأسعار والأوامر ونقطة البيع. وتبقى المردودات وسندات المخزون والجرد كما هي.</AlertDialogDescription>
          </AlertDialogHeader>
          {now.length > 0 && <div className="flex flex-wrap gap-1.5">{now.map(limit => <LimitChip key={`${limit.userId}/${limit.warehouseId}`} limit={limit} name={nameOf(limit)} busy={busy} onClear={() => clear.mutate({ ids: [products[0].id], target: { userId: limit.userId, warehouseId: limit.warehouseId } })} />)}</div>}
          <div role="radiogroup" aria-label="النوع" className="grid grid-cols-2 gap-2">
            {KINDS.map(([value, label, hint]) => (
              <label key={value} className={`flex cursor-pointer gap-2 rounded-xl border p-3 text-sm ${kind === value ? "border-primary bg-primary/5" : "bg-card"}`}>
                <input type="radio" name="limit-kind" className="mt-1" checked={kind === value} onChange={() => setKind(value)} /><span><b className="block">{label}</b><span className="text-xs leading-5 text-muted-foreground">{hint}</span></span>
              </label>
            ))}
          </div>
          <fieldset className="grid gap-2">
            <legend className="mb-1.5 text-sm font-semibold">على من؟</legend>
            <div className="flex flex-wrap gap-4">{TARGETS.map(([value, label]) => <label key={value} className="flex items-center gap-1.5 text-sm"><input type="radio" name="limit-target" checked={target === value} onChange={() => setTarget(value)} /> {label}</label>)}</div>
            {target === "users" && <Ticks label="البائعون" options={users} value={userIds} onChange={setUserIds} />}
            {target === "branches" && <Ticks label="الفروع" options={branches} value={warehouseIds} onChange={setWarehouseIds} />}
          </fieldset>
          <label className="grid gap-1 text-sm">السبب (اختياري)<Input maxLength={300} value={reason} onChange={e => setReason(e.target.value)} placeholder={kind === "stop" ? "يظهر للبائع عند اختيار الصنف" : "ملاحظة للإدارة، لا يراها البائع"} /></label>
          <AlertDialogFooter className="gap-2 sm:justify-start">
            <Button type="submit" variant="destructive" disabled={busy || incomplete}>{save.isPending ? "جارٍ الحفظ..." : kind === "stop" ? "توقيف" : "إخفاء"}</Button>
            <AlertDialogCancel disabled={busy}>رجوع</AlertDialogCancel>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** «توقيف وإخفاء الأصناف»: ticks products and limits them together. */
export default function ProductLimits() {
  const { data: products = [], isLoading, error } = trpc.products.list.useQuery();
  const { data: groups = [] } = trpc.productGroups.list.useQuery();
  const { byProduct, nameOf, users, branches } = useLimits();
  const [view, setView] = useState<View>("all");
  const [groupId, setGroupId] = useState(0);
  /** Those limited for one seller or branch: "u5", "b2". */
  const [whom, setWhom] = useState("");
  const [search, setSearch] = useState("");
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const [limiting, setLimiting] = useState(false);
  const clear = useClear(() => setTicked(new Set()));

  const wanted = useDeferredValue(search.trim().toLowerCase());
  const found = useMemo(() => products.filter(p => {
    const limits = byProduct.get(p.id) ?? [];
    const of = whom ? limits.filter(l => sameTarget(l, { userId: whom[0] === "u" ? Number(whom.slice(1)) : null, warehouseId: whom[0] === "b" ? Number(whom.slice(1)) : null })) : limits;
    return (view === "all" ? !whom || of.length > 0 : view === "free" ? !of.length : of.some(l => l.kind === view)) && (!groupId || p.groupId === groupId)
      && (!wanted || [p.name, p.nameEn, p.code, p.barcode].some(text => text?.toLowerCase().includes(wanted)));
  }), [products, byProduct, view, whom, groupId, wanted]);
  const chosen = products.filter(p => ticked.has(p.id)); const limited = chosen.filter(p => byProduct.has(p.id));
  const tick = (ids: number[], on: boolean) => setTicked(now => { const next = new Set(now); for (const id of ids) if (on) next.add(id); else next.delete(id); return next; });

  return (
    <div dir="rtl" className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="ml-auto flex items-center gap-2 text-lg font-bold"><Ban className="h-5 w-5 text-primary" aria-hidden /> توقيف وإخفاء الأصناف</h2>
        <Button type="button" variant="destructive" className="gap-1.5" disabled={!chosen.length} onClick={() => setLimiting(true)}><Ban className="h-4 w-4" aria-hidden /> توقيف أو إخفاء{chosen.length > 0 && ` (${chosen.length})`}</Button>
        <Button type="button" variant="outline" className="gap-1.5" disabled={!limited.length || clear.isPending} onClick={() => { if (confirm(`إلغاء كل القيود عن ${limited.length} صنف؟`)) clear.mutate({ ids: limited.map(p => p.id) }); }}><RotateCcw className="h-4 w-4" aria-hidden /> إلغاء القيود{limited.length > 0 && ` (${limited.length})`}</Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="عرض" className="inline-flex overflow-hidden rounded-md border bg-card text-sm">
          {(Object.keys(VIEWS) as View[]).map((key, i) => <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)} className={`px-3 py-1.5 ${i ? "border-r" : ""} ${view === key ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{VIEWS[key]}</button>)}
        </div>
        <select aria-label="قيود بائع أو فرع" value={whom} onChange={e => setWhom(e.target.value)} className={SELECT}>
          <option value="">كل البائعين والفروع</option>
          <optgroup label="بائع">{users.map(u => <option key={u.id} value={`u${u.id}`}>{u.name}</option>)}</optgroup>
          <optgroup label="فرع">{branches.map(b => <option key={b.id} value={`b${b.id}`}>{b.name}</option>)}</optgroup>
        </select>
        <select aria-label="مجموعة الأصناف" value={groupId} onChange={e => setGroupId(Number(e.target.value))} className={SELECT}>
          <option value={0}>كل المجموعات</option>
          {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
        <label className="relative min-w-56 flex-1"><span className="sr-only">بحث</span><Search className="pointer-events-none absolute right-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden /><Input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="الاسم أو الكود أو الباركود" className="pr-9" /></label>
      </div>
      <label className="flex w-fit items-center gap-2 text-sm"><input type="checkbox" checked={found.length > 0 && found.every(p => ticked.has(p.id))} disabled={!found.length} onChange={e => tick(found.map(p => p.id), e.target.checked)} /> تحديد كل الأصناف المعروضة ({found.length}){chosen.length > 0 && <span className="text-muted-foreground">، المحدد {chosen.length}</span>}</label>
      <ListTable heads={["", "الكود", "الصنف", "الوحدة", "القيود"]} empty={isLoading ? "جارٍ التحميل..." : error ? error.message : !found.length && "لا توجد أصناف بهذا البحث."}>
        {found.slice(0, SHOWN).map(p => (
          <tr key={p.id} className="cursor-pointer border-t" onClick={() => tick([p.id], !ticked.has(p.id))}>
            <td className="w-10 p-2" onClick={e => e.stopPropagation()}><input type="checkbox" aria-label={`تحديد ${p.name}`} checked={ticked.has(p.id)} onChange={e => tick([p.id], e.target.checked)} /></td>
            <td className="p-2 font-mono" dir="ltr">{p.code}</td><td className="p-2 font-semibold">{p.name}</td><td className="p-2">{p.unit}</td>
            <td className="p-2"><div className="flex flex-wrap gap-1">{byProduct.get(p.id)?.map(limit => <LimitChip key={`${limit.userId}/${limit.warehouseId}`} limit={limit} name={nameOf(limit)} busy={clear.isPending} onClear={() => clear.mutate({ ids: [p.id], target: { userId: limit.userId, warehouseId: limit.warehouseId } })} />) ?? <span className="text-muted-foreground">متاح للكل</span>}</div></td>
          </tr>
        ))}
      </ListTable>
      {found.length > SHOWN && <p className="text-sm text-muted-foreground">المعروض أول {SHOWN} صنف من {found.length}. استخدم البحث للوصول إلى غيرها.</p>}
      {limiting && <ProductLimitsDialog products={chosen} onDone={() => setTicked(new Set())} onClose={() => setLimiting(false)} />}
    </div>
  );
}
