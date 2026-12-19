import { useState, type ElementType, type ReactNode } from "react";
import {
  AlertTriangle, ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Banknote, BarChart3, CheckCircle2, ClipboardList, FileText,
  Landmark, Package, PackageMinus, Receipt, Settings, ShoppingBag, ShoppingCart, Store, TrendingDown, TrendingUp, Truck, Users, X,
} from "lucide-react";
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useTabManager } from "@/core/contexts/TabManagerContext";
import { useAuth } from "@/core/hooks/useAuth";
import { mayOpen } from "@/shared/lib/rights";
import { trpc } from "@/shared/lib/trpc";
import { formatCurrency } from "@/shared/utils/currency";

/**
 * The home page: how the business is doing today and this month, what needs
 * attention, and the usual ways in. Every figure comes from the documents.
 */

const PARTS = [
  { id: "kpis", label: "المؤشرات الرئيسية" },
  { id: "trend", label: "المبيعات والمشتريات" },
  { id: "attention", label: "يحتاج انتباهك" },
  { id: "top", label: "أكثر الأصناف مبيعًا" },
  { id: "recent", label: "آخر الفواتير" },
  { id: "parties", label: "أرصدة العملاء والموردين" },
  { id: "actions", label: "الوصول السريع" },
] as const;
type PartId = (typeof PARTS)[number]["id"];
const SHOWN = "onesoft_dashboard_parts";

function useParts() {
  const [hidden, setHidden] = useState<PartId[]>(() => { try { const kept = JSON.parse(localStorage.getItem(SHOWN) ?? "[]"); return Array.isArray(kept) ? kept : []; } catch { return []; } });
  const toggle = (id: PartId) => setHidden((now) => { const next = now.includes(id) ? now.filter((one) => one !== id) : [...now, id]; try { localStorage.setItem(SHOWN, JSON.stringify(next)); } catch { /* this visit only */ } return next; });
  return { shown: (id: PartId) => !hidden.includes(id), hidden, toggle };
}

