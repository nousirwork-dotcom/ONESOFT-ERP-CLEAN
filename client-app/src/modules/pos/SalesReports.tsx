import { useState, type ReactNode } from "react";
import { ChartColumn, FileText, LayoutList, Play, Printer, SlidersHorizontal, X } from "lucide-react";
import { useAuth } from "@/core/hooks/useAuth";
import DateSegmentInput from "@/shared/components/DateSegmentInput";
import { printOut } from "@/shared/lib/print/directPrint";
import { trpc, type RouterInputs, type RouterOutputs } from "@/shared/lib/trpc";
import { today } from "./parts";

/**
 * The till's two reports, laid out and measured as in the owner's Odoo module:
 * options first, then the result, on the screen, on an 80 mm roll or on A4.
 */
export type ReportMode = "summary" | "details";
export const REPORT_NAMES: Record<ReportMode, string> = { summary: "ملخص المبيعات", details: "تفاصيل المبيعات" };
type Filters = Omit<RouterInputs["pos"]["salesReport"], "registerId">; type Report = RouterOutputs["pos"]["salesReport"];
const STATUS = { paid: ["مدفوعة", "bg-green-700"], refund: ["مرتجع", "bg-amber-600"], cancelled: ["ملغاة", "bg-red-700"] } as const;
const amount = (value: number) => `SR ${new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value || 0)}`;
const percent = (value: number) => `${value.toFixed(1)}%`; const escape = (value: unknown) => String(value ?? "").replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);

