import { useState } from "react";
import { FileText, Printer, X } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/core/ui/dialog";
import { Button } from "@/core/ui/button";
import VoucherSheet from "@/shared/components/VoucherSheet";
import { toArabicWords } from "@/shared/lib/buildInvoiceHtml";
import { buildVoucherHtml } from "@/modules/accounting/lib/voucherHtml";
import { printOut } from "@/shared/lib/print/directPrint";
import { trpc } from "@/shared/lib/trpc";
import { fmtDate } from "@/shared/utils/dateUtils";

/** What the customer paid on the invoice itself (not what was left on account). */
export type InvoiceReceiptData = {
  /** The receipt carries the invoice's own number. */
  number: string;
  date: string;
  customer: string;
  amount: number;
  /** The invoice's payment, by method code. */
  breakdown: Record<string, number>;
};

/** Amounts left on the customer's account: not received, so not on the receipt. */
const ON_ACCOUNT = ["ACCOUNT", "ACCOUNT_AMOUNT", "CUSTOMER_RECEIVABLE"];
const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const METHODS = [{ value: "cash", label: "نقدًا" }, { value: "bank", label: "تحويل بنكي" }, { value: "check", label: "شيك" }, { value: "other", label: "شبكة / أخرى" }];
const methodOf = (code: string) => /CASH/i.test(code) ? "cash" : /BANK|TRANSFER/i.test(code) ? "bank" : /CHE(C|QU)/i.test(code) ? "check" : "other";

/**
 * The related documents of a paid sales invoice: its receipt. A cash sale records the money in the invoice's own
 * entry, so the receipt has no entry of its own; it is shown and printed in the receipt voucher's design, numbered
 * as the invoice.
 */
export function InvoiceRelatedDocs({ receipt }: { receipt: InvoiceReceiptData | null }) {
  const [open, setOpen] = useState(false);
  return (
    <div dir="rtl" className="overflow-x-auto rounded border">
      <table className="w-full min-w-[600px] text-xs">
        <thead><tr className="bg-slate-100">{["النوع", "الرقم", "التاريخ", "المبلغ", ""].map((c) => <th key={c} className="whitespace-nowrap border-b px-2 py-2 text-right">{c}</th>)}</tr></thead>
        <tbody>
          {receipt ? (
            <tr className="border-b">
              <td className="px-2 py-2 font-semibold">إيصال استلام</td>
              <td className="px-2 py-2 font-mono" dir="ltr">{receipt.number}</td>
              <td className="px-2 py-2">{fmtDate(receipt.date)}</td>
              <td className="px-2 py-2 tabular-nums" dir="ltr">{money(receipt.amount)}</td>
              <td className="px-2 py-2"><Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => setOpen(true)}><FileText className="h-3.5 w-3.5" aria-hidden /> فتح</Button></td>
            </tr>
          ) : (
            <tr><td colSpan={5} className="px-3 py-10 text-center text-slate-500">لا توجد مستندات مرتبطة. يظهر إيصال الاستلام بعد حفظ فاتورة مدفوعة.</td></tr>
          )}
        </tbody>
      </table>
      {receipt && <InvoiceReceiptDialog open={open} onClose={() => setOpen(false)} receipt={receipt} />}
    </div>
  );
}

export function InvoiceReceiptDialog({ open, onClose, receipt }: { open: boolean; onClose: () => void; receipt: InvoiceReceiptData }) {
  const { data: methods = [] } = trpc.paymentMethods.list.useQuery(undefined, { enabled: open, staleTime: 60_000 });
  const { data: org } = trpc.orgs.currentOrg.useQuery(undefined, { enabled: open });
  const name = (code: string) => (methods as Array<{ code: string; nameAr: string }>).find((m) => m.code === code)?.nameAr ?? code;
  const paid = Object.entries(receipt.breakdown).filter(([code, v]) => v > 0.005 && !ON_ACCOUNT.includes(code));
  // What was actually received: the payment methods' sum when the invoice has them, else its paid amount.
  const amount = paid.length ? Math.round(paid.reduce((s, [, v]) => s + v, 0) * 100) / 100 : receipt.amount;
  // The main way it was paid; a cash sale with no breakdown was paid in cash.
  const main = paid.length ? paid.reduce((a, b) => (b[1] > a[1] ? b : a))[0] : "CASH";
  const how = paid.length ? paid.map(([code, v]) => `${name(code)} ${money(v)}`).join(" · ") : `نقدًا ${money(amount)}`;
  const ro = "flex h-8 w-full items-center rounded-[3px] border border-[#cfcfcf] bg-[#f5f5f5] px-3 text-xs";
  const description = `سداد فاتورة المبيعات ${receipt.number}`;
  const print = () => void printOut({
    html: buildVoucherHtml({ voucherNumber: receipt.number, voucherDate: receipt.date, party: receipt.customer, amount, paymentMethod: how, description, voucherType: "receipt", title: "إيصال استلام" }, org?.name),
    kind: "accounts", name: receipt.number,
  });
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="flex w-[min(1060px,calc(100vw-32px))] max-w-none flex-col gap-3 rounded-2xl !bg-white p-4 sm:max-w-none" dir="rtl">
        <DialogTitle className="flex items-center gap-2 text-sm">
          <FileText className="h-4 w-4 text-emerald-600" aria-hidden /> إيصال استلام {receipt.number}
          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-normal text-emerald-700">من الفاتورة — بدون قيد</span>
        </DialogTitle>
        <VoucherSheet
          number={<div className={ro} dir="ltr">{receipt.number}</div>}
          date={<div className={ro}>{fmtDate(receipt.date)}</div>}
          basedOn={<div className={ro}>فاتورة مبيعات</div>}
          party={<div className={ro}>{receipt.customer}</div>}
          amount={<div className="flex h-9 items-center justify-end rounded-[4px] border-2 border-primary bg-[#f4f9fd] px-3 text-lg font-bold tabular-nums text-[#1f4f7c]" dir="ltr">{money(amount)}</div>}
          methods={METHODS}
          method={methodOf(main)}
          to={<div className={ro}>{how}</div>}
          line={{ account: <span className="px-2 text-xs">{receipt.customer}</span>, description: <span className="px-2 text-xs">{description}</span>, amount: money(amount) }}
          words={toArabicWords(amount, "ريال سعودي")}
          total={money(amount)}
        />
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}><X className="ml-1 h-3 w-3" aria-hidden /> إغلاق</Button>
          <Button size="sm" onClick={print}><Printer className="ml-1 h-3 w-3" aria-hidden /> طباعة</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
