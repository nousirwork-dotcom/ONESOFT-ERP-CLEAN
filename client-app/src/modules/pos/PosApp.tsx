import { useEffect, useRef, useState, type ReactElement } from "react";
import { CountButton } from "./PosLists";
import { Home, Maximize, MonitorDown, ShoppingCart } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { useTabManager } from "@/core/contexts/TabManagerContext";
import PosIcon from "@/shared/components/PosIcon";
import { iconForPath } from "@/shared/lib/navRegistry";
import { installPosApp, isPosApp } from "@/shared/lib/posApp";
import { askProduct } from "@/shared/lib/askProduct";
import { mayOpen } from "@/shared/lib/rights";
import { trpc, type RouterOutputs } from "@/shared/lib/trpc";
import { useConnection, useOffline } from "./offline";
import { PosConfig, type ConfigView } from "./PosConfig";
import { PosKitchen } from "./PosKitchen";
import { PosOrders } from "./PosOrders";
import { PosProducts, type GoodsShown } from "./PosProducts";
import { PosReports, REPORTS, type ReportTab } from "./PosReports";
import PosTill from "./PosTill";
import { Box, mayLeave, money, NavMenu, when, type MenuItem } from "./parts";

const SECTIONS = { board: "لوحة البيانات", orders: "الطلبات", sessions: "الجلسات", kitchen: "المطبخ", products: "المنتجات", reports: "التقارير", config: "التهيئة" };
type Section = keyof typeof SECTIONS;
const kept = { get: () => { try { return Number(sessionStorage.getItem("onesoft_pos_session")) || null; } catch { return null; } }, set: (id: number | null) => { if (id) sessionStorage.setItem("onesoft_pos_session", String(id)); else sessionStorage.removeItem("onesoft_pos_session"); } };
const desk = (window as any).erpAPI as { setFullScreen?: (on: boolean) => void; onFullScreenChange?: (changed: (on: boolean) => void) => void } | undefined;
let full = false; desk?.onFullScreenChange?.(on => { full = on; });
export const toggleFull = () => { if (desk?.setFullScreen) desk.setFullScreen(!full); else if (document.fullscreenElement) void document.exitFullscreen(); else void document.documentElement.requestFullscreen(); };

