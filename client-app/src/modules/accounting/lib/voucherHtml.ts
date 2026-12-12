import { fmtDate } from "@/shared/utils/dateUtils";
import { footHtml, type PrintStamp } from "@/shared/lib/signatures";

/** Text made safe to put in a print page. */
export const escapeHtml = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

/** The print page of a receipt or payment voucher. */
export function buildVoucherHtml(v: {
  voucherNumber: string;
  voucherDate: string | Date;
  party: string;
  amount: string | number;
  paymentMethod: string;
  description?: string;
  notes?: string;
  voucherType: "receipt" | "payment";
  /** In place of «سند قبض» / «سند صرف», e.g. «إيصال استلام» for the receipt of a paid invoice. */
  title?: string;
}, orgName?: string, templateCfg?: { primaryColor?: string } | null, foot: PrintStamp = {}) {
  const isReceipt = v.voucherType === "receipt";
  const defaultColor = isReceipt ? "#16A34A" : "#DC2626";
  const color     = templateCfg?.primaryColor ?? defaultColor;
  const titleAr   = v.title ?? (isReceipt ? "سند قبض" : "سند صرف");
  const titleEn   = isReceipt ? "RECEIPT VOUCHER" : "PAYMENT VOUCHER";
  const partyLabel = isReceipt ? "استُلم من / Received From" : "صُرف لـ / Paid To";
  const amt       = parseFloat(String(v.amount) || "0");
  const fmtAmt    = amt.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 3 });
  const dateStr   = fmtDate(v.voucherDate);
  const pmLabels: Record<string, string> = { cash: "نقدي / Cash", check: "شيك / Cheque", transfer: "تحويل / Transfer", card: "بطاقة / Card" };
  const pmLabel = pmLabels[v.paymentMethod] ?? v.paymentMethod;

  return `<!DOCTYPE html><html dir="rtl" lang="ar">
<head><meta charset="UTF-8"><title>${titleAr}</title>
<style>
  body{font-family:'Cairo',Tahoma,Arial,sans-serif;margin:0;padding:24px;background:#fff;color:#222;font-size:13px}
  .header{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid ${color};padding-bottom:12px;margin-bottom:16px}
  .title{font-size:22px;font-weight:bold;color:${color}}
  .title-en{font-size:13px;color:${color};opacity:.8}
  .org{font-size:12px;color:#555;text-align:left}
  .row{display:flex;gap:16px;margin-bottom:10px}
  .field{flex:1;border:1px solid #ddd;border-radius:4px;padding:6px 10px}
  .field label{font-size:10px;color:#888;display:block;margin-bottom:2px}
  .field .val{font-size:13px;font-weight:600}
  .amount-box{border:2px solid ${color};border-radius:8px;padding:16px 24px;text-align:center;margin:20px 0}
  .amount-label{font-size:11px;color:#666;margin-bottom:4px}
  .amount-val{font-size:28px;font-weight:bold;color:${color}}
  .sigs{display:flex;gap:32px;margin-top:40px;align-items:flex-end}
  .sig{flex:1;text-align:center;border-top:1px solid #999;padding-top:6px;font-size:11px;color:#666}
  @media print{body{padding:12px}@page{margin:10mm;size:A4}}
</style></head><body>
<div class="header">
  <div><div class="title">${titleAr}</div><div class="title-en">${titleEn}</div></div>
  <div class="org">${escapeHtml(orgName)}<br/><span style="font-size:11px;color:#888">${escapeHtml(v.voucherNumber)}</span></div>
</div>
<div class="row">
  <div class="field"><label>رقم السند / Voucher No.</label><div class="val">${escapeHtml(v.voucherNumber)}</div></div>
  <div class="field"><label>التاريخ / Date</label><div class="val">${dateStr}</div></div>
  <div class="field"><label>طريقة الدفع / Payment Method</label><div class="val">${escapeHtml(pmLabel)}</div></div>
</div>
<div class="row">
  <div class="field" style="flex:2"><label>${partyLabel}</label><div class="val">${escapeHtml(v.party || "—")}</div></div>
</div>
${v.description ? `<div class="row"><div class="field" style="flex:2"><label>البيان / Description</label><div class="val">${escapeHtml(v.description)}</div></div></div>` : ""}
${v.notes ? `<div class="row"><div class="field" style="flex:2"><label>ملاحظات / Notes</label><div class="val">${escapeHtml(v.notes)}</div></div></div>` : ""}
<div class="amount-box">
  <div class="amount-label">المبلغ / Amount</div>
  <div class="amount-val">${fmtAmt}</div>
</div>
<div class="sigs">
  <div class="sig">المستلم / Receiver</div>
  ${foot.signs?.length ? "" : `<div class="sig">المحاسب / Accountant</div><div class="sig">المدير / Manager</div>`}
</div>
${footHtml(foot)}
</body></html>`;
}
