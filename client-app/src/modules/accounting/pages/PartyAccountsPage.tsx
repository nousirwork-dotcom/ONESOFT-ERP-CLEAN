import { PeriodPresets } from "@/shared/components/PeriodPresets";
import DateSegmentInput from "@/shared/components/DateSegmentInput";
import { useEffect, useState } from "react";
import { trpc } from "@/shared/lib/trpc";
import { toast } from "sonner";
import { usePrintStamp, useSignatures } from "@/shared/components/usePrintStamp";
import ReminderWindow, { newReminder } from "@/shared/components/ReminderWindow";
import DocumentPrintWindow from "@/shared/components/DocumentPrintWindow";
import CustomerLinkWindow from "@/shared/components/CustomerLinkWindow";
import { BORDER, HEAD_BG, INPUT } from "./postingShared";
import { ACTION, CELL, money, printTable } from "./postingUi";

/** Customer and supplier balances, and one party's statement. */

type Kind = "customer" | "supplier";
const LABEL = { customer: "العميل", supplier: "المورد" } as const;
const TYPES: Record<string, string> = {
  sales_invoice: "فاتورة مبيعات", sales_return: "مردود مبيعات", credit_note: "إشعار دائن", debit_note: "إشعار مدين",
  purchase_invoice: "فاتورة مشتريات", purchase_return: "مردود مشتريات",
  receipt_voucher: "سند قبض", payment_voucher: "سند صرف", journal_entry: "قيد يومية",
};
const AMOUNT = "px-2 py-1 text-left font-mono";

/** Who owes whom, in words: the sign alone is easy to misread. */
const meaning = (kind: Kind, balance: number) => Math.abs(balance) < 0.005 ? "متوازن"
  : (balance > 0) === (kind === "customer") ? "مدين (عليه)" : "دائن (له)";
const amountWithSide = (kind: Kind, balance: number) => Math.abs(balance) < 0.005 ? money(0) : `${money(Math.abs(balance))} ${meaning(kind, balance)}`;

