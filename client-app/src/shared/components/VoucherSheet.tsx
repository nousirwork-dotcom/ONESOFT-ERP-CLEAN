import type { ReactNode } from "react";

/**
 * The receipt voucher's layout, modelled on the journal entry window: the voucher's details, how the money came
 * in, the credit line on a plain sheet, and the amount in words with the total. The receipt voucher fills it with
 * inputs; the receipt shown from a paid invoice fills it with text. The window around it is the caller's.
 */
export type VoucherMethod = { value: string; label: string };

export default function VoucherSheet({
  number, date, basedOn, reference, party, partyNote, amount, currency,
  methods, method, onMethod, to, cheque, line, words, total, children,
}: {
  number: ReactNode;
  date: ReactNode;
  basedOn?: ReactNode;
  reference?: ReactNode;
  party: ReactNode;
  /** Beside the party, e.g. its balance. */
  partyNote?: ReactNode;
  amount: ReactNode;
  currency?: ReactNode;
  methods: VoucherMethod[];
  method: string;
  /** Left out: the method only shows. */
  onMethod?: (value: string) => void;
  /** The cash box or bank the money went into. */
  to: ReactNode;
  /** The cheque's details; shown only for a cheque. */
  cheque?: { number: ReactNode; bank: ReactNode; due?: ReactNode };
  line: { account: ReactNode; description: ReactNode; amount: ReactNode; costCenter?: ReactNode };
  words: string;
  total: string;
  /** Under the sheet, e.g. the book and currency choices of a new voucher. */
  children?: ReactNode;
}) {
  const box = "rounded-2xl border bg-muted/20 p-4";
  const head = (title: string) => <h3 className="mb-1 text-sm font-semibold">{title}</h3>;
  const label = "shrink-0 text-xs font-semibold text-[#333]";
  return (
    <div dir="rtl" className="flex min-h-0 flex-1 flex-col gap-2">
      {/* The voucher */}
      <section aria-label="بيانات السند" data-ui="card" className={`${box} space-y-2`}>
        {head("بيانات السند")}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className={label}>سند #</span><div className="w-52">{number}</div>
          <span className={label}>التاريخ</span><div className="w-36">{date}</div>
          {basedOn !== undefined && <><span className={label}>بناء على</span><div className="w-48">{basedOn}</div></>}
          {reference !== undefined && <div className="min-w-40 flex-1">{reference}</div>}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className={label}>مستلم من</span>
          <div className="flex min-w-64 flex-[1.4] items-center gap-2"><div className="min-w-0 flex-1">{party}</div>{partyNote && <span className="shrink-0 text-[11px] text-[#2f7d5b]">{partyNote}</span>}</div>
          <span className={label}>المبلغ</span><div className="w-48">{amount}</div>
          {currency !== undefined && <div className="w-36">{currency}</div>}
        </div>
      </section>

      {/* How the money came in */}
      <section aria-label="طريقة القبض" data-ui="card" className={`${box} space-y-2`}>
        {head("طريقة القبض")}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className={label}>طريقة القبض</span>
          <div role="radiogroup" aria-label="طريقة القبض" className="flex h-8 overflow-hidden rounded-[4px] border border-[#cfcfcf] bg-white">
            {methods.map((m) => {
              const on = m.value === method;
              return (
                <button key={m.value} type="button" role="radio" aria-checked={on} disabled={!onMethod && !on} onClick={() => onMethod?.(m.value)}
                  className={`px-4 text-xs transition-colors ${on ? "bg-primary font-semibold text-primary-foreground" : "text-[#444] hover:bg-[#f2f2f2] disabled:opacity-60"}`}>
                  {m.label}
                </button>
              );
            })}
          </div>
          <span className={label} title="الحساب المدين: حيث دخلت النقدية">إلى الصندوق / البنك</span><div className="min-w-64 flex-1">{to}</div>
        </div>
        {cheque && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className={label}>رقم الشيك</span><div className="w-40">{cheque.number}</div>
            <span className={label}>البنك المسحوب عليه</span><div className="w-56">{cheque.bank}</div>
            {cheque.due !== undefined && <><span className={label}>تاريخ الاستحقاق</span><div className="w-36">{cheque.due}</div></>}
          </div>
        )}
      </section>

      {/* The credit line, on a plain sheet as the journal's lines */}
      <section aria-label="الحساب الدائن" className="overflow-hidden rounded-xl border border-[#d9d9d9] bg-white">
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr data-ui="grid-head" className="h-8 bg-[var(--tone-EBE7DF)] text-[#4a3800]">
              <th className="w-9 font-semibold">#</th>
              <th className="w-[30%] text-start font-semibold ps-2" title="يُملأ بحساب العميل عند اختياره في «مستلم من»">الحساب الدائن (المدفوع منه)</th>
              <th className="text-start font-semibold ps-2">البيان</th>
              <th className="w-36 font-semibold">المبلغ</th>
              {line.costCenter !== undefined && <th className="w-40 font-semibold">مركز التكلفة</th>}
            </tr>
          </thead>
          <tbody>
            <tr className="h-9 border-b border-[var(--tone-EEEAE1)]">
              <td className="bg-[#f5f5f5] text-center font-bold text-primary">1</td>
              <td className="border-s border-[var(--tone-EEEAE1)] px-1">{line.account}</td>
              <td className="border-s border-[var(--tone-EEEAE1)] px-1">{line.description}</td>
              <td className="border-s border-[var(--tone-EEEAE1)] px-1 text-center font-bold tabular-nums text-[#1f4f7c]" dir="ltr">{line.amount}</td>
              {line.costCenter !== undefined && <td className="border-s border-[var(--tone-EEEAE1)] px-1">{line.costCenter}</td>}
            </tr>
          </tbody>
        </table>
      </section>

      {children}

      {/* The amount in words and the total */}
      <div className="mt-auto flex flex-wrap items-center gap-3 px-1">
        <span className="min-w-0 flex-1 text-sm text-[#6b5b77]">{words}</span>
        <span className="text-xs text-[#5a4f60]">إجمالي المقبوض</span>
        <span className="rounded-[4px] border border-[#cfcfcf] bg-white px-4 py-1 font-bold tabular-nums text-[#1f4f7c]" dir="ltr">{total}</span>
      </div>
    </div>
  );
}