/** The point of sale, on a screen of its own: its board and menus, and the till. */
export default function PosApp() {
  useConnection(); const { openTab, showDashboard } = useTabManager(); const [section, setSection] = useState<Section>("board"); const [visited, setVisited] = useState(() => new Set<Section>(["board"])); useEffect(() => setVisited(was => (was.has(section) ? was : new Set(was).add(section))), [section]); const [session, setSession] = useState<number | null>(kept.get); const sell = (id: number | null) => { kept.set(id); setSession(id); };
  const { data: registers } = trpc.pos.registers.useQuery(); const cooks = registers?.some(r => r.active && r.settings.kitchen);
  const [view, setView] = useState<ConfigView>("registers"); const [goods, setGoods] = useState<GoodsShown>("till"); const [report, setReport] = useState<ReportTab>("sales"); const go = (to: Section) => { if (!mayLeave()) return false; setSection(to); return true; };
  // The cashier's own program goes on with the one till that is open.
  const went = useRef(false); useEffect(() => { if (!registers || went.current) return; went.current = true; const till = registers.filter(r => r.active && r.last?.open); if (isPosApp() && !session && till.length === 1) sell(till[0].last!.id); }, [registers]);
  const install = async () => { const { done, text } = await installPosApp(); (done ? toast.success : toast.info)(text, { duration: 8_000 }); };
  const open = (path: string, label: string) => openTab(path, label, iconForPath(path));
  const settings = mayOpen("/cfg/payment-methods"); const menus: Partial<Record<Section, MenuItem[]>> = {
    reports: (Object.keys(REPORTS) as ReportTab[]).filter(key => key !== "sessions").map(key => ({ label: REPORTS[key], on: section === "reports" && report === key, run: () => { if (go("reports")) setReport(key); } })),
    config: [...([["registers", "نقاط البيع"], ["categories", "فئات نقطة البيع"], ["tables", "الطاولات"], ["notes", "نماذج الملاحظات"], ["attributes", "الخصائص"], ["combos", "خيارات التركيبات"], ["cash", "العملات المعدنية والأوراق النقدية"]] as const).map(([key, label]) => ({ label, on: section === "config" && view === key, run: () => { if (go("config")) setView(key); } })), ...[["/cfg/payment-methods", "وسائل الدفع"], ["/cfg/print-center", "مركز الطباعة"], ["/cfg/document-templates", "مصمم النماذج"], ["/cfg/messaging", "مركز الرسائل"]].filter(([path]) => mayOpen(path)).map(([path, label]) => ({ label, run: () => open(path, label) }))],
  };
  if (session) return <PosTill key={session} sessionId={session} onHome={() => { sell(null); setSection("board"); }} open={open} />;
  return (
    <div dir="rtl" className="pos-pages absolute inset-0 flex flex-col bg-background">
      <header className="flex shrink-0 flex-wrap items-center gap-1 bg-primary px-4 py-2 text-primary-foreground"><Button type="button" size="icon" variant="ghost" aria-label="العودة إلى البرنامج" title="العودة إلى البرنامج" className="!text-white hover:bg-white/15" onClick={() => { if (mayLeave()) showDashboard(); }}><Home className="h-5 w-5" /></Button><h1 className="mx-3 flex items-center gap-2 text-base font-semibold !text-white"><PosIcon className="h-7 w-7" />نقطة البيع</h1>
        <nav className="flex flex-1 flex-wrap gap-1">{(Object.keys(SECTIONS) as Section[]).filter(key => (key === "config" ? settings : key !== "kitchen" || cooks || section === "kitchen")).map(key => menus[key]?.length ? <NavMenu key={key} label={SECTIONS[key]} on={key === section} items={menus[key]!} /> : <Button key={key} type="button" variant="ghost" aria-current={key === section ? "page" : undefined} className={`!text-white hover:bg-white/15 ${key === section ? "bg-white/20" : ""}`} onClick={() => go(key)}>{SECTIONS[key]}</Button>)}</nav><Button type="button" variant="ghost" title="أيقونة تفتح نقطة البيع مباشرة" className="!text-white hover:bg-white/15" onClick={() => void install()}><MonitorDown className="ml-1 h-5 w-5" />تثبيت الكاشير</Button><Button type="button" size="icon" variant="ghost" aria-label="ملء الشاشة" title="ملء الشاشة" className="!text-white hover:bg-white/15" onClick={toggleFull}><Maximize className="h-5 w-5" /></Button></header>
      <main className="flex-1 overflow-auto p-5">{/* A section once opened stays built, hidden while another shows: going back to it is instant. */}{([
          ["board", () => <Board sell={sell} configure={() => setSection("config")} />],
          ["orders", () => <PosOrders />],
          ["sessions", () => <PosReports tab="sessions" onTab={() => undefined} only />],
          ["kitchen", () => <PosKitchen />],
          ["reports", () => <PosReports tab={report} onTab={setReport} />],
          ["config", () => <PosConfig view={view} onView={setView} />],
          ["products", () => <PosProducts shown={goods} onShown={setGoods} others={GOODS.filter(([path]) => mayOpen(path)).map(([path, label]) => ({ label, run: () => open(path, label) }))} openProduct={id => { askProduct(id); open("/inv/products", "دليل الأصناف"); }} />],
        ] as Array<[Section, () => ReactElement]>).filter(([key]) => visited.has(key)).map(([key, page]) => <div key={key} hidden={section !== key} className="h-full">{page()}</div>)}</main>
    </div>);
}

