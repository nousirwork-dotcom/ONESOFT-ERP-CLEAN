/**
 * CustomerFormDialog.tsx
 * نافذة إضافة / تعديل العميل، بنافذة البرنامج الموحدة (FormWindow) وتبويباتها.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { UserRound } from "lucide-react";
import { hides } from "@/shared/lib/rights";
import { trpc } from "@/shared/lib/trpc";
import { fmtDate } from "@/shared/utils/dateUtils";
import { notifyNoChanges } from "@/shared/hooks/useSavedForm";
import { Input } from "@/core/ui/input";
import { DateSegmentInput } from "@/shared/components/DateSegmentInput";
import { FormSection, FormTab, FormWindow, ListTable } from "@/shared/components/FormWindow";
import { FoundationPolicyPanel, type RecordPolicy } from "@/shared/components/FoundationPolicyPanel";
import { Choice, PARTY_SELECT, PartyAccountsTab, PartyField, PartyMainTab, SwitchRow, usePartyBooks } from "@/shared/components/PartyMainTab";

interface CustomerData {
  id?: number;
  code?: string;
  name?: string;
  customerType?: "individual" | "organization";
  phone?: string;
  email?: string;
  taxNumber?: string;
  registrationNumber?: string;
  city?: string;
  address?: string;
  shortAddress?: string;
  buildingNumber?: string;
  additionalNumber?: string;
  postalCode?: string;
  creditLimit?: string;
  balance?: string;
  // التسعير والضوابط
  priceLevel?: number;
  maxDiscountPct?: string;
  groupId?: number | null;
  canSellOnCredit?: boolean;
  dealStartDate?: string | null;
  dealEndDate?:   string | null;
  // قنوات الإرسال
  whatsappPhone?: string;
  telegramId?: string;
  defaultSendMethod?: string;
  isActive?: boolean;
  recordPolicy?: RecordPolicy;
  foundationKey?: string;
  includeInFoundation?: boolean;
  journalId?: number | null;
}

interface Props {
  open: boolean;
  editData?: CustomerData | null;
  onClose: () => void;
  onSaved: () => void;
}

const EMPTY: CustomerData = {
  code: "", name: "", customerType: "individual",
  phone: "", email: "", taxNumber: "", registrationNumber: "",
  city: "", address: "", shortAddress: "", buildingNumber: "",
  additionalNumber: "", postalCode: "", creditLimit: "",
  priceLevel: 1, maxDiscountPct: "0", groupId: null, canSellOnCredit: true,
  dealStartDate: null, dealEndDate: null,
  whatsappPhone: "", telegramId: "", defaultSendMethod: "",
  recordPolicy: "flexible", foundationKey: "", includeInFoundation: false,
};

/** A saved customer as the card edits it: no empty (null) fields. */
const loaded = (c: CustomerData): CustomerData => ({
  ...EMPTY,
  ...Object.fromEntries(Object.entries(c).filter(([, value]) => value != null)),
  groupId: c.groupId ?? null,
  dealStartDate: c.dealStartDate ? String(c.dealStartDate).slice(0, 10) : null,
  dealEndDate:   c.dealEndDate   ? String(c.dealEndDate).slice(0, 10)   : null,
});

/* مستويات الأسعار المتاحة — مرتبطة بحقل salePrice في كارت الصنف */
const PRICE_LEVELS = [
  { value: 1, label: "سعر البيع الأساسي", hint: "السعر الافتراضي للصنف" },
  { value: 2, label: "سعر بيع 2", hint: "سعر الجملة / العملاء الدائمين" },
  { value: 3, label: "سعر بيع 3", hint: "سعر خاص / صفقات كبرى" },
  { value: 4, label: "سعر بيع 4", hint: "سعر المعرض / التجزئة" },
  { value: 5, label: "سعر بيع 5", hint: "سعر مخصص يدوي" },
];
const DISCOUNTS = ["0", "5", "10", "15", "20", "25"];
const SEND_METHODS = [
  { value: "", label: "بدون تفضيل" },
  { value: "whatsapp", label: "واتساب" },
  { value: "telegram", label: "تيليجرام" },
  { value: "email", label: "بريد إلكتروني" },
];