function Balances({ kind, onOpen }: { kind: Kind; onOpen: (id: number) => void }) {
  const [search, setSearch] = useState("");
  const [toDate, setToDate] = useState("");
  const [postedOnly, setPostedOnly] = useState(false);
  const [hideZero, setHideZero] = useState(true);
  const { data, error } = trpc.partyAccounts.balances.useQuery({ kind, postedOnly, ...(toDate ? { toDate } : {}) }, { staleTime: 0 });
  const text = search.trim().toLowerCase();
  const rows = (data ?? []).filter((r) => (!hideZero || Math.abs(r.balance) > 0.005 || Math.abs(r.unposted) > 0.005)
    && (!text || [r.name, r.code, r.phone].some((value) => value.toLowerCase().includes(text))));
  const total = rows.reduce((sum, r) => sum + r.balance, 0);
  const { signs } = useSignatures("balances");
  const print = () => printTable(
    `أرصدة ${kind === "customer" ? "العملاء" : "الموردين"}`,
    `${toDate ? `حتى ${toDate}` : "حتى الآن"} — ${postedOnly ? "المرحّل فقط" : "الرصيد الآني"}`,
    ["الكود", "الاسم", "الجوال", "مدين", "دائن", "الرصيد"],
    [...rows.map((r) => [r.code, r.name, r.phone, money(r.debit), money(r.credit), amountWithSide(kind, r.balance)]), ["", "الإجمالي", "", "", "", amountWithSide(kind, total)]], { signs },
  );

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 mb-2">
        <input className={INPUT} placeholder="الاسم أو الكود أو الجوال" aria-label="بحث" value={search} onChange={(e) => setSearch(e.target.value)} />
        <label className="flex items-center gap-1">حتى تاريخ <span role="group" aria-label="إلى تاريخ" className="inline-block w-40"><DateSegmentInput value={toDate} onChange={setToDate} standalone className="h-9 w-full text-xs" /></span></label>
        <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={postedOnly} onChange={() => setPostedOnly(!postedOnly)} /> المرحّل فقط</label>
        <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={hideZero} onChange={() => setHideZero(!hideZero)} /> إخفاء الأرصدة الصفرية</label>
        <button type="button" className={ACTION} disabled={!rows.length} onClick={print}>طباعة</button>
      </div>
      {error && <p style={{ color: "#B91C1C" }}>{error.message}</p>}
      <div className="border rounded overflow-x-auto bg-white" style={{ borderColor: BORDER }}>
        <table className="w-full">
          <thead style={{ background: HEAD_BG }}>
            <tr>
              <th className={CELL}>الكود</th><th className={CELL}>الاسم</th><th className={CELL}>الجوال</th><th className={CELL}>آخر حركة</th>
              <th className="px-2 py-1 text-left">مدين</th><th className="px-2 py-1 text-left">دائن</th>
              <th className="px-2 py-1 text-left">منه غير مرحّل</th><th className="px-2 py-1 text-left">الرصيد</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const overLimit = r.creditLimit > 0 && r.balance > r.creditLimit;
              return (
                <tr key={r.id} className="border-t" style={{ borderColor: "var(--tone-F0EDE8)" }}>
                  <td className={`${CELL} font-mono`}>{r.code}</td>
                  <td className={CELL}><button type="button" className="underline font-semibold" onClick={() => onOpen(r.id)}>{r.name}</button>{!r.isActive && " (موقوف)"}</td>
                  <td className={CELL} dir="ltr">{r.phone}</td>
                  <td className={`${CELL} font-mono`}>{r.lastDay}</td>
                  <td className={AMOUNT}>{money(r.debit)}</td>
                  <td className={AMOUNT}>{money(r.credit)}</td>
                  <td className={AMOUNT} style={{ color: "#92400E" }}>{Math.abs(r.unposted) > 0.005 ? <span dir="ltr">{money(r.unposted)}</span> : ""}</td>
                  <td className={`${AMOUNT} font-bold`} style={{ color: overLimit ? "#B91C1C" : undefined }}>
                    {amountWithSide(kind, r.balance)}{overLimit && <div className="text-[11px]">فوق حد الائتمان {money(r.creditLimit)}</div>}
                  </td>
                </tr>
              );
            })}
          </tbody>
          {rows.length > 0 && (
            <tfoot style={{ background: HEAD_BG }}><tr><td colSpan={7} className={`${CELL} font-bold`}>الإجمالي ({rows.length})</td><td className={`${AMOUNT} font-bold`}>{amountWithSide(kind, total)}</td></tr></tfoot>
          )}
        </table>
        {!rows.length && <p className="p-3 text-slate-500">{data ? "لا توجد أرصدة." : error ? "" : "جاري التحميل..."}</p>}
      </div>
    </>
  );
}

function OpeningBalance({ kind, id, value }: { kind: Kind; id: number; value: number }) {
  const utils = trpc.useUtils();
  const [amount, setAmount] = useState(String(value));
  useEffect(() => setAmount(String(value)), [id, value]);
  const save = trpc.partyAccounts.setOpeningBalance.useMutation({
    onSuccess: () => { toast.success("تم حفظ الرصيد الافتتاحي"); void utils.partyAccounts.invalidate(); },
    onError: (e) => toast.error(e.message),
  });
  const valid = amount.trim() !== "" && Number.isFinite(Number(amount));
  return (
    <div className="flex flex-wrap items-center gap-2 mt-2 text-slate-600">
      <label className="flex items-center gap-1">
        {kind === "customer" ? "رصيد افتتاحي على العميل" : "رصيد افتتاحي للمورد"}
        <input type="number" step="0.01" className={`${INPUT} w-32`} value={amount} onChange={(e) => setAmount(e.target.value)} />
      </label>
      <button type="button" className={ACTION} disabled={!valid || Number(amount) === value || save.isPending} onClick={() => save.mutate({ kind, id, amount: Number(amount) })}>حفظ</button>
      <span className="text-[11px]">الرصيد قبل أول مستند في البرنامج. اكتبه بالسالب لو {kind === "customer" ? "العميل له فلوس" : "المورد عليه فلوس"}. ما بيعملش قيد.</span>
    </div>
  );
}