type Register = RouterOutputs["pos"]["registers"][number];
function Board({ sell, configure }: { sell: (id: number) => void; configure: () => void }) {
  const utils = trpc.useUtils(); const { data, error } = trpc.pos.registers.useQuery(undefined, { staleTime: 0, refetchInterval: 30_000 }); const [opening, setOpening] = useState<Register | null>(null); const [cash, setCash] = useState("0"); const [closing, setClosing] = useState<Register | null>(null);
  const start = trpc.pos.open.useMutation({ onSuccess: ({ id }) => { void utils.pos.registers.invalidate(); sell(id); }, onError: e => toast.error(e.message) });
  if (error) return <p role="alert" className="text-destructive">{error.message}</p>; if (!data) return <p className="text-muted-foreground">جاري التحميل...</p>; const list = data.filter(r => r.active);
  if (!list.length) return <div className="mx-auto mt-20 max-w-md space-y-4 text-center"><ShoppingCart className="mx-auto h-12 w-12 text-muted-foreground" /><p>لا توجد نقطة بيع نشطة. أضف نقطة بيع لكل كاشير، وحدد فرعها ودفترها.</p><Button type="button" onClick={configure}>إضافة نقطة بيع</Button></div>;
  return <><div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{list.map(r => { const open = r.last?.open ? r.last : null; const old = open && new Date(open.openedAt).toDateString() !== new Date().toDateString(); return (
    <article key={r.id} className="flex min-h-44 flex-col rounded-2xl border bg-card p-5"><div className="flex items-start gap-2"><div className="flex-1"><h2 className="text-lg font-semibold">{r.name}</h2><p className="text-sm text-muted-foreground">{r.warehouse}</p></div>{open && <span className={`rounded-full px-3 py-1 text-xs font-semibold ${old ? "bg-red-100 text-red-800" : "bg-green-100 text-green-800"}`}>{old ? "بحاجة إلى إغلاق" : "مفتوح"}</span>}</div>
      <dl className="my-4 grid flex-1 grid-cols-2 content-start gap-1 text-sm">{open ? <><dt className="text-muted-foreground">فتح الجلسة</dt><dd><span dir="ltr">{when(open.openedAt)}</span> {open.cashier}</dd><dt className="text-muted-foreground">مبيعات الجلسة</dt><dd><b>{money(open.totals!.net)}</b> ({open.totals!.orders} فاتورة)</dd></> : r.last ? <><dt className="text-muted-foreground">آخر إغلاق</dt><dd dir="ltr" className="text-right">{when(r.last.closedAt)}</dd><dt className="text-muted-foreground">النقد عند الإغلاق</dt><dd>{money(r.last.cash)}</dd></> : <dt className="col-span-2 text-muted-foreground">لم تُفتح من قبل</dt>}</dl>
      <div className="flex gap-2">{open ? <><Button type="button" onClick={() => sell(open.id)}>متابعة البيع</Button><Button type="button" variant="outline" onClick={() => setClosing(r)}>إغلاق الكاشير</Button></> : <Button type="button" disabled={start.isPending} onClick={() => { if (r.settings.noOpening) start.mutate({ registerId: r.id, cash: 0 }); else { setCash("0"); setOpening(r); } }}>فتح الكاشير</Button>}</div></article>); })}</div>
    {opening && <Box title={`فتح ${opening.name}`} onClose={() => setOpening(null)}><form className="space-y-4" onSubmit={e => { e.preventDefault(); start.mutate({ registerId: opening.id, cash: Number(cash) || 0 }); }}><label className="block space-y-1 text-sm"><span>الرصيد الافتتاحي في الصندوق</span><Input autoFocus type="number" min={0} step="0.01" dir="ltr" className="h-12 text-lg" value={cash} onFocus={e => e.target.select()} onChange={e => setCash(e.target.value)} /></label><CountButton onTotal={total => setCash(String(total))} /><Button type="submit" disabled={start.isPending}>فتح الكاشير</Button></form></Box>}
    {closing && <CloseSession registerId={closing.id} sessionId={closing.last!.id} name={closing.name} counting={!closing.settings.noCounting} onClose={() => setClosing(null)} onDone={() => setClosing(null)} />}</>;
}