const CURRENT_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: 7 }, (_, i) => CURRENT_YEAR - i);
const MONTHS_AR = [
  "يناير","فبراير","مارس","أبريل","مايو","يونيو",
  "يوليو","أغسطس","سبتمبر","أكتوبر","نوفمبر","ديسمبر",
];

function dateRange(year: number | null, month: number | null): { from?: string; to?: string } {
  if (!year) return {};
  if (!month) return { from: `${year}-01-01`, to: `${year}-12-31` };
  const mm = String(month).padStart(2, "0");
  return { from: `${year}-${mm}-01`, to: `${year}-${mm}-${String(new Date(year, month, 0).getDate()).padStart(2, "0")}` };
}

const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function CustomerFormDialog({ open, editData, onClose, onSaved }: Props) {
  const utils = trpc.useUtils();
  const [tab, setTab] = useState("main");
  const [form, setForm] = useState<CustomerData>(EMPTY);
  const [savedForm, setSavedForm] = useState<CustomerData>(EMPTY);
  /* رقم السجل المفتوح: بعد حفظ عميل جديد تبقى النافذة مفتوحة عليه */
  const [recordId, setRecordId] = useState<number | undefined>();
  const [journalId, setJournalId] = useState<number | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const books = usePartyBooks("customer");
  const { data: customerGroups = [] } = trpc.customerGroups.list.useQuery(undefined, { enabled: open });
  const { data: customers = [] } = trpc.customers.list.useQuery(undefined, { enabled: open });

  /** Its code is given once: a customer that has one keeps it, with its book. */
  const coded = !!recordId && !!savedForm.code?.trim();
  // A card still without a code takes the only book offered here.
  useEffect(() => { if (!coded && journalId == null && books.length === 1) setJournalId(books[0].id); }, [coded, journalId, books]);
  const isDirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(savedForm), [form, savedForm]);

  const show = (customer: CustomerData | null) => {
    const data = customer ? loaded(customer) : EMPTY;
    setRecordId(customer?.id);
    setJournalId(customer?.journalId ?? null);
    setForm(data);
    setSavedForm(data);
  };
  useEffect(() => {
    if (!open) return;
    setTab("main");
    show(editData ?? null);
    const focus = setTimeout(() => nameRef.current?.focus(), 80);
    return () => clearTimeout(focus);
  }, [open, editData]);

  const saved = () => { utils.customers.list.invalidate(); utils.documentJournals.previewNextNumber.invalidate(); toast.success("تم الحفظ"); onSaved(); };
  const failed = (e: { message: string }) => toast.error(e.message);
  const create = trpc.customers.create.useMutation({ onSuccess: saved, onError: failed });
  const update = trpc.customers.update.useMutation({ onSuccess: saved, onError: failed });
  const remove = trpc.customers.delete.useMutation({
    onSuccess: () => { utils.customers.list.invalidate(); toast.success("تم حذف العميل"); onSaved(); onClose(); },
    onError: failed,
  });
  const saving = create.isPending || update.isPending || remove.isPending;

  /* سجل الفواتير والمردودات والأرصدة: يُقرأ عند فتح تبويبه */
  const [slYear, setSlYear] = useState<number | null>(CURRENT_YEAR);
  const [slMonth, setSlMonth] = useState<number | null>(null);
  const [prYear, setPrYear] = useState<number | null>(CURRENT_YEAR);
  const [prMonth, setPrMonth] = useState<number | null>(null);
  const [balYear, setBalYear] = useState<number>(CURRENT_YEAR);
  const slRange = dateRange(slYear, slMonth);
  const prRange = dateRange(prYear, prMonth);
  const sales = trpc.salesInvoices.list.useQuery(
    { customerId: recordId, invoiceType: "sale", dateFrom: slRange.from, dateTo: slRange.to, limit: 500 },
    { enabled: open && tab === "sales" && !!recordId });
  const returns = trpc.salesInvoices.list.useQuery(
    { customerId: recordId, invoiceType: "return", dateFrom: prRange.from, dateTo: prRange.to, limit: 500 },
    { enabled: open && tab === "purchases" && !!recordId });
  const balances = trpc.salesInvoices.list.useQuery(
    { customerId: recordId, dateFrom: `${balYear}-01-01`, dateTo: `${balYear}-12-31`, limit: 1000 },
    { enabled: open && tab === "balances" && !!recordId });

  const set = <K extends keyof CustomerData>(key: K, value: CustomerData[K]) => setForm(f => ({ ...f, [key]: value }));

  const save = async () => {
    // A customer saved without a code before is saved again to take one.
    if (recordId && !isDirty && coded) { notifyNoChanges(); return; }
    const text = (value?: string) => value?.trim() || undefined;
    const payload = {
      code: text(form.code),
      name: form.name?.trim() ?? "",
      customerType: form.customerType,
      phone: text(form.phone),
      email: text(form.email),
      taxNumber: text(form.taxNumber),
      registrationNumber: text(form.registrationNumber),
      city: text(form.city),
      address: text(form.address),
      shortAddress: text(form.shortAddress),
      buildingNumber: text(form.buildingNumber),
      additionalNumber: text(form.additionalNumber),
      postalCode: text(form.postalCode),
      creditLimit: text(form.creditLimit),
      priceLevel: form.priceLevel ?? 1,
      maxDiscountPct: text(form.maxDiscountPct) ?? "0",
      groupId: form.groupId ?? null,
      canSellOnCredit: form.canSellOnCredit ?? true,
      dealStartDate: form.dealStartDate || null,
      dealEndDate: form.dealEndDate || null,
      whatsappPhone: text(form.whatsappPhone),
      telegramId: text(form.telegramId),
      defaultSendMethod: (form.defaultSendMethod || undefined) as "whatsapp" | "telegram" | "email" | undefined,
      recordPolicy: form.recordPolicy === "editable" ? "flexible" as const : (form.recordPolicy ?? "flexible"),
      includeInFoundation: form.includeInFoundation ?? false,
      foundationKey: text(form.foundationKey),
      journalId,
    };
    try {
      // The code the book gave shows on the card, which stays open on the customer.
      const made = recordId ? { id: recordId, ...(await update.mutateAsync({ id: recordId, ...payload })) } : await create.mutateAsync(payload);
      const kept = { ...form, code: made.code ?? form.code };
      setRecordId(made.id);
      setJournalId(made.journalId ?? null);
      setForm(kept);
      setSavedForm(kept);
    } catch { /* the mutation shows why */ }
  };

  if (!open) return null;

  const limited = !!(form.dealStartDate || form.dealEndDate);
  const unsaved = <p className="rounded-2xl border bg-muted/20 p-8 text-center text-sm text-muted-foreground">احفظ العميل أولًا لعرض حركته.</p>;

  return (
    <FormWindow icon={UserRound} wide title={recordId ? savedForm.name || "العميل" : "إضافة عميل جديد"}
      hint={recordId ? `كود العميل: ${savedForm.code || "لم يُعطَ بعد، ويأخذه من دفتره عند الحفظ"}` : "بيانات العميل وفرعه وحدود التعامل معه."}
      saving={saving} dirty={isDirty} onTab={setTab}
      records={{ ids: customers.map(c => c.id), current: recordId ?? null, onOpen: id => { const next = customers.find(c => c.id === id); if (next) show(next as unknown as CustomerData); } }}
      onNew={() => { show(null); setTimeout(() => nameRef.current?.focus(), 50); }}
      onDelete={() => { if (recordId && window.confirm(`هل تريد حذف العميل «${savedForm.name ?? ""}»؟`)) remove.mutate({ id: recordId }); }}
      onPrint={recordId ? () => window.print() : undefined}
      onClose={onClose} onSubmit={() => void save()}>

      <FormTab id="main" label="نافذة رئيسية">
        <PartyMainTab entityType="customer" partyId={recordId} coded={coded} journalId={journalId} nameRef={nameRef}
          form={{ code: form.code, name: form.name, partyType: form.customerType, phone: form.phone, email: form.email, taxNumber: form.taxNumber, registrationNumber: form.registrationNumber }}
          onChange={(key, value) => set((key === "partyType" ? "customerType" : key) as keyof CustomerData, value)} />
        <FoundationPolicyPanel recordPolicy={form.recordPolicy ?? "flexible"} foundationKey={form.foundationKey ?? null} includeInFoundation={form.includeInFoundation ?? false}
          onChange={(policy, include) => setForm(f => ({ ...f, recordPolicy: policy, includeInFoundation: include }))} />
      </FormTab>

      <FormTab id="accounts" label="الحسابات">
        <PartyAccountsTab entityType="customer" partyId={recordId} coded={coded} journalId={journalId} onJournalChange={setJournalId} />
      </FormTab>

      <FormTab id="address" label="عنوان">
        <FormSection title="العنوان الوطني">
          <PartyField label="المدينة"><Input value={form.city} onChange={e => set("city", e.target.value)} placeholder="مثال: الرياض" /></PartyField>
          <PartyField label="العنوان المختصر"><Input dir="ltr" value={form.shortAddress} onChange={e => set("shortAddress", e.target.value)} placeholder="RRRD2929" /></PartyField>
          <PartyField label="رقم المبنى"><Input dir="ltr" value={form.buildingNumber} onChange={e => set("buildingNumber", e.target.value)} /></PartyField>
          <PartyField label="الرقم الإضافي"><Input dir="ltr" value={form.additionalNumber} onChange={e => set("additionalNumber", e.target.value)} /></PartyField>
          <PartyField label="الرمز البريدي"><Input dir="ltr" value={form.postalCode} onChange={e => set("postalCode", e.target.value)} placeholder="12345" /></PartyField>
        </FormSection>
        <FormSection title="العنوان الكامل">
          <textarea aria-label="العنوان الكامل" rows={3} value={form.address} onChange={e => set("address", e.target.value)} placeholder="العنوان التفصيلي الكامل..."
            className="col-span-2 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" />
        </FormSection>
      </FormTab>

      {!hides("cust_pricing") && (
        <FormTab id="pricing" label="التسعير والضوابط">
          <FormSection title="السعر والمجموعة" hint="السعر الذي يُسحب من كارت الصنف عند فتح فاتورة لهذا العميل.">
            <PartyField label="سعر البيع">
              <select className={PARTY_SELECT} value={form.priceLevel ?? 1} onChange={e => set("priceLevel", Number(e.target.value))}>
                {PRICE_LEVELS.map(level => <option key={level.value} value={level.value}>{level.value}. {level.label} — {level.hint}</option>)}
              </select>
            </PartyField>
            <PartyField label="مجموعة العميل">
              <select className={PARTY_SELECT} value={form.groupId ?? ""} onChange={e => set("groupId", e.target.value ? Number(e.target.value) : null)}>
                <option value="">بدون مجموعة</option>
                {customerGroups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
              </select>
            </PartyField>
          </FormSection>
          <FormSection title="حدود الخصم في الفاتورة" hint="صفر: بدون حد.">
            <PartyField label="أقصى خصم مسموح به %">
              <Input dir="ltr" type="number" min={0} max={100} step="0.01" value={form.maxDiscountPct} onChange={e => set("maxDiscountPct", e.target.value)} />
            </PartyField>
            <PartyField label="اختيار سريع" group>
              <div className="flex flex-wrap gap-1.5">
                {DISCOUNTS.map(value => <Choice key={value} on={Number(form.maxDiscountPct || 0) === Number(value)} onClick={() => set("maxDiscountPct", value)}>{value === "0" ? "بدون حد" : `${value}%`}</Choice>)}
              </div>
            </PartyField>
          </FormSection>
          <FormSection title="البيع الآجل وفترة التعامل">
            <SwitchRow id="customer-credit" label="يُسمح بالبيع الآجل" checked={form.canSellOnCredit ?? true} onChange={on => set("canSellOnCredit", on)} />
            <SwitchRow id="customer-period" label="التعامل محدد بتاريخ" checked={limited}
              onChange={on => setForm(f => ({ ...f, dealStartDate: on ? f.dealStartDate || new Date().toLocaleDateString("en-CA") : null, dealEndDate: on ? f.dealEndDate : null }))} />
            {form.canSellOnCredit && (
              <PartyField label="حد الائتمان" hint="صفر أو فارغ: بدون حد." wide={!limited}>
                <Input dir="ltr" type="number" min={0} step="0.01" value={form.creditLimit} onChange={e => set("creditLimit", e.target.value)} placeholder="0.00" />
              </PartyField>
            )}
            {limited && (
              <div className={`grid grid-cols-2 gap-3 ${form.canSellOnCredit ? "" : "col-span-2"}`}>
                <PartyField label="من تاريخ" group><DateSegmentInput standalone value={form.dealStartDate ?? ""} onChange={v => set("dealStartDate", v || null)} /></PartyField>
                <PartyField label="إلى تاريخ" hint="فارغ: مفتوح النهاية." group><DateSegmentInput standalone value={form.dealEndDate ?? ""} onChange={v => set("dealEndDate", v || null)} /></PartyField>
              </div>
            )}
          </FormSection>
        </FormTab>
      )}

      <FormTab id="channels" label="قنوات الإرسال">
        <FormSection title="بيانات التواصل الإلكتروني">
          <PartyField label="رقم الواتساب" hint="إن اختلف عن رقم الجوال."><Input dir="ltr" value={form.whatsappPhone} onChange={e => set("whatsappPhone", e.target.value)} placeholder="05xxxxxxxx" /></PartyField>
          <PartyField label="معرّف تيليجرام"><Input dir="ltr" value={form.telegramId} onChange={e => set("telegramId", e.target.value)} placeholder="@username" /></PartyField>
        </FormSection>
        <FormSection title="طريقة الإرسال الافتراضية">
          <div className="col-span-2 flex flex-wrap gap-2">
            {SEND_METHODS.map(method => <Choice key={method.value} on={(form.defaultSendMethod ?? "") === method.value} onClick={() => set("defaultSendMethod", method.value)}>{method.label}</Choice>)}
          </div>
        </FormSection>
      </FormTab>

      {!hides("cust_balance") && (
        <FormTab id="balances" label="أرصدة">
          {recordId ? <Balances year={balYear} onYear={setBalYear} data={balances.data ?? []} loading={balances.isLoading} balance={savedForm.balance} limit={form.creditLimit} /> : unsaved}
        </FormTab>
      )}
      {!hides("cust_sales") && (
        <FormTab id="sales" label="مبيعات">
          {recordId ? <Invoices year={slYear} onYear={setSlYear} month={slMonth} onMonth={setSlMonth} data={sales.data ?? []} loading={sales.isLoading} empty="لا توجد فواتير مبيعات في هذه الفترة" /> : unsaved}
        </FormTab>
      )}
      {!hides("cust_sales") && (
        <FormTab id="purchases" label="مردودات">
          {recordId ? <Invoices year={prYear} onYear={setPrYear} month={prMonth} onMonth={setPrMonth} data={returns.data ?? []} loading={returns.isLoading} empty="لا توجد مردودات في هذه الفترة" /> : unsaved}
        </FormTab>
      )}
    </FormWindow>
  );
}