function Statement({ kind, id, onPick }: { kind: Kind; id: number | null; onPick: (id: number | null) => void }) {
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [postedOnly, setPostedOnly] = useState(false);
  const [includeCash, setIncludeCash] = useState(false);
  const [showLink, setShowLink] = useState(false);
  const [promise, setPromise] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const stamp = usePrintStamp(kind);
  const { data: parties = [] } = trpc.partyAccounts.balances.useQuery({ kind });
  const { data: me } = trpc.auth.me.useQuery();
  const { data: org } = trpc.orgs.currentOrg.useQuery();
  const { data, error } = trpc.partyAccounts.statement.useQuery({
    kind, id: id ?? 0, postedOnly, includeCash, ...(fromDate ? { fromDate } : {}), ...(toDate ? { toDate } : {}),
  }, { enabled: id !== null, staleTime: 0 });
  const isAdmin = me?.role === "admin" || me?.role === "superadmin";

  const print = () => {
    if (!data) return;
    const period = fromDate || toDate ? `${fromDate ? `من ${fromDate} ` : ""}${toDate ? `إلى ${toDate}` : ""}` : "كل الحركات";
    printTable(
      `${org?.name ? `${org.name} — ` : ""}كشف حساب ${LABEL[kind]}: ${data.party.name}`,
      [data.party.code, data.party.phone, data.party.taxNumber && `الرقم الضريبي ${data.party.taxNumber}`, period, postedOnly && "المرحّل فقط"].filter(Boolean).join(" — "),
      ["التاريخ", "المستند", "الرقم", "البيان", "مدين", "دائن", "الرصيد"],
      [
        ["", "رصيد سابق", "", "", "", "", amountWithSide(kind, data.opening)],
        ...data.lines.map((l) => [l.day, TYPES[l.type] ?? l.type, l.number, l.note, money(l.debit), money(l.credit), amountWithSide(kind, l.balance)]),
        ["", "الإجمالي", "", "", money(data.totalDebit), money(data.totalCredit), amountWithSide(kind, data.closing)],
      ], stamp.chosen,
    );
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 mb-2">
        <select className={`${INPUT} min-w-56`} aria-label={LABEL[kind]} value={id ?? ""} onChange={(e) => onPick(e.target.value ? Number(e.target.value) : null)}>
          <option value="">اختر {LABEL[kind]}</option>
          {parties.map((p) => <option key={p.id} value={p.id}>{p.code ? `${p.code} - ` : ""}{p.name}</option>)}
        </select>
        <label className="flex items-center gap-1">من <span role="group" aria-label="من تاريخ" className="inline-block w-40"><DateSegmentInput value={fromDate} onChange={setFromDate} standalone className="h-9 w-full text-xs" /></span></label>
        <label className="flex items-center gap-1">إلى <span role="group" aria-label="إلى تاريخ" className="inline-block w-40"><DateSegmentInput value={toDate} onChange={setToDate} standalone className="h-9 w-full text-xs" /></span></label>
        <PeriodPresets from={fromDate} to={toDate} onPick={(from, to) => { setFromDate(from); setToDate(to); }} />
        <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={postedOnly} onChange={() => setPostedOnly(!postedOnly)} /> المرحّل فقط</label>
        <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={includeCash} onChange={() => setIncludeCash(!includeCash)} /> اعرض الفواتير النقدية</label>
        {stamp.choices}
        <button type="button" className={ACTION} disabled={!data} onClick={print}>طباعة</button>
        {kind === "customer" && <button type="button" className={ACTION} disabled={!data} onClick={() => setShowLink(true)}>رابط العميل</button>}
        <button type="button" className={ACTION} disabled={!data} onClick={() => setConfirming(true)}>مصادقة رصيد</button>
        {kind === "customer" && <button type="button" className={ACTION} disabled={!data} onClick={() => setPromise(true)}>وعد بالسداد</button>}
      </div>
      {confirming && data && <DocumentPrintWindow doc={{ kind, id: data.party.id, ...(toDate ? { toDate } : {}) }} onClose={() => setConfirming(false)} />}
      {promise && data && <ReminderWindow reminder={{ ...newReminder("promise", data.party.id), amount: data.closing > 0.005 ? data.closing.toFixed(2) : "" }} onClose={() => setPromise(false)} />}
      {showLink && data && <CustomerLinkWindow customer={data.party} onClose={() => setShowLink(false)} />}
      {error && <p style={{ color: "#B91C1C" }}>{error.message}</p>}
      {id === null && <p className="p-3 text-slate-500">اختر {LABEL[kind]} عشان يظهر كشف حسابه.</p>}
      {id !== null && data && (
        <>
          <div className="border rounded overflow-x-auto bg-white" style={{ borderColor: BORDER }}>
            <table className="w-full">
              <thead style={{ background: HEAD_BG }}>
                <tr>
                  <th className={CELL}>التاريخ</th><th className={CELL}>المستند</th><th className={CELL}>الرقم</th><th className={CELL}>البيان</th><th className={CELL}>الحالة</th>
                  <th className="px-2 py-1 text-left">مدين</th><th className="px-2 py-1 text-left">دائن</th><th className="px-2 py-1 text-left">الرصيد</th>
                </tr>
              </thead>
              <tbody>
                <tr style={{ background: "#FAF9F6" }}><td colSpan={7} className={`${CELL} font-semibold`}>رصيد سابق</td><td className={AMOUNT}>{amountWithSide(kind, data.opening)}</td></tr>
                {data.lines.map((l) => (
                  <tr key={`${l.type}:${l.id}`} className="border-t" style={{ borderColor: "var(--tone-F0EDE8)" }}>
                    <td className={`${CELL} font-mono whitespace-nowrap`}>{l.day}</td>
                    <td className={CELL}>{TYPES[l.type] ?? l.type}</td>
                    <td className={`${CELL} font-mono`} dir="ltr">{l.number}</td>
                    <td className={CELL}>{l.note}</td>
                    <td className={CELL} style={{ color: l.posted ? "#15803D" : "#92400E" }}>{l.posted ? "مرحّل" : "غير مرحّل"}</td>
                    <td className={AMOUNT}>{l.debit ? money(l.debit) : ""}</td>
                    <td className={AMOUNT}>{l.credit ? money(l.credit) : ""}</td>
                    <td className={`${AMOUNT} font-semibold`}>{amountWithSide(kind, l.balance)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot style={{ background: HEAD_BG }}>
                <tr><td colSpan={5} className={`${CELL} font-bold`}>الإجمالي</td><td className={`${AMOUNT} font-bold`}>{money(data.totalDebit)}</td><td className={`${AMOUNT} font-bold`}>{money(data.totalCredit)}</td><td className={`${AMOUNT} font-bold`}>{amountWithSide(kind, data.closing)}</td></tr>
              </tfoot>
            </table>
          </div>
          {isAdmin && <OpeningBalance kind={kind} id={data.party.id} value={data.party.openingBalance} />}
          <p className="mt-2 text-[11px] text-slate-500">القيود اليدوية والسندات القديمة اللي من غير اختيار {LABEL[kind]} مش داخلة في الكشف.</p>
        </>
      )}
    </>
  );
}

export default function PartyAccountsPage({ kind, initialView }: { kind: Kind; initialView: "balances" | "statement" }) {
  const [view, setView] = useState(initialView);
  const [partyId, setPartyId] = useState<number | null>(null);
  const tab = (id: typeof view, label: string) => (
    <button type="button" role="tab" aria-selected={view === id} onClick={() => setView(id)} className="px-4 py-1.5 font-semibold rounded-t"
      style={view === id ? { background: "#406B93", color: "#fff" } : { color: "#475569" }}>{label}</button>
  );
  return (
    <div className="p-3" style={{ fontFamily: "'Cairo', Tahoma, Arial, sans-serif", fontSize: 12, direction: "rtl" }}>
      <div role="tablist" className="flex gap-1 mb-3 border-b" style={{ borderColor: "var(--tone-CFC8BA)" }}>
        {tab("balances", kind === "customer" ? "أرصدة العملاء" : "أرصدة الموردين")}
        {tab("statement", `كشف حساب ${LABEL[kind]}`)}
      </div>
      {view === "balances"
        ? <Balances kind={kind} onOpen={(id) => { setPartyId(id); setView("statement"); }} />
        : <Statement kind={kind} id={partyId} onPick={setPartyId} />}
    </div>
  );
}

export const CustomerBalancesPage = () => <PartyAccountsPage kind="customer" initialView="balances" />;
export const CustomerStatementPage = () => <PartyAccountsPage kind="customer" initialView="statement" />;
export const SupplierBalancesPage = () => <PartyAccountsPage kind="supplier" initialView="balances" />;
export const SupplierStatementPage = () => <PartyAccountsPage kind="supplier" initialView="statement" />;