// ── On paper ──
type Paper = { mode: ReportMode; filters: Filters; report: Report; company: string; vat: string; register: string; cashier: string; user: string };
function paperOf({ mode, filters: f, report: r, company, vat, register, cashier, user }: Paper, a4: boolean): string {
  const s = r.summary; let height = 78; const title = (text: string) => { height += 10.6; return `<div class="bar section">${escape(text)}</div>`; }; const pair = (label: string, value: string, strong = false, more = "") => { height += 6.2; return `<div class="pair ${more}"><span>${escape(label)}</span>${strong ? `<strong>${escape(value)}</strong>` : `<span>${escape(value)}</span>`}</div>`; };
  const goods = (name: string, list: Report["products"]) => (list.length ? [title(name), ...list.map(g => { height += 1.5; return `<div class="goods"><span>${escape(g.name)}</span><span dir="ltr">× ${g.quantity}</span><span>${escape(amount(g.amount))}</span></div>`; }), pair("الإجمالي", amount(s.net), true, "total")] : []);
  const sold = [...goods("المبيعات حسب الفئات", r.categories), ...goods("المبيعات حسب الأصناف", r.products)]; height += (r.categories.length + r.products.length) * 6.2;
  const body = mode === "summary" ? [
    title("ملخص المبيعات"), pair("إجمالي المبيعات", amount(s.gross), true), pair("عدد الطلبات", String(s.orders), true), pair("متوسط قيمة الطلب", amount(s.average)), pair("الضريبة", amount(s.tax)),
    title("خصومات الطلبات"), pair("إجمالي الخصومات", amount(s.discounts)), pair("عدد الطلبات", String(s.discountOrders)),
    title("إلغاءات الطلبات"), pair("إجمالي الإلغاءات", amount(s.cancelledAmount)), pair("عدد الطلبات", String(s.cancelled)),
    title("مرتجعات الطلبات"), pair("إجمالي المرتجعات", amount(s.returns)), pair("عدد الطلبات", String(s.refunds)),
    title("صافي المبيعات"), pair("صافي المبيعات", amount(s.net), true, "total"),
    title("طرق الدفع"), ...r.payments.map(p => pair(p.name, `${amount(p.amount)} (${percent(p.percent)})`)), pair("إجمالي المبيعات", amount(s.net), true, "total"),
    title("نوع الطلب"), ...r.types.map(t => { height += 6; return `<div class="type">${pair(t.name, `${amount(t.amount)} (${percent(t.percent)})`)}<div class="small muted">عدد الطلبات: ${t.orders}</div></div>`; }), pair("إجمالي المبيعات", amount(s.net), true, "total"), ...sold,
  ] : [
    title("تفاصيل المبيعات"), pair("إجمالي المبيعات", amount(s.net), true), pair("عدد الطلبات", String(s.orders)), pair("الضريبة", amount(s.tax)),
    title("طرق الدفع"), ...r.payments.map(p => pair(`${p.name} (${p.orders})`, amount(p.amount))), title("أنواع الطلب"), ...r.types.map(t => pair(`${t.name} (${t.orders})`, amount(t.amount))),
    ...sold, ...(r.customers.length ? [title("تفاصيل العملاء"), ...r.customers.map(c => { height += 10; return `<div class="row"><div class="bold">${escape(c.name)}</div>${pair("الإجمالي", amount(c.total), true)}${pair("نقدي / شبكة / آجل", `${amount(c.cash)} / ${amount(c.bank)} / ${amount(c.credit)}`, false, "small")}</div>`; })] : []),
    ...(r.details.length ? [title("تفاصيل الفواتير"), ...r.details.map(d => { height += 8; return `<div class="row small"><div class="bold">فاتورة: ${escape(d.invoice || "-")}</div><div>طلب: ${escape(d.order || "-")}</div>${pair(d.type, amount(d.total))}${pair(d.methods || "-", STATUS[d.status][0])}</div>`; })] : []),
  ];
  const printed = new Date(); const at = `${today()} ${printed.toTimeString().slice(0, 5)}`;
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${escape(REPORT_NAMES[mode])}</title><style>
@page{size:${a4 ? "A4;margin:10mm" : `80mm ${Math.ceil(height)}mm;margin:3mm`}}body{margin:0}
.p{background:#fff;color:#111;font-family:Arial,Tahoma,sans-serif;direction:rtl;line-height:1.35}
.center{text-align:center}.small{font-size:.875em}.muted{color:#6c757d}.bold{font-weight:700}
.brand{margin-bottom:16px}.company{font-size:28px;line-height:1.35;font-weight:900}
/* Light, to save ink; a thermal head prints only its lines. */
.bar{color:#111;background:#e6e6e6;border-block:2px solid #888;box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact;text-align:center;font-weight:800}
.name{padding:12px 8px;margin:14px 0;font-size:23px;line-height:1.35}.section{margin:20px 0 10px;padding:10px 8px;font-size:21px;line-height:1.4}
.pair{display:flex;justify-content:space-between;align-items:baseline;gap:14px;padding:7px 2px}.goods{display:grid;grid-template-columns:1fr auto 8.5em;gap:10px;align-items:baseline;padding:7px 2px;border-bottom:1px dashed #aaa}.goods span:last-child{text-align:left}.total{border-top:1.5px solid #333;margin-top:10px;padding-top:9px}.type{padding:9px 0}.row{padding:2mm 0;border-bottom:1px dashed #777}.foot{border-top:1px dashed #555;margin-top:8px;padding-top:8px}
/* 560 px across, drawn at 69 mm: an 80 mm printer reaches 72 mm of its paper at most. */
.r{width:560px;box-sizing:border-box;padding:8px 10px 12px;font-size:20px;line-height:1.62;font-weight:600;zoom:.4657}.r .small{font-size:17px;line-height:1.55}.r .pair strong{font-size:22px;font-weight:900}.r .total{font-size:22px;line-height:1.5}.r .foot{margin-top:20px;padding-top:12px;font-size:16px;line-height:1.5}
.a{width:190mm;box-sizing:border-box;padding:0 4mm;font-size:12px}.a .name,.a .section{padding:.35rem .5rem}
</style></head><body><div${a4 ? "" : ` style="width:74mm;box-sizing:border-box;padding:0 2.5mm"`}><div class="p ${a4 ? "a" : "r"}">
<div class="brand center"><div class="company">${escape(company || "OneSoft")}</div>${vat ? `<div class="small">VAT # ${escape(vat)}</div>` : ""}<div class="small">${escape(register)}</div></div>
<div class="bar name">${escape(REPORT_NAMES[mode])}</div>
<div class="small center"><span>${f.from}</span> — <span>${f.to}</span>${f.timeFrom || f.timeTo ? ` | <span>${f.timeFrom || "00:00"}</span> — <span>${f.timeTo || "23:59"}</span>` : ""}${f.session ? `<div>الجلسة: ${escape(f.session)}</div>` : ""}${cashier ? `<div>الكاشير: ${escape(cashier)}</div>` : ""}</div>
${body.join("")}
<div class="foot center small"><div>وقت الطباعة: ${at}</div><div>المستخدم: ${escape(user)}</div><div>Powered by OneSoft</div></div></div></div></body></html>`;
}

// ── On the screen ──
const FIELD = "h-12 w-full !rounded-[8px] border border-input bg-card px-4 text-base"; const LIGHT = "flex h-12 items-center gap-2 !rounded-[8px] border border-transparent bg-muted px-4 text-lg hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring";
const Field = ({ label, optional, children }: { label: string; optional?: boolean; children: ReactNode }) => <div role="group" aria-label={label}><span className="mb-2 block font-semibold">{label}{optional && <span className="mr-1 font-normal text-muted-foreground">(اختياري)</span>}</span>{children}</div>;
const Check = ({ title, text, on, set }: { title: string; text: string; on: boolean; set: (on: boolean) => void }) => <label className="flex min-h-[78px] cursor-pointer items-start gap-3 border bg-card px-4 py-3.5" style={{ borderRadius: 12 }}><input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={on} onChange={e => set(e.target.checked)} /><span className="flex flex-col gap-0.5"><strong>{title}</strong><small className="text-muted-foreground">{text}</small></span></label>;
const Card = ({ label, value }: { label: string; value: ReactNode }) => <div className="flex flex-col gap-1.5 border bg-card p-4" style={{ borderRadius: 12 }}><span className="text-[14.4px] text-muted-foreground">{label}</span><strong className="text-xl">{value}</strong></div>;
function Section({ title, head, rows, foot }: { title: string; head: string[]; rows: ReactNode[][]; foot?: ReactNode[] }) {
  const cell = (i: number) => `px-2 py-1 ${i ? "text-left" : "text-right"}`;
  return <div className="overflow-hidden !rounded-[8px] border bg-card"><div className="border-b bg-muted px-4 py-3 font-bold">{title}</div><table className="w-full text-sm"><thead><tr className="border-b">{head.map((h, i) => <th key={h} className={cell(i)}>{h}</th>)}</tr></thead><tbody>{rows.map((row, y) => <tr key={y} className="border-b">{row.map((value, i) => <td key={i} className={`${cell(i)} ${i === 2 ? "font-bold" : ""}`}>{value}</td>)}</tr>)}</tbody>{foot && <tfoot className="bg-muted/60 font-bold"><tr>{foot.map((value, i) => <td key={i} className={cell(i)}>{value}</td>)}</tr></tfoot>}</table></div>;
}

export function SalesReports({ mode, register, onClose }: { mode: ReportMode; register: { id: number; name: string; warehouseId: number }; onClose: () => void }) {
  const utils = trpc.useUtils(); const { user } = useAuth(); const { data: company } = trpc.orgs.currentOrg.useQuery(); const { data: cashiers } = trpc.pos.reportCashiers.useQuery({ registerId: register.id }, { enabled: mode === "details" });
  const [f, setF] = useState<Filters>(() => ({ from: today(), to: today(), timeFrom: "", timeTo: "", session: "", cashierId: null, includeTax: true, includeReturns: true, includeCancelled: mode === "summary", showCustomers: false, showInvoices: mode === "details", showProducts: true, showCategories: false })); const set = (values: Partial<Filters>) => setF(now => ({ ...now, ...values }));
  const [report, setReport] = useState<Report | null>(null); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const run = async () => { if (!f.from || !f.to) return setError("حدد تاريخ البداية والنهاية."); setBusy(true); setError(""); try { setReport(await utils.client.pos.salesReport.query({ ...f, registerId: register.id })); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  const print = (a4: boolean) => { if (!report) return; const html = paperOf({ mode, filters: f, report, company: String(company?.name ?? ""), vat: String(company?.taxNumber ?? ""), register: register.name, cashier: cashiers?.find(c => c.id === f.cashierId)?.name ?? "", user: user?.name ?? "" }, a4); void printOut({ kind: a4 ? "document" : "receipt", branchId: register.warehouseId, name: REPORT_NAMES[mode], html }); };
  const Icon = mode === "summary" ? ChartColumn : LayoutList; const s = report?.summary;
  const goods = (space: string) => report && (report.categories.length > 0 || report.products.length > 0) && <div className={`grid items-start gap-4 ${space} ${report.categories.length && report.products.length ? "lg:grid-cols-2" : ""}`}>{([["المبيعات حسب الأصناف", "الصنف", report.products], ["المبيعات حسب الفئات", "الفئة", report.categories]] as const).map(([title, name, list]) => list.length > 0 && <Section key={title} title={title} head={[name, "الكمية", "المبلغ", "%"]} rows={list.map(g => [g.name, <span dir="ltr">{g.quantity}</span>, amount(g.amount), percent(g.percent)])} foot={["الإجمالي", "", amount(report.summary.net), ""]} />)}</div>;
  return (
    <div role="dialog" aria-modal="true" aria-label={REPORT_NAMES[mode]} dir="rtl" className="pos-pages absolute inset-0 z-[1200] flex flex-col bg-card" onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <header className="flex shrink-0 items-center justify-between gap-4 border-b px-6 py-4"><div><h3 className="!text-[28px] font-bold leading-tight">{REPORT_NAMES[mode]}</h3><p className="text-sm text-muted-foreground">{report ? "نتيجة التقرير للفترة المحددة" : "حدد خيارات التقرير ثم اضغط تشغيل التقرير"}</p></div>
        <div className="flex items-center gap-2">{report && <button type="button" className={LIGHT} onClick={() => setReport(null)}><SlidersHorizontal className="h-5 w-5" />الخيارات</button>}<button type="button" aria-label="إغلاق" title="إغلاق" className={LIGHT} onClick={onClose}><X className="h-5 w-5" /></button></div></header>
      {!report || !s ? <div className="flex-1 overflow-auto bg-background p-6"><form className="mx-auto max-w-[1100px] border bg-card p-6 shadow-sm" style={{ borderRadius: 16 }} onSubmit={e => { e.preventDefault(); void run(); }}>
        <div className="mb-6 flex items-center gap-4"><span className="flex h-14 w-14 shrink-0 items-center justify-center bg-primary/10 text-primary" style={{ borderRadius: 14 }}><Icon className="h-6 w-6" /></span><div><h4 className="!text-2xl font-bold leading-tight">خيارات {REPORT_NAMES[mode]}</h4><p className="text-sm text-muted-foreground">الفلاتر الفارغة تعني عرض جميع البيانات المتاحة في الفترة.</p></div></div>
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <Field label="من تاريخ"><DateSegmentInput value={f.from} onChange={from => set({ from })} standalone className="!h-12 w-full !rounded-[8px]" /></Field><Field label="إلى تاريخ"><DateSegmentInput value={f.to} onChange={to => set({ to })} standalone className="!h-12 w-full !rounded-[8px]" /></Field>
          <Field label="من الوقت" optional><input type="time" aria-label="من الوقت" className={FIELD} value={f.timeFrom} onChange={e => set({ timeFrom: e.target.value })} /></Field><Field label="إلى الوقت" optional><input type="time" aria-label="إلى الوقت" className={FIELD} value={f.timeTo} onChange={e => set({ timeTo: e.target.value })} /></Field></div>
        <div className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-3"><Field label="رقم الجلسة" optional><input type="text" inputMode="numeric" aria-label="رقم الجلسة" placeholder="فارغ = كل الجلسات" className={FIELD} value={f.session} onChange={e => set({ session: e.target.value })} /></Field>
          {mode === "details" && <Field label="الكاشير"><select aria-label="الكاشير" className={FIELD} value={f.cashierId ?? ""} onChange={e => set({ cashierId: Number(e.target.value) || null })}><option value="">كل الكاشيرين</option>{cashiers?.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>}</div>
        <div className="mt-6 grid gap-4 md:grid-cols-2 lg:grid-cols-3"><Check title="شامل الضريبة" text="إلغاء العلامة يعرض المبالغ قبل الضريبة." on={f.includeTax} set={includeTax => set({ includeTax })} /><Check title="يتضمن المردودات" text="إظهار المردودات ضمن المبالغ والتفاصيل." on={f.includeReturns} set={includeReturns => set({ includeReturns })} /><Check title="يتضمن الطلبات الملغاة" text="إظهار عدد وقيمة الطلبات الملغاة والتفاصيل." on={f.includeCancelled} set={includeCancelled => set({ includeCancelled })} />
          <Check title="المبيعات حسب الأصناف" text="كمية وإجمالي كل صنف في الفترة." on={!!f.showProducts} set={showProducts => set({ showProducts })} /><Check title="المبيعات حسب الفئات" text="كمية وإجمالي كل فئة في نقطة البيع." on={!!f.showCategories} set={showCategories => set({ showCategories })} />
          {mode === "details" && <><Check title="إظهار تفاصيل العملاء" text="يعرض إجمالي كل عميل وطرق الدفع." on={f.showCustomers} set={showCustomers => set({ showCustomers })} /><Check title="إظهار تفاصيل الفواتير" text="رقم الفاتورة الضريبية + رقم الطلب + الإجمالي." on={f.showInvoices} set={showInvoices => set({ showInvoices })} /></>}</div>
        {error && <p role="alert" className="mt-4 !rounded-[8px] border border-amber-300 bg-amber-50 p-4 text-amber-900">{error}</p>}
        <div className="mt-6 flex justify-end gap-2 border-t pt-4"><button type="button" className={`${LIGHT} px-6`} onClick={onClose}>إلغاء</button><button type="submit" disabled={busy} className={`${LIGHT} !bg-primary px-12 text-primary-foreground disabled:opacity-60`}><Play className="h-5 w-5" />{busy ? "جاري التحميل..." : "تشغيل التقرير"}</button></div>
      </form></div>
      : <div className="flex-1 overflow-auto px-6 py-4">
        <div className="mb-4 flex justify-end gap-2"><button type="button" className={`${LIGHT} !bg-green-700 text-white`} onClick={() => print(false)}><Printer className="h-5 w-5" />طباعة POS 80 مم</button><button type="button" className={`${LIGHT} !border-border !bg-card`} onClick={() => print(true)}><FileText className="h-5 w-5" />طباعة A4</button></div>
        {mode === "summary" ? <>
          <div className="mb-6 grid grid-cols-2 gap-2 min-[1101px]:grid-cols-3"><Card label="إجمالي المبيعات" value={amount(s.gross)} /><Card label="عدد الطلبات" value={s.orders} /><Card label="متوسط الطلب" value={amount(s.average)} /><Card label="المردودات" value={amount(s.returns)} /><Card label="الإلغاءات" value={amount(s.cancelledAmount)} /><Card label="صافي المبيعات" value={amount(s.net)} /></div>
          <div className="grid gap-4 lg:grid-cols-2"><Section title="طرق الدفع" head={["الطريقة", "الطلبات", "المبلغ", "%"]} rows={report.payments.map(p => [p.name, p.orders, amount(p.amount), percent(p.percent)])} /><Section title="أنواع الطلب" head={["النوع", "عدد الطلبات", "المبلغ", "%"]} rows={report.types.map(t => [t.name, t.orders, amount(t.amount), percent(t.percent)])} /></div>{goods("mt-6")}</>
        : <>
          <div className="mb-6 grid gap-2 min-[901px]:grid-cols-3"><Card label="إجمالي المبيعات" value={amount(s.net)} /><Card label="عدد الطلبات" value={s.orders} /><Card label="الضريبة" value={amount(s.tax)} />{f.includeReturns && <Card label="المردودات" value={amount(s.returns)} />}{f.includeCancelled && <Card label="الطلبات الملغاة" value={`${s.cancelled} / ${amount(s.cancelledAmount)}`} />}</div>
          <div className="mb-6 grid gap-4 lg:grid-cols-2"><Section title="المبيعات حسب طريقة الدفع" head={["الطريقة", "عدد الطلبات", "المبلغ", "الإجمالي %"]} rows={report.payments.map(p => [p.name, p.orders, amount(p.amount), percent(p.percent)])} foot={["الإجمالي", s.orders, amount(s.net), "100%"]} /><Section title="أنواع الطلبات" head={["النوع", "عدد الطلبات", "الإجمالي"]} rows={report.types.map(t => [t.name, t.orders, amount(t.amount)])} foot={["الإجمالي", s.orders, amount(s.net)]} /></div>
          {goods("mb-6")}
          {f.showCustomers && <div className="mb-6"><h5 className="mb-2 !text-xl font-bold">تفاصيل العملاء</h5><Grid head={["العميل", "عدد الطلبات", "إجمالي المبيعات", "نقدي", "شبكة", "آجل"]} numbers={1} bold={[0, 2]} rows={report.customers.map(c => [c.name, c.orders, amount(c.total), amount(c.cash), amount(c.bank), amount(c.credit)])} /></div>}
          {f.showInvoices && <div className="mb-2"><div className="mb-2 flex items-center justify-between"><h5 className="!text-xl font-bold">تفاصيل الفواتير المباعة</h5><span className="text-sm text-muted-foreground">{report.details.length} فاتورة / طلب</span></div><div className="max-h-80 overflow-auto"><Grid head={["التاريخ", "رقم الفاتورة الضريبية", "رقم الطلب", "الكاشير", "العميل", "نوع الطلب", "طريقة الدفع", "الحالة", "الضريبة", "الإجمالي"]} numbers={8} bold={[1, 9]} rows={report.details.map(d => [<span dir="ltr">{d.at}</span>, d.invoice || "-", d.order || "-", d.cashier || "-", d.customer, d.type, d.methods || "-", <span className={`rounded px-2 py-0.5 text-xs font-bold text-white ${STATUS[d.status][1]}`}>{STATUS[d.status][0]}</span>, amount(d.tax), amount(d.total)])} /></div></div>}</>}
      </div>}
    </div>);
}

/** A bordered table; from column `numbers` on they are figures. */
function Grid({ head, rows, numbers, bold }: { head: string[]; rows: ReactNode[][]; numbers: number; bold: number[] }) {
  const cell = (i: number) => `border px-2 py-1 ${i >= numbers ? "text-left" : "text-right"}`;
  return <table className="w-full border-collapse bg-card text-sm"><thead className="sticky top-0 bg-muted"><tr>{head.map((h, i) => <th key={h} className={cell(i)}>{h}</th>)}</tr></thead><tbody>{rows.map((row, y) => <tr key={y} className="hover:bg-muted/50">{row.map((value, i) => <td key={i} className={`${cell(i)} ${bold.includes(i) ? "font-bold" : ""}`}>{value}</td>)}</tr>)}</tbody></table>;
}