const Total = ({ label, value }: { label: string; value: string }) => (
  <div className="rounded-xl border bg-background px-4 py-2 text-center">
    <div className="text-xs text-muted-foreground">{label}</div>
    <div dir="ltr" className="font-mono text-sm font-semibold">{value}</div>
  </div>
);

interface InvoiceRow {
  id: number; invoiceNumber: string; invoiceDate: Date | string; invoiceType?: string | null; paymentMethod?: string | null;
  total?: string | null; taxAmount?: string | null; paidAmount?: string | null; status?: string | null; isPosted?: boolean | null;
}

const statusOf = (row: InvoiceRow) => row.isPosted ? "مرحّل" : row.status === "cancelled" ? "ملغي" : row.status === "paid" ? "مدفوع" : "مسودة";

/** The customer's sales, or its returns, over a year or a month. */
function Invoices({ year, onYear, month, onMonth, data, loading, empty }: {
  year: number | null; onYear: (year: number | null) => void; month: number | null; onMonth: (month: number | null) => void; data: InvoiceRow[]; loading: boolean; empty: string;
}) {
  const total = data.reduce((sum, row) => sum + Number(row.total ?? 0), 0);
  const tax = data.reduce((sum, row) => sum + Number(row.taxAmount ?? 0), 0);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="السنة" className={`${PARTY_SELECT} !w-36`} value={year ?? ""} onChange={e => onYear(e.target.value ? Number(e.target.value) : null)}>
          <option value="">كل السنوات</option>{YEARS.map(y => <option key={y} value={y}>{y}</option>)}
        </select>
        <select aria-label="الشهر" className={`${PARTY_SELECT} !w-36`} value={month ?? ""} disabled={!year} onChange={e => onMonth(e.target.value ? Number(e.target.value) : null)}>
          <option value="">كل الشهور</option>{MONTHS_AR.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
        </select>
        <span className="mr-auto text-xs text-muted-foreground">عدد الفواتير: {data.length}</span>
      </div>
      <ListTable heads={["رقم الفاتورة", "التاريخ", "الدفع", "الإجمالي", "الضريبة", "الحالة"]} empty={loading ? "جاري التحميل..." : !data.length && empty}>
        {data.map(row => (
          <tr key={row.id} className="border-t">
            <td className="p-2 font-mono font-semibold">{row.invoiceNumber}</td><td className="p-2">{fmtDate(row.invoiceDate)}</td><td className="p-2">{row.paymentMethod === "credit" ? "آجل" : "نقدي"}</td>
            <td className="p-2 font-mono">{money(Number(row.total ?? 0))}</td><td className="p-2 font-mono">{money(Number(row.taxAmount ?? 0))}</td><td className="p-2">{statusOf(row)}</td>
          </tr>
        ))}
      </ListTable>
      {data.length > 0 && <div className="grid grid-cols-3 gap-3"><Total label="الإجمالي" value={money(total)} /><Total label="الضريبة" value={money(tax)} /><Total label="الصافي بدون ضريبة" value={money(total - tax)} /></div>}
    </>
  );
}