const money = (value: number) => formatCurrency(value);
const greeting = () => { const hour = new Date().getHours(); return hour < 12 ? "صباح الخير" : "مساء الخير"; };
const today = () => new Date().toLocaleDateString("ar-EG-u-nu-latn", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

const Panel = ({ title, action, children, className = "" }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) => (
  <section className={`flex flex-col rounded-2xl border border-border bg-card p-4 shadow-sm ${className}`}>
    <header className="mb-3 flex items-center justify-between gap-2"><h2 className="!text-base font-semibold">{title}</h2>{action}</header>
    {children}
  </section>
);

function Change({ value, against }: { value: number | null; against: string }) {
  if (value === null) return <span className="text-xs text-muted-foreground">لا توجد مقارنة {against}</span>;
  const up = value >= 0; const Icon = up ? TrendingUp : TrendingDown;
  return <span className={`inline-flex items-center gap-1 text-xs font-medium ${up ? "text-emerald-700" : "text-red-700"}`}><Icon className="h-3.5 w-3.5" aria-hidden="true" /><span dir="ltr">{up ? "+" : ""}{value.toFixed(1)}%</span><span className="font-normal text-muted-foreground">{against}</span></span>;
}

function Kpi({ title, value, note, change, icon: Icon, tint, onOpen }: { title: string; value: string; note: string; change?: ReactNode; icon: ElementType; tint: string; onOpen?: () => void }) {
  const Box = onOpen ? "button" : "div";
  return (
    <Box type={onOpen ? "button" : undefined} onClick={onOpen} className="flex flex-col gap-2 rounded-2xl border border-border bg-card p-4 text-right shadow-sm transition-colors enabled:hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <div className="flex items-center justify-between gap-2"><span className="text-sm text-muted-foreground">{title}</span><span className={`flex h-9 w-9 items-center justify-center rounded-xl ${tint}`}><Icon className="h-[18px] w-[18px]" aria-hidden="true" /></span></div>
      <strong className="text-2xl font-bold leading-tight" dir="ltr">{value}</strong>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1"><span className="text-xs text-muted-foreground">{note}</span>{change}</div>
    </Box>
  );
}

function Settle({ shown, toggle, onClose }: { shown: (id: PartId) => boolean; toggle: (id: PartId) => void; onClose: () => void }) {
  return (
    <div role="dialog" aria-modal="true" aria-label="تخصيص لوحة التحكم" className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={onClose} onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between"><h2 className="!text-base font-semibold">تخصيص لوحة التحكم</h2><button type="button" autoFocus aria-label="إغلاق" className="rounded-lg p-1 hover:bg-muted" onClick={onClose}><X className="h-4 w-4" /></button></div>
        <div className="space-y-1">{PARTS.map((part) => <label key={part.id} className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-muted"><input type="checkbox" className="h-4 w-4" checked={shown(part.id)} onChange={() => toggle(part.id)} />{part.label}</label>)}</div>
        <p className="mt-3 text-xs text-muted-foreground">يُحفظ الاختيار على هذا الجهاز.</p>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { user } = useAuth(); const { openTab } = useTabManager();
  const [days, setDays] = useState<7 | 30>(7); const [settling, setSettling] = useState(false);
  const { data, isLoading, error } = trpc.dashboard.overview.useQuery({ days }, { refetchInterval: 60_000, placeholderData: (previous) => previous });
  const { shown, hidden, toggle } = useParts();
  /** A screen by its address, when this user may open it. */
  const go = (path: string, label: string, icon: ElementType) => (mayOpen(path) ? () => openTab(path, label, icon) : undefined);
  const wait = isLoading ? "..." : null;

  const attention = data ? [
    { count: data.attention.sales + data.attention.purchases + data.attention.vouchers, label: "مستندات لم تُرحَّل", hint: `مبيعات ${data.attention.sales}، مشتريات ${data.attention.purchases}، سندات ${data.attention.vouchers}`, icon: ClipboardList, open: go("/accounting/posting-center", "مركز الترحيل", ClipboardList) },
    { count: data.attention.negative, label: "أصناف رصيدها بالسالب", hint: "راجع المخزون أو سندات التوريد", icon: PackageMinus, danger: true, open: go("/inv/stock-reports", "تقارير المخزون والأصناف", BarChart3) },
    { count: data.attention.low, label: "أصناف وصلت حد الطلب", hint: "رصيدها عند الحد الأدنى أو أقل", icon: Package, open: go("/inv/stock-reports", "تقارير المخزون والأصناف", BarChart3) },
    { count: data.attention.transfers, label: "تحويلات مخزنية بانتظار الاستلام", hint: "بانتظار موافقة المخزن المستلم", icon: ArrowLeftRight, open: go("/inv/transfer-approvals", "الموافقة على سندات التحويل", ArrowLeftRight) },
    { count: data.attention.sessions, label: "جلسات نقطة بيع لم تُغلق", hint: "مفتوحة من يوم سابق", icon: Store, danger: true, open: go("/pos", "نقطة البيع", Store) },
    { count: data.customers.overLimit, label: "عملاء تجاوزوا حد الائتمان", hint: "رصيدهم أكبر من الحد المسموح", icon: AlertTriangle, danger: true, open: go("/sales/customer-balances", "أرصدة العملاء", Users) },
  ].filter((item) => item.count > 0) : [];

  const actions = [
    { label: "فاتورة مبيعات", path: "/sales/invoice", icon: Receipt },
    { label: "فاتورة مشتريات", path: "/purchases/invoices", icon: ShoppingBag },
    { label: "سند قبض", path: "/accounting/receipt", icon: ArrowDownLeft },
    { label: "سند صرف", path: "/accounting/payment", icon: ArrowUpRight },
    { label: "دليل الأصناف", path: "/inv/products", icon: Package },
    { label: "نقطة البيع", path: "/pos", icon: Store },
  ].filter((action) => mayOpen(action.path));

  const trend = (data?.trend ?? []).map((d) => ({ ...d, label: new Date(`${d.day}T12:00`).toLocaleDateString("ar-EG-u-nu-latn", { day: "numeric", month: "short" }) }));
  const quiet = trend.every((d) => !d.sales && !d.purchases);

  return (
    <div className="h-full space-y-5 overflow-auto p-4 pb-16 md:p-5 md:pb-16" dir="rtl">
      {settling && <Settle shown={shown} toggle={toggle} onClose={() => setSettling(false)} />}

      <header className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="!text-2xl font-bold">{greeting()}{user?.name ? `، ${user.name}` : ""}</h1><p className="mt-0.5 text-sm text-muted-foreground">{today()}</p></div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => setSettling(true)} className="relative flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-2 text-sm hover:bg-muted"><Settings className="h-4 w-4" aria-hidden="true" />تخصيص{hidden.length > 0 && <span className="absolute -left-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">{hidden.length}</span>}</button>
          {mayOpen("/pos") && <button type="button" onClick={() => openTab("/pos", "نقطة البيع", Store)} className="flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:brightness-110"><ShoppingCart className="h-4 w-4" aria-hidden="true" />فتح الكاشير</button>}
        </div>
      </header>

      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">تعذر تحميل لوحة التحكم: {error.message}</p>}

      {shown("kpis") && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Kpi title="مبيعات اليوم" value={wait ?? money(data!.today.total)} note={`${data?.today.count ?? 0} فاتورة، بعد المردودات`} change={data && <Change value={data.today.change} against="عن أمس" />} icon={Receipt} tint="bg-sky-100 text-sky-700" onOpen={go("/sales/transactions", "عرض المعاملات", Receipt)} />
          <Kpi title="مبيعات الشهر" value={wait ?? money(data!.month.total)} note={`${data?.month.count ?? 0} فاتورة`} change={data && <Change value={data.month.change} against="عن نفس الفترة" />} icon={TrendingUp} tint="bg-emerald-100 text-emerald-700" onOpen={go("/sales/totals-reports", "تقارير إجماليات المبيعات", BarChart3)} />
          <Kpi title="مشتريات الشهر" value={wait ?? money(data!.purchases.total)} note={`${data?.purchases.count ?? 0} فاتورة`} change={data && <Change value={data.purchases.change} against="عن نفس الفترة" />} icon={Truck} tint="bg-amber-100 text-amber-800" onOpen={go("/purchases/invoices", "فاتورة مشتريات", ShoppingBag)} />
          <Kpi title="النقدية والبنوك" value={wait ?? money(data!.cash)} note={data?.cashAccounts ? `رصيد ${data.cashAccounts} حساب صندوق وبنك` : "لا توجد حسابات صندوق أو بنك"} icon={Landmark} tint="bg-violet-100 text-violet-700" onOpen={go("/accounting/receipt", "سند قبض", ArrowDownLeft)} />
        </div>
      )}

      {(shown("trend") || shown("attention")) && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
          {shown("trend") && (
            <Panel title="المبيعات والمشتريات" className={shown("attention") ? "xl:col-span-2" : "xl:col-span-3"} action={
              <div role="group" aria-label="الفترة" className="flex overflow-hidden rounded-lg border border-border text-xs">{([7, 30] as const).map((d) => <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)} className={`px-3 py-1.5 ${days === d ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>آخر {d} يوم</button>)}</div>
            }>
              {quiet ? <div className="flex h-[230px] flex-col items-center justify-center gap-2 text-muted-foreground"><BarChart3 className="h-8 w-8 opacity-30" aria-hidden="true" /><p className="text-sm">لا توجد مبيعات أو مشتريات في الفترة</p></div> : (
                <div dir="ltr" className="h-[230px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={trend} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                      <defs><linearGradient id="dashSales" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="var(--primary)" stopOpacity={0.22} /><stop offset="95%" stopColor="var(--primary)" stopOpacity={0} /></linearGradient></defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                      <XAxis dataKey="label" reversed tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} interval="preserveStartEnd" />
                      <YAxis orientation="right" width={56} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))} />
                      <Tooltip formatter={(value, name) => [money(Number(value)), name === "sales" ? "المبيعات" : "المشتريات"]} labelStyle={{ direction: "rtl" }} contentStyle={{ borderRadius: 10, border: "1px solid var(--border)", fontSize: 12, direction: "rtl" }} />
                      <Area type="monotone" dataKey="sales" stroke="var(--primary)" strokeWidth={2} fill="url(#dashSales)" />
                      <Line type="monotone" dataKey="purchases" stroke="#d97706" strokeWidth={2} strokeDasharray="5 4" dot={false} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
              <div className="mt-2 flex items-center gap-4 text-xs text-muted-foreground"><span className="flex items-center gap-1.5"><span className="h-2 w-4 rounded-full bg-primary" />المبيعات</span><span className="flex items-center gap-1.5"><span className="h-0 w-4 border-t-2 border-dashed border-amber-600" />المشتريات</span></div>
            </Panel>
          )}
          {shown("attention") && (
            <Panel title="يحتاج انتباهك" className={shown("trend") ? "" : "xl:col-span-3"}>
              {!data ? <p className="text-sm text-muted-foreground">جاري التحميل...</p> : !attention.length ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 py-8 text-center text-emerald-700"><CheckCircle2 className="h-9 w-9" aria-hidden="true" /><p className="text-sm font-medium">لا يوجد ما يحتاج متابعة الآن</p></div>
              ) : (
                <ul className="-mx-1 divide-y divide-border">{attention.map((item) => {
                  const Row = item.open ? "button" : "div";
                  return <li key={item.label}><Row type={item.open ? "button" : undefined} onClick={item.open} className="flex w-full items-center gap-3 rounded-lg px-1 py-2.5 text-right enabled:hover:bg-muted">
                    <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${item.danger ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-800"}`}><item.icon className="h-[18px] w-[18px]" aria-hidden="true" /></span>
                    <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{item.label}</span><span className="block truncate text-xs text-muted-foreground">{item.hint}</span></span>
                    <b className={`text-lg ${item.danger ? "text-red-700" : "text-amber-800"}`}>{item.count}</b>
                  </Row></li>;
                })}</ul>
              )}
            </Panel>
          )}
        </div>
      )}

      {(shown("top") || shown("recent") || shown("parties")) && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
          {shown("top") && (
            <Panel title="أكثر الأصناف مبيعًا هذا الشهر">
              {!data?.top.length ? <p className="py-8 text-center text-sm text-muted-foreground">لا توجد مبيعات أصناف هذا الشهر</p> : (() => { const most = data.top[0].total || 1; return (
                <ol className="space-y-3">{data.top.map((p, i) => <li key={p.name} className="space-y-1">
                  <div className="flex items-center gap-2 text-sm"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">{i + 1}</span><span className="min-w-0 flex-1 truncate font-medium">{p.name}</span><span className="text-xs text-muted-foreground" dir="ltr">× {Math.round(p.quantity * 100) / 100}</span><b dir="ltr">{money(p.total)}</b></div>
                  <div dir="rtl" className="mr-8 flex h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary/70" style={{ width: `${Math.max(4, (p.total / most) * 100)}%` }} /></div>
                </li>)}</ol>); })()}
            </Panel>
          )}
          {shown("recent") && (
            <Panel title="آخر الفواتير" action={go("/sales/transactions", "عرض المعاملات", Receipt) && <button type="button" onClick={go("/sales/transactions", "عرض المعاملات", Receipt)} className="text-xs text-primary hover:underline">كل المعاملات</button>}>
              {!data?.recent.length ? <p className="py-8 text-center text-sm text-muted-foreground">لا توجد فواتير بعد</p> : (
                <ul className="-mx-1 divide-y divide-border">{data.recent.map((r) => <li key={r.id} className="flex items-center gap-3 px-1 py-2 text-sm">
                  <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 flex-1"><span className="block font-medium" dir="ltr" style={{ textAlign: "right" }}>{r.number}</span><span className="block truncate text-xs text-muted-foreground">{r.customer} · <span dir="ltr">{r.at.slice(11)}</span></span></span>
                  <span className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${r.back ? "bg-amber-100 text-amber-800" : r.posted ? "bg-emerald-100 text-emerald-800" : "bg-muted text-muted-foreground"}`}>{r.back ? "مردود" : r.posted ? "مرحّلة" : "غير مرحّلة"}</span>
                  <b dir="ltr" className="w-24 text-left">{money(r.back ? -r.total : r.total)}</b>
                </li>)}</ul>
              )}
            </Panel>
          )}
          {shown("parties") && (
            <Panel title="أرصدة العملاء والموردين">
              <div className="grid grid-cols-2 gap-3">
                {([["لنا عند العملاء", data?.customers, "/sales/customer-balances", "أرصدة العملاء", "text-sky-700"], ["علينا للموردين", data?.suppliers, "/purchases/supplier-balances", "أرصدة الموردين", "text-amber-800"]] as const).map(([title, side, path, label, ink]) => (
                  <button key={path} type="button" disabled={!mayOpen(path)} onClick={() => openTab(path, label, Users)} className="rounded-xl border border-border p-3 text-right enabled:hover:border-primary/40">
                    <span className="block text-xs text-muted-foreground">{title}</span><b className={`block text-lg ${ink}`} dir="ltr" style={{ textAlign: "right" }}>{side ? money(side.total) : "..."}</b><span className="text-xs text-muted-foreground">{side?.count ?? 0} {side === data?.customers ? "عميل" : "مورد"}</span>
                  </button>
                ))}
              </div>
              {!!data?.customers.top.length && <div className="mt-3"><p className="mb-1 text-xs font-medium text-muted-foreground">أعلى أرصدة العملاء</p><ul className="divide-y divide-border text-sm">{data.customers.top.map((c) => <li key={c.id} className="flex justify-between gap-2 py-1.5"><span className="truncate">{c.name}</span><b dir="ltr">{money(c.balance)}</b></li>)}</ul></div>}
              {data && !data.customers.count && !data.suppliers.count && <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground"><Banknote className="h-4 w-4" aria-hidden="true" />لا توجد أرصدة آجلة مستحقة.</p>}
            </Panel>
          )}
        </div>
      )}

      {shown("actions") && actions.length > 0 && (
        <section aria-label="الوصول السريع" className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          {actions.map((a) => <button key={a.path} type="button" onClick={() => openTab(a.path, a.label, a.icon)} className="flex items-center gap-2.5 rounded-xl border border-border bg-card px-4 py-3 text-sm font-medium shadow-sm hover:border-primary/40 hover:bg-primary/5"><a.icon className="h-[18px] w-[18px] text-primary" aria-hidden="true" />{a.label}</button>)}
        </section>
      )}

      {hidden.length === PARTS.length && <div className="flex flex-col items-center gap-3 py-20 text-muted-foreground"><p className="text-sm">كل أقسام اللوحة مخفية</p><button type="button" onClick={() => setSettling(true)} className="text-sm text-primary hover:underline">إظهار الأقسام</button></div>}
    </div>
  );
}