export function CloseSession({ sessionId, registerId, name, counting, onClose, onDone }: { registerId: number; sessionId: number; name: string; counting: boolean; onClose: () => void; onDone: () => void }) {
  const utils = trpc.useUtils(); const { data, error } = trpc.pos.session.useQuery({ sessionId }, { staleTime: 0, gcTime: 0, retry: false }); const [counted, setCounted] = useState(""); const [note, setNote] = useState(""); const value = Number(counted); const typed = counted.trim() !== "" && value >= 0;
  const close = trpc.pos.close.useMutation({ onSuccess: r => { if (Math.abs(r.difference) > 0.005) toast.warning(`تم إغلاق الكاشير. ${r.difference < 0 ? "عجز" : "زيادة"}: ${money(Math.abs(r.difference))}`); else toast.success("تم إغلاق الكاشير"); if (r.entryNumber) toast.success(`تم تسجيل قيد الفرق ${r.entryNumber}`); else if (r.entryError) toast.error("تعذر تسجيل قيد الفرق", { description: r.entryError, duration: 15_000 }); void utils.pos.invalidate(); onDone(); }, onError: e => toast.error(e.message) });
  // Their money is in this drawer.
  const waiting = useOffline().waiting.filter(one => one.registerId === registerId).length; if (waiting) return <Box title={`إغلاق ${name}`} onClose={onClose}><p role="alert">توجد فواتير بيع دون اتصال لم تُرفع بعد ({waiting}). ارفعها من شاشة البيع قبل إغلاق الكاشير.</p></Box>;
  return <Box title={`إغلاق ${name}`} onClose={onClose}>{error && <p role="alert" className="text-destructive">{error.message}</p>}{data && <form className="space-y-4" onSubmit={e => { e.preventDefault(); close.mutate({ sessionId, counted: counting ? value : null, note }); }}>
    <dl className="grid grid-cols-2 gap-2 text-sm">{[["عدد الفواتير", String(data.totals.orders)], ["المرتجعات", money(data.totals.returned)], ["صافي المبيعات", money(data.totals.net)], ...data.totals.methods.map(m => [m.name, money(m.amount)]), ["الرصيد الافتتاحي", money(data.opening)], ["النقد المتوقع في الصندوق", money(data.expected)]].map(([label, text]) => <div key={label} className="contents"><dt className="text-muted-foreground">{label}</dt><dd className="font-semibold">{text}</dd></div>)}</dl>{data.held > 0 && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">توجد طلبات معلقة ({data.held}). أكملها أو ألغها قبل الإغلاق.</p>}
    {counting && <label className="block space-y-1 text-sm"><span>المبلغ الموجود في الصندوق</span><span className="flex items-center gap-2"><Input autoFocus type="number" min={0} step="0.01" dir="ltr" className="h-12 text-lg" value={counted} onChange={e => setCounted(e.target.value)} /><CountButton onTotal={total => setCounted(String(total))} /></span>{typed && Math.abs(value - data.expected) > 0.005 && <span className="font-semibold text-destructive">{value < data.expected ? "عجز" : "زيادة"}: {money(Math.abs(value - data.expected))}</span>}</label>}<label className="block space-y-1 text-sm"><span>ملاحظة</span><Input maxLength={500} value={note} onChange={e => setNote(e.target.value)} /></label><Button type="submit" disabled={close.isPending || data.held > 0 || (counting && !typed)}>إغلاق الكاشير</Button></form>}</Box>;
}

/** Other screens about products. */
const GOODS = [["/inv/groups", "مجموعات الأصناف"], ["/inv/units", "وحدات الأصناف"], ["/cfg/discounts", "الخصومات والعروض"], ["/cfg/loyalty", "برنامج الولاء"], ["/inv/stock-reports", "تقارير المخزون"]];