/** The year by month: sales owed, returns and payments, and the running balance. */
function Balances({ year, onYear, data, loading, balance, limit }: { year: number; onYear: (year: number) => void; data: InvoiceRow[]; loading: boolean; balance?: string; limit?: string }) {
  const months = MONTHS_AR.map(name => ({ name, debit: 0, credit: 0, balance: 0 }));
  for (const row of data) {
    const month = months[new Date(row.invoiceDate).getMonth()]; const total = Number(row.total ?? 0);
    if (row.invoiceType === "return") month.credit += total;
    else { month.debit += total; month.credit += Math.max(0, Number(row.paidAmount ?? 0)); }
  }
  let running = 0;
  for (const month of months) { running += month.debit - month.credit; month.balance = running; }
  const debit = months.reduce((sum, m) => sum + m.debit, 0); const credit = months.reduce((sum, m) => sum + m.credit, 0);
  const cell = (n: number) => (n > 0.005 ? money(n) : "—");
  return (
    <>
      <div className="grid grid-cols-2 gap-3"><Total label="رصيد العميل" value={money(Number(balance ?? 0))} /><Total label="حد الائتمان" value={Number(limit || 0) ? money(Number(limit)) : "بدون حد"} /></div>
      <div className="flex items-center gap-2">
        <span className="text-sm font-semibold">كشف السنة</span>
        <select aria-label="السنة" className={`${PARTY_SELECT} !w-36`} value={year} onChange={e => onYear(Number(e.target.value))}>{YEARS.map(y => <option key={y} value={y}>{y}</option>)}</select>
      </div>
      <ListTable heads={["الشهر", "حركة مدين", "حركة دائن", "رصيد مدين", "رصيد دائن"]} empty={loading && "جاري التحميل..."}>
        {months.map(m => (
          <tr key={m.name} className={`border-t ${m.debit || m.credit ? "" : "text-muted-foreground"}`}>
            <td className="p-2">{m.name}</td><td className="p-2 font-mono">{cell(m.debit)}</td><td className="p-2 font-mono">{cell(m.credit)}</td>
            <td className="p-2 font-mono">{cell(m.balance)}</td><td className="p-2 font-mono">{cell(-m.balance)}</td>
          </tr>
        ))}
        <tr className="border-t font-semibold"><td className="p-2">الإجمالي</td><td className="p-2 font-mono">{cell(debit)}</td><td className="p-2 font-mono">{cell(credit)}</td><td className="p-2 font-mono">{cell(debit - credit)}</td><td className="p-2 font-mono">{cell(credit - debit)}</td></tr>
      </ListTable>
    </>
  );
}
