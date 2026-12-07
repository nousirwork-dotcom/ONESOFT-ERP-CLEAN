/**
 * buildInvoiceHtml.ts — دالة مستقلة لتوليد HTML الفاتورة الضريبية
 *
 * وضعان:
 *  • Positioned mode — عندما يحتوي cfg على elements[] (تخطيط INV01 من قاعدة البيانات)
 *  • Flow mode       — الوضع الكلاسيكي التدفقي (fallback)
 */

/* ══════════════ Element type (مشترك مع PrintTemplateDesigner) ══════════════ */
export type InvLayoutElement = {
  id:          string;
  type:        string;
  x: number;  y: number;
  w: number;  h: number;
  content?:    string;
  fontSize?:   number;
  fontWeight?: "normal" | "bold";
  textAlign?:  "right" | "left" | "center";
  color?:      string;
  bgColor?:    string;
  border?:     boolean;
};

/* ══════════════ Config type ══════════════ */
export type InvDocTemplateConfig = {
  type:         "config_v1";
  /** Optional renderer registered by the template itself, not by document type. */
  renderer?:    string;
  language:     "ar" | "bilingual";
  primaryColor: string;
  columns: {
    num: boolean; code: boolean; name: boolean; unit: boolean;
    qty: boolean; price: boolean; discount: boolean;
    taxable: boolean; taxRate: boolean; taxAmt: boolean; total: boolean;
  };
  minRows:  number;
  sections: {
    sellerInfo: boolean; customerInfo: boolean;
    amountInWords: boolean; pageNumber: boolean; signatures: boolean;
  };
  /* Extended fields from full TemplateLayout */
  elements?:    InvLayoutElement[];
  paperSize?:   string;
  orientation?: "portrait" | "landscape";
};

export interface InvPrintData {
  invoiceNumber: string;
  invoiceDate:   string;
  invoiceTime?:  string;
  deliveryDate?: string;
  warehouseName?: string;
  branchName?: string;
  customerName:  string;
  customerCode?: string;
  customerTaxNumber?:   string;
  customerBuildingNo?:  string;
  customerStreet?:      string;
  customerDistrict?:    string;
  customerCity?:        string;
  customerCountry?:     string;
  customerPostalCode?:  string;
  customerAdditionalNo?: string;
  salesperson?:  string;
  paymentType:  "cash" | "credit" | "partial";
  currency:     string;
  notes?:       string;
  lines: {
    productCode:  string;
    productName:  string;
    quantity:     string;
    unit:         string;
    unitPrice:    string;
    discountPct:  string;
    taxPct:       string;
    taxAmt:       string;
    total:        string;
  }[];
  subtotal:        number;
  discountTotal:   number;
  taxTotal:        number;
  grandTotal: number;
  /** Turns the total and tax into riyals for the QR of a foreign-currency invoice. */
  qrRate?: number;
  paidAmount:      number;
  remainingAmount: number;
  sellerName:          string;
  sellerNameEn?:       string;
  sellerTaxNumber:     string;
  sellerCommercialReg?: string;
  sellerCity?:         string;
  sellerCountry?:      string;
  sellerBuildingNo?:   string;
  sellerStreet?:       string;
  sellerDistrict?:     string;
  sellerPostalCode?:   string;
  sellerAdditionalNo?: string;
  sellerAddress?:      string;
  sellerPhone?:        string;
  sellerEmail?:        string;
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function formatPrintNumber(value: number | string, fractionDigits = 2): string {
  const number = typeof value === "number" ? value : parseFloat(value);
  if (!Number.isFinite(number)) return "0.00";
  return number.toLocaleString("en-US", {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });
}

function formatPrintDate(value?: string): string {
  return value ? escapeHtml(value) : "—";
}

function salesInvoiceCss(): string {
  return `
    :root {
      --invoice-brown: #5a2d06;
      --invoice-brown-dark: #3e1d03;
      --invoice-beige: #f8f1e7;
      --invoice-beige-soft: #fcf8f3;
      --invoice-border: #d8c4aa;
      --invoice-text: #2b2119;
      --invoice-white: #ffffff;
    }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; }
    body {
      background: #ece8e1;
      color: var(--invoice-text);
      font-family: Tahoma, Arial, sans-serif;
    }
    .invoiceScreen { min-height: 100vh; padding: 20px; }
    .salesInvoice {
      width: 297mm;
      min-height: 210mm;
      margin: 0 auto;
      padding: 8mm;
      direction: rtl;
      overflow: hidden;
      background: var(--invoice-white);
      border: 1.5px solid var(--invoice-brown);
      border-radius: 7px;
      box-shadow: 0 10px 35px rgba(65, 38, 13, 0.12);
    }
    .topHeader {
      display: grid;
      grid-template-columns: 1fr 150px 1fr;
      gap: 28px;
      align-items: center;
      min-height: 98px;
    }
    .companyBlock h1 {
      margin: 0 0 9px;
      color: var(--invoice-brown-dark);
      font-size: 22px;
      font-weight: 800;
    }
    .companyBlock p { margin: 3px 0; font-size: 11px; line-height: 1.35; }
    .companyBlock--en { text-align: left; }
    .companyBlock--ar { text-align: right; }
    .companyBlock--ar h1 { font-size: 25px; }
    .logoBox { display: flex; align-items: center; justify-content: center; }
    .logoBox img { width: 140px; height: 92px; object-fit: contain; }
    .titleBar {
      display: grid;
      grid-template-columns: 1fr auto 1fr;
      gap: 16px;
      align-items: center;
      margin: 6px 0 10px;
    }
    .titleBar__line { height: 1px; background: var(--invoice-brown); }
    .titleBadge {
      width: 230px;
      overflow: hidden;
      text-align: center;
      border: 1px solid #b56f3c;
      border-radius: 13px;
    }
    .titleBadge h2 {
      margin: 0;
      padding: 5px 18px;
      color: #fff;
      background: linear-gradient(180deg, #663607 0%, #4a2403 100%);
      font-size: 20px;
      line-height: 1.25;
    }
    .titleBadge p {
      margin: 0;
      padding: 4px 18px;
      font-family: Georgia, "Times New Roman", serif;
      font-size: 18px;
      line-height: 1.2;
    }
    .metadata {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 45%;
      margin-bottom: 9px;
    }
    .metaCard { overflow: hidden; border: 1px solid var(--invoice-border); border-radius: 10px; }
    .metaRow {
      display: grid;
      grid-template-columns: 1fr 1fr 1fr;
      min-height: 30px;
      align-items: center;
      border-bottom: 1px solid #eadfce;
      font-size: 11px;
    }
    .metaRow:last-child { border-bottom: 0; }
    .metaRow > * {
      height: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 5px 8px;
      border-left: 1px solid #eee2d3;
    }
    .metaRow > *:last-child { border-left: 0; }
    .metaLabel { font-weight: 700; }
    .parties {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
      margin-bottom: 10px;
    }
    .partyCard {
      overflow: hidden;
      border: 1px solid var(--invoice-border);
      border-radius: 9px;
    }
    .partyCard__header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 5px 12px;
      color: #fff;
      background: linear-gradient(180deg, #633407 0%, #4d2503 100%);
      font-size: 13px;
      font-weight: 800;
    }
    .partyRow {
      display: grid;
      grid-template-columns: 150px 1fr 125px;
      min-height: 23px;
      border-bottom: 1px solid #eadfce;
      font-size: 10px;
    }
    .partyRow:last-child { border-bottom: 0; }
    .partyRow > * {
      display: flex;
      align-items: center;
      padding: 3px 8px;
      border-left: 1px solid #eee2d3;
    }
    .partyRow > *:last-child { border-left: 0; }
    .partyRow__ar { justify-content: flex-start; }
    .partyRow__value { justify-content: center; font-weight: 700; text-align: center; overflow: hidden; text-overflow: ellipsis; }
    .partyRow__en { justify-content: flex-start; font-weight: 600; }
    .itemsSection { margin-bottom: 11px; }
    .itemsTable {
      width: 100%;
      border-collapse: separate;
      border-spacing: 0;
      table-layout: fixed;
      overflow: hidden;
      border: 1px solid var(--invoice-border);
      border-radius: 9px;
      font-size: 9px;
    }
    .itemsTable th, .itemsTable td {
      padding: 5px 4px;
      text-align: center;
      border-left: 1px solid #d7b995;
      border-bottom: 1px solid #d7b995;
    }
    .itemsTable th:last-child, .itemsTable td:last-child { border-left: 0; }
    .itemsTable tbody tr:last-child td { border-bottom: 0; }
    .itemsTable thead th {
      height: 64px;
      color: #fff;
      background: linear-gradient(180deg, #6b3b0d 0%, #4b2504 100%);
      vertical-align: middle;
      font-weight: 800;
    }
    .itemsTable thead span, .itemsTable thead small { display: block; }
    .itemsTable thead small { margin-top: 4px; font-size: 8px; font-weight: 600; }
    .itemsTable th:nth-child(1) { width: 4%; }
    .itemsTable th:nth-child(2) { width: 13%; }
    .itemsTable th:nth-child(3) { width: 19%; }
    .itemsTable th:nth-child(4) { width: 8%; }
    .itemsTable th:nth-child(5) { width: 9%; }
    .itemsTable th:nth-child(6) { width: 8%; }
    .itemsTable th:nth-child(7) { width: 11%; }
    .itemsTable th:nth-child(8) { width: 7%; }
    .itemsTable th:nth-child(9) { width: 10%; }
    .itemsTable th:nth-child(10) { width: 11%; }
    .itemsTable tbody td { height: 29px; background: #fff; font-size: 10px; }
    .itemNameCell { text-align: right !important; padding-right: 12px !important; }
    .lowerArea {
      display: grid;
      grid-template-columns: 1.42fr 0.78fr 180px;
      gap: 18px;
      align-items: stretch;
    }
    .totalsBox { overflow: hidden; border: 1px solid var(--invoice-border); border-radius: 9px; }
    .totalRow {
      display: grid;
      grid-template-columns: 1.7fr 1.05fr 130px;
      min-height: 31px;
      border-bottom: 1px solid #eadfce;
      font-size: 10px;
    }
    .totalRow:last-child { border-bottom: 0; }
    .totalRow > * {
      display: flex;
      align-items: center;
      padding: 5px 10px;
      border-left: 1px solid #eadfce;
    }
    .totalRow > *:last-child { border-left: 0; }
    .totalRow strong { justify-content: center; font-size: 14px; }
    .totalRow--grand {
      color: #fff;
      background: linear-gradient(180deg, #6b3b0d 0%, #4b2504 100%);
      font-weight: 800;
    }
    .noteBox {
      position: relative;
      min-height: 154px;
      padding: 22px 14px 10px;
      border: 1px solid var(--invoice-border);
      border-radius: 9px;
      background: linear-gradient(180deg, #fffdf9 0%, #fbf4ea 100%);
    }
    .noteBox h3 {
      position: absolute;
      top: -10px;
      right: 17px;
      left: 17px;
      margin: 0;
      padding: 4px 10px;
      color: #fff;
      text-align: center;
      background: linear-gradient(180deg, #6b3b0d 0%, #4b2504 100%);
      border-radius: 7px;
      font-size: 11px;
    }
    .noteBox p { margin: 3px 0; font-size: 10px; white-space: pre-wrap; }
    .qrBox {
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 154px;
      padding: 9px;
      border: 1px solid var(--invoice-border);
      border-radius: 9px;
      background: #fff;
    }
    .qrBox img {
      width: 40mm;
      height: 40mm;
      display: block;
      object-fit: contain;
      image-rendering: pixelated;
    }
    .amountWords {
      width: 76%;
      margin: 14px auto 0;
      padding: 8px 15px;
      text-align: center;
      border: 1px solid #ecdcc8;
      border-radius: 7px;
      background: #fdf8f1;
      font-size: 12px;
    }
    @page { size: A4 landscape; margin: 0; }
    @media (max-width: 1150px) { .invoiceScreen { overflow-x: auto; } }
    @media print {
      html, body { width: 297mm; min-height: 210mm; background: #fff; }
      .invoiceScreen { min-height: auto; padding: 0; background: #fff; }
      .salesInvoice {
        width: 297mm;
        min-height: 210mm;
        margin: 0;
        padding: 7mm;
        border: 0;
        border-radius: 0;
        box-shadow: none;
        print-color-adjust: exact;
        -webkit-print-color-adjust: exact;
      }
    }
  `;
}

function partyRowsHtml(rows: Array<[string, string, string]>): string {
  return rows.map(([ar, value, en]) => `
    <div class="partyRow">
      <span class="partyRow__ar">${escapeHtml(ar)}</span>
      <strong class="partyRow__value">${escapeHtml(value || "—")}</strong>
      <span class="partyRow__en" dir="ltr">${escapeHtml(en)}</span>
    </div>
  `).join("");
}

function salesPartyCard(titleAr: string, titleEn: string, rows: Array<[string, string, string]>): string {
  return `
    <section class="partyCard">
      <header class="partyCard__header">
        <span>${escapeHtml(titleAr)}</span>
        <span dir="ltr">${escapeHtml(titleEn)}</span>
      </header>
      <div class="partyCard__body">${partyRowsHtml(rows)}</div>
    </section>
  `;
}

function buildSalesInvoiceHtml(
  data: InvPrintData,
  qrDataUrl?: string,
): string {
  const sellerCountry = data.sellerCountry || "المملكة العربية السعودية";
  const customerCountry = data.customerCountry || "السعودية";
  const net = data.subtotal - data.discountTotal;
  const sellerNameEn = data.sellerNameEn || data.sellerName;
  const sellerAddress = data.sellerAddress || "";
  const customerAddress = data.customerStreet || "";
  const logoUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 160">
      <defs><pattern id="p" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
        <line x1="0" y1="0" x2="0" y2="8" stroke="#e7dfca" stroke-width="2"/>
      </pattern></defs>
      <rect width="240" height="160" fill="url(#p)"/>
      <path d="M120 18C69 18 34 46 34 82c0 38 50 58 86 70 36-12 86-32 86-70 0-36-35-64-86-64z" fill="#07933d"/>
      <path d="M120 37c34 0 58 18 58 43 0 24-33 40-58 49-25-9-58-25-58-49 0-25 24-43 58-43z" fill="#fff"/>
      <rect x="90" y="52" width="44" height="58" rx="4" fill="#07933d"/>
      <rect x="98" y="60" width="28" height="16" fill="#fff"/>
      <path d="M134 63h12c8 0 13 7 13 15v25c0 5 4 9 9 9s9-4 9-9V81" fill="none" stroke="#07933d" stroke-width="7" stroke-linecap="round"/>
      <path d="M162 64l13 13" stroke="#07933d" stroke-width="7" stroke-linecap="round"/>
    </svg>
  `)}`;
  const safeLines = data.lines.length > 0 ? data.lines : [{
    productCode: "—", productName: "—", quantity: "0", unit: "",
    unitPrice: "0", discountPct: "0", taxPct: "0", taxAmt: "0", total: "0",
  }];
  const lineRows = safeLines.map((line, index) => {
    const qty = parseFloat(line.quantity) || 0;
    const unitPrice = parseFloat(line.unitPrice) || 0;
    const discountPct = parseFloat(line.discountPct) || 0;
    const taxPct = parseFloat(line.taxPct) || 0;
    const discount = unitPrice * qty * discountPct / 100;
    const taxable = unitPrice * qty - discount;
    const tax = parseFloat(line.taxAmt) || taxable * taxPct / 100;
    const total = parseFloat(line.total) || taxable + tax;
    return `
      <tr>
        <td>${index + 1}</td>
        <td>${escapeHtml(line.productCode || "—")}</td>
        <td class="itemNameCell">${escapeHtml(line.productName || "—")}</td>
        <td>${escapeHtml(formatPrintNumber(qty, 2))}</td>
        <td>${escapeHtml(formatPrintNumber(unitPrice, 4))}</td>
        <td>${escapeHtml(formatPrintNumber(discount, 2))}</td>
        <td>${escapeHtml(formatPrintNumber(taxable, 2))}</td>
        <td>${escapeHtml(formatPrintNumber(taxPct, 0))}%</td>
        <td>${escapeHtml(formatPrintNumber(tax, 2))}</td>
        <td>${escapeHtml(formatPrintNumber(total, 2))}</td>
      </tr>
    `;
  }).join("");
  const note = data.notes?.trim() || "• 0";
  const qr = qrDataUrl
    ? `<img src="${escapeHtml(qrDataUrl)}" alt="ZATCA QR code" />`
    : "";
  const sellerRows: Array<[string, string, string]> = [
    ["الاسم", data.sellerName, "Name"],
    ["رقم المبنى", data.sellerBuildingNo || "—", "Building No"],
    ["اسم الشارع", data.sellerStreet || sellerAddress || "—", "Street Name"],
    ["سجل تجاري", data.sellerCommercialReg || "—", "Commercial Reg."],
    ["المدينة", data.sellerCity || "—", "City"],
    ["البلد", sellerCountry, "Country"],
    ["رقم البريد", data.sellerPostalCode || "—", "Postal Code"],
    ["رقم العنوان الإضافي", data.sellerAdditionalNo || "—", "Additional No"],
    ["رقم تسجيل ضريبة القيمة المضافة", data.sellerTaxNumber, "VAT Number"],
    ["المعرف أخرى", data.sellerPhone || "—", "Other ID"],
  ];
  const customerRows: Array<[string, string, string]> = [
    ["الاسم", data.customerName, "Name"],
    ["رقم المبنى", data.customerBuildingNo || "—", "Building No"],
    ["اسم الشارع", data.customerStreet || customerAddress || "—", "Street Name"],
    ["الحي", data.customerDistrict || "—", "District"],
    ["المدينة", data.customerCity || "—", "City"],
    ["البلد", customerCountry, "Country"],
    ["رقم البريد", data.customerPostalCode || "—", "Postal Code"],
    ["رقم العنوان الإضافي", data.customerAdditionalNo || "—", "Additional No"],
    ["رقم تسجيل ضريبة القيمة المضافة", data.customerTaxNumber || "—", "VAT Number"],
    ["المعرف أخرى", data.customerCode || "—", "Other ID"],
  ];
  const paymentText = data.paymentType === "cash" ? "نقداً" : data.paymentType === "credit" ? "آجل" : "جزئي";
  return `<!DOCTYPE html>
<html dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>فاتورة مبيعات ${escapeHtml(data.invoiceNumber)}</title>
  <style>${salesInvoiceCss()}</style>
</head>
<body>
  <div class="invoiceScreen">
    <article class="salesInvoice" id="sales-invoice-print">
      <header class="topHeader">
        <section class="companyBlock companyBlock--en" dir="ltr">
          <h1>${escapeHtml(sellerNameEn)}</h1>
          ${data.sellerCity || sellerCountry ? `<p>📍 ${escapeHtml([data.sellerCity, sellerCountry].filter(Boolean).join(" - "))}</p>` : ""}
          ${data.sellerPhone ? `<p>☎ ${escapeHtml(data.sellerPhone)}</p>` : ""}
          ${data.sellerEmail ? `<p>✉ ${escapeHtml(data.sellerEmail)}</p>` : ""}
        </section>
        <div class="logoBox"><img src="${logoUrl}" alt="Company logo" /></div>
        <section class="companyBlock companyBlock--ar"><h1>${escapeHtml(data.sellerName)}</h1></section>
      </header>
      <section class="titleBar">
        <span class="titleBar__line"></span>
        <div class="titleBadge"><h2>فاتورة مبيعات</h2><p>SALES INVOICE</p></div>
        <span class="titleBar__line"></span>
      </section>
      <section class="metadata">
        <div class="metaCard">
          <div class="metaRow"><span class="metaLabel">رقم الفاتورة</span><strong>${escapeHtml(data.invoiceNumber)}</strong><span dir="ltr">Invoice No</span></div>
          <div class="metaRow"><span class="metaLabel">مخزن</span><strong>${escapeHtml(data.warehouseName || data.branchName || "—")}</strong><span dir="ltr">Warehouse</span></div>
          <div class="metaRow"><span class="metaLabel">بائع</span><strong>${escapeHtml(data.salesperson || "—")}</strong><span dir="ltr">Sales man</span></div>
        </div>
        <div class="metaCard">
          <div class="metaRow"><span class="metaLabel">تاريخ التحرير</span><strong>${formatPrintDate(data.invoiceDate)}</strong><span dir="ltr">Issue Date</span></div>
          <div class="metaRow"><span class="metaLabel">تاريخ التوريد</span><strong>${formatPrintDate(data.deliveryDate || data.invoiceDate)}</strong><span dir="ltr">Delivery Date</span></div>
          <div class="metaRow"><span class="metaLabel">نوع السند</span><strong>${paymentText}</strong><span dir="ltr">Type</span></div>
        </div>
      </section>
      <section class="parties">
        ${salesPartyCard("العميل", "Customer", customerRows)}
        ${salesPartyCard("المورد", "Seller", sellerRows)}
      </section>
      <section class="itemsSection">
        <table class="itemsTable">
          <thead><tr>
            <th><span>م</span><small>No</small></th>
            <th><span>رقم الصنف</span><small>Item Code</small></th>
            <th class="itemNameHead"><span>تفاصيل السلع/خدمات</span><small>Item Name</small></th>
            <th><span>كمية</span><small>Quantity</small></th>
            <th><span>سعر الوحدة</span><small>Unit Price</small></th>
            <th><span>خصومات</span><small>Discount</small></th>
            <th><span>المبلغ الخاضع للضريبة</span><small>Taxable Amount</small></th>
            <th><span>نسبة الضريبة</span><small>Tax Rate</small></th>
            <th><span>مبلغ الضريبة</span><small>Tax Amount</small></th>
            <th><span>المجموع شامل الضريبة</span><small>SubTotal Incl VAT</small></th>
          </tr></thead>
          <tbody>${lineRows}</tbody>
        </table>
      </section>
      <section class="lowerArea">
        <div class="totalsBox">
          <div class="totalRow"><span>الإجمالي غير شامل ضريبة القيمة المضافة</span><span dir="ltr">Total (Excluding VAT)</span><strong>${escapeHtml(formatPrintNumber(data.subtotal))}</strong></div>
          <div class="totalRow"><span>خصومات تخفيض</span><span dir="ltr">Discount</span><strong>${escapeHtml(formatPrintNumber(data.discountTotal))}</strong></div>
          <div class="totalRow"><span>الصافي غير شامل ضريبة القيمة المضافة</span><span dir="ltr">Net (Excluding VAT)</span><strong>${escapeHtml(formatPrintNumber(net))}</strong></div>
          <div class="totalRow"><span>مجموعة ضريبة القيمة المضافة</span><span dir="ltr">VAT Total</span><strong>${escapeHtml(formatPrintNumber(data.taxTotal))}</strong></div>
          <div class="totalRow totalRow--grand"><span>إجمالي المبلغ المستحق</span><span dir="ltr">Total Amount due</span><strong>${escapeHtml(formatPrintNumber(data.grandTotal))}</strong></div>
        </div>
        <div class="noteBox"><h3>ملاحظة</h3><p>${escapeHtml(note)}</p></div>
        <div class="qrBox">${qr}</div>
      </section>
      <footer class="amountWords">${escapeHtml(toArabicWords(data.grandTotal, data.currency || "ريال سعودي"))}</footer>
    </article>
  </div>
</body>
</html>`;
}

/* ══════════════ Arabic words ══════════════ */
function toArabicWords(n: number, currency = "ريال"): string {
  const ones    = ["","واحد","اثنان","ثلاثة","أربعة","خمسة","ستة","سبعة","ثمانية","تسعة","عشرة",
    "أحد عشر","اثنا عشر","ثلاثة عشر","أربعة عشر","خمسة عشر","ستة عشر","سبعة عشر","ثمانية عشر","تسعة عشر"];
  const tens    = ["","","عشرون","ثلاثون","أربعون","خمسون","ستون","سبعون","ثمانون","تسعون"];
  const hundreds= ["","مئة","مئتان","ثلاثمائة","أربعمائة","خمسمائة","ستمائة","سبعمائة","ثمانمائة","تسعمائة"];
  function b1000(x: number): string {
    if (!x) return "";
    const h = Math.floor(x/100), rem = x%100, t = Math.floor(rem/10), o = rem%10;
    const p: string[] = [];
    if (h) p.push(hundreds[h]);
    if (rem < 20 && rem > 0) p.push(ones[rem]);
    else { if (t) p.push(tens[t]); if (o) p.push(ones[o]); }
    return p.join(" و");
  }
  const intPart = Math.floor(n);
  const decPart = Math.round((n - intPart) * 100);
  if (!intPart && !decPart) return `صفر ${currency}`;
  const parts: string[] = [];
  const M = Math.floor(intPart / 1_000_000), K = Math.floor((intPart % 1_000_000) / 1000), R = intPart % 1000;
  if (M) parts.push(`${b1000(M)} مليون`);
  if (K === 1) parts.push("ألف"); else if (K === 2) parts.push("ألفان"); else if (K > 2) parts.push(`${b1000(K)} آلاف`);
  if (R) parts.push(b1000(R));
  let result = `فقط ${parts.join(" و")} ${currency}`;
  if (decPart) result += ` و${b1000(decPart)} هللة`;
  return result + " لا غير";
}

/* ══════════════ Column definitions ══════════════ */
type ColKey = keyof InvDocTemplateConfig["columns"];
const COL_DEFS: { key: ColKey; arH: string; enH: string; w?: number; alignRight?: boolean }[] = [
  { key: "num",      arH: "م",                         enH: "No",                w: 26 },
  { key: "code",     arH: "رمز الصنف",                 enH: "Item Code",         w: 66 },
  { key: "name",     arH: "تفاصيل السلع / الخدمات",    enH: "Description",       alignRight: true },
  { key: "unit",     arH: "وحدة",                      enH: "Unit",              w: 40 },
  { key: "qty",      arH: "الكمية",                    enH: "Qty",               w: 48 },
  { key: "price",    arH: "سعر الوحدة",                enH: "Unit Price",        w: 60 },
  { key: "discount", arH: "الخصم",                     enH: "Discount",          w: 54 },
  { key: "taxable",  arH: "المبلغ الخاضع",             enH: "Taxable",           w: 66 },
  { key: "taxRate",  arH: "نسبة الضريبة",              enH: "Tax %",             w: 48 },
  { key: "taxAmt",   arH: "مبلغ الضريبة",              enH: "VAT Amount",        w: 62 },
  { key: "total",    arH: "الإجمالي (شامل ضريبة)",     enH: "Total Incl. VAT",   w: 76 },
];

function computeLines(data: InvPrintData) {
  return data.lines.map(ln => {
    const qty     = parseFloat(ln.quantity)    || 0;
    const price   = parseFloat(ln.unitPrice)   || 0;
    const discPct = parseFloat(ln.discountPct) || 0;
    const taxPct  = parseFloat(ln.taxPct)      || 0;
    const preDisc = qty * price;
    const discAmt = preDisc * discPct / 100;
    const taxable = preDisc - discAmt;
    const taxAmt  = taxable * taxPct / 100;
    return { preDisc, discAmt, taxable, taxAmt, totalWithTax: taxable + taxAmt };
  });
}

function getColVal(key: ColKey, ln: InvPrintData["lines"][0], calc: ReturnType<typeof computeLines>[0], idx: number): string {
  switch (key) {
    case "num":      return String(idx + 1);
    case "code":     return ln.productCode;
    case "name":     return ln.productName;
    case "unit":     return ln.unit;
    case "qty":      return ln.quantity;
    case "price":    return parseFloat(ln.unitPrice).toFixed(2);
    case "discount": return calc.discAmt.toFixed(2);
    case "taxable":  return calc.taxable.toFixed(2);
    case "taxRate":  return ln.taxPct + "%";
    case "taxAmt":   return calc.taxAmt.toFixed(2);
    case "total":    return calc.totalWithTax.toFixed(2);
  }
}

const DEFAULT_CFG: InvDocTemplateConfig = {
  type: "config_v1",
  language: "bilingual",
  primaryColor: "#406B93",
  columns: { num: true, code: true, name: true, unit: false, qty: true, price: true,
    discount: true, taxable: true, taxRate: true, taxAmt: true, total: true },
  minRows: 5,
  sections: { sellerInfo: true, customerInfo: true, amountInWords: true, pageNumber: true, signatures: false },
};

function hex2rgb(hex: string): string {
  const h = hex.replace("#", "");
  return `${parseInt(h.slice(0,2),16)},${parseInt(h.slice(2,4),16)},${parseInt(h.slice(4,6),16)}`;
}

/* ════════════════════════════════════════════════════════════════════
   POSITIONED MODE — يستخدم elements[] من TemplateLayout
   ════════════════════════════════════════════════════════════════════ */

function processVars(content: string, data: InvPrintData, amountWords: string): string {
  return content
    .replace(/\{\{AmountInWords\}\}/g, amountWords)
    .replace(/\{\{Notes\}\}/g,         data.notes ?? "")
    .replace(/\{\{InvoiceNo\}\}/g,     data.invoiceNumber)
    .replace(/\{\{InvoiceDate\}\}/g,   data.invoiceDate)
    .replace(/\{\{CustomerName\}\}/g,  data.customerName)
    .replace(/\{\{SalesmanName\}\}/g,  data.salesperson ?? "")
    .replace(/\{\{CompanyName\}\}/g,   data.sellerName);
}

function elStyle(el: InvLayoutElement, extra = ""): string {
  const parts = [
    "position:absolute",
    `left:${el.x}mm`, `top:${el.y}mm`,
    `width:${el.w}mm`, `height:${el.h}mm`,
    "overflow:hidden", "box-sizing:border-box",
    el.border ? `border:1px solid ${el.color ?? "#cccccc"}` : "",
    el.bgColor ? `background:${el.bgColor}` : "",
    extra,
  ];
  return parts.filter(Boolean).join(";");
}

function renderPosCompanyInfo(el: InvLayoutElement, data: InvPrintData, isBi: boolean, color: string): string {
  const fs = el.fontSize ?? 9;

  /* Build address line: buildingNo + street + district + city + postalCode */
  const addrParts: string[] = [];
  if (data.sellerBuildingNo && data.sellerStreet) addrParts.push(`${data.sellerBuildingNo} ${data.sellerStreet}`);
  else if (data.sellerStreet) addrParts.push(data.sellerStreet);
  if (data.sellerDistrict) addrParts.push(data.sellerDistrict);
  if (data.sellerCity)     addrParts.push(data.sellerCity);
  if (data.sellerPostalCode) addrParts.push(data.sellerPostalCode);
  const addrAr = addrParts.join("، ") || data.sellerAddress || "";
  const addrEn = [
    data.sellerBuildingNo && data.sellerStreet ? `${data.sellerBuildingNo} ${data.sellerStreet}` : data.sellerStreet,
    data.sellerDistrict, data.sellerCity, data.sellerPostalCode,
  ].filter(Boolean).join(", ");

  const row = (labelAr: string, labelEn: string, val: string | undefined) => {
    if (!val) return "";
    const lbl = isBi ? `${labelAr} / ${labelEn}` : labelAr;
    return `<tr>
      <td style="color:#777;font-size:${fs - 1}pt;padding:0.25mm 0.5mm;white-space:nowrap">${lbl}:</td>
      <td style="font-size:${fs}pt;padding:0.25mm 0.5mm;font-weight:500">${val}</td>
    </tr>`;
  };

  const tableRows = [
    row("الرقم الضريبي", "VAT No",  data.sellerTaxNumber),
    row("السجل التجاري", "CR",      data.sellerCommercialReg),
    addrAr ? `<tr><td style="color:#777;font-size:${fs-1}pt;padding:0.25mm 0.5mm;white-space:nowrap">${isBi?"العنوان / Address":"العنوان"}:</td><td style="font-size:${fs}pt;padding:0.25mm 0.5mm;font-weight:500">${isBi ? addrEn : addrAr}</td></tr>` : "",
    row("هاتف", "Tel", data.sellerPhone),
  ].filter(Boolean).join("");

  return `<div style="${elStyle(el)};direction:rtl">
    <div style="font-size:${fs + 1}pt;font-weight:bold;color:${color};padding:0.5mm 1mm;line-height:1.3">${data.sellerName}</div>
    ${isBi && data.sellerNameEn ? `<div style="font-size:${fs - 0.5}pt;color:${color};opacity:0.7;direction:ltr;text-align:left;padding:0 1mm;line-height:1.2">${data.sellerNameEn}</div>` : ""}
    <table style="border-collapse:collapse;width:100%">${tableRows}</table>
  </div>`;
}

function renderPosCustomerInfo(el: InvLayoutElement, data: InvPrintData, isBi: boolean, color: string, docType: string): string {
  const fs   = el.fontSize ?? 9;
  const lbl  = docType === "purchase_invoice" ? (isBi ? "المورد / Supplier" : "المورد") : (isBi ? "العميل / Customer" : "العميل");
  const rows = [
    ["الإسم",                    "Name",           data.customerName],
    ["رقم تسجيل ضريبة القيمة المضافة","VAT Number", data.customerTaxNumber],
    ["رقم المبنى",               "Building No",    data.customerBuildingNo],
    ["إسم الشارع",               "Street",         data.customerStreet],
    ["الحي",                     "District",       data.customerDistrict],
    ["المدينة",                  "City",           data.customerCity],
    ["الرمز البريدي",            "Postal Code",    data.customerPostalCode],
    ["كود العميل",               "Customer ID",    data.customerCode],
  ].filter(r => r[2]).map(([ar, en, val]) => `<tr>
    ${isBi ? `<td style="color:#888;font-size:${fs-1.5}pt;width:22mm;padding:0.3mm 0.5mm;vertical-align:top" dir="ltr">${en}:</td>` : ""}
    <td style="color:#555;width:${isBi?20:30}mm;font-size:${fs-1}pt;padding:0.3mm 0.5mm;vertical-align:top">${ar}:</td>
    <td style="font-weight:500;font-size:${fs}pt;padding:0.3mm 0.5mm;vertical-align:top">${val}</td>
  </tr>`).join("");

  const hdrBorder = el.border ? `border-bottom:1px solid ${el.color ?? "#ccc"}` : "";
  return `<div style="${elStyle(el)};direction:rtl">
    <div style="background:${color};color:#fff;padding:1mm 2mm;font-size:${fs}pt;font-weight:bold;${hdrBorder}">${lbl}</div>
    <table style="border-collapse:collapse;width:100%;padding:0.5mm">${rows}</table>
  </div>`;
}

function renderPosInvoiceInfo(el: InvLayoutElement, data: InvPrintData, isBi: boolean, color: string, paymentText: string): string {
  const fs  = el.fontSize ?? 9;
  const td  = `border:1px solid #ddd;padding:1mm 2mm;font-size:${fs}pt`;
  const tdL = `${td};color:#666;white-space:nowrap`;
  const tdV = `${td};font-weight:bold`;
  return `<div style="${elStyle(el)};direction:rtl">
    <table style="border-collapse:collapse;width:100%;height:100%">
      <tr>
        <td style="${tdL}">${isBi?"رقم الفاتورة<br><small>Invoice No</small>":"رقم الفاتورة"}</td>
        <td style="${tdV}">${data.invoiceNumber}</td>
        <td style="${tdL}">${isBi?"تاريخ التحرير<br><small>Issue Date</small>":"تاريخ التحرير"}</td>
        <td style="${tdV}">${data.invoiceDate}${data.invoiceTime?" "+data.invoiceTime.slice(0,5):""}</td>
        <td style="${tdL}">${isBi?"نوع السند<br><small>Type</small>":"نوع السند"}</td>
        <td style="${tdV}">${paymentText}</td>
        <td style="${tdL}">${isBi?"المندوب<br><small>Salesperson</small>":"المندوب"}</td>
        <td style="${tdV}">${data.salesperson||"—"}</td>
        <td style="${tdL}">${isBi?"العملة<br><small>Currency</small>":"العملة"}</td>
        <td style="${tdV}">${data.currency||"SAR"}</td>
      </tr>
    </table>
  </div>`;
}

function renderPosItemsTable(el: InvLayoutElement, data: InvPrintData, C: InvDocTemplateConfig, lineCalcs: ReturnType<typeof computeLines>, color: string, isBi: boolean): string {
  const fs          = el.fontSize ?? 9;
  const visibleCols = COL_DEFS.filter(c => C.columns[c.key]);
  const minRows     = C.minRows ?? 5;
  const emptyRows   = Math.max(0, minRows - data.lines.length);
  const colorRgb    = hex2rgb(color);

  const METRIC_KEYS: ColKey[] = ["qty","discount","taxable","taxRate","taxAmt","total"];
  const metricsCount   = METRIC_KEYS.filter(k => visibleCols.some(c => c.key === k)).length;
  const labelColSpan   = Math.max(1, visibleCols.length - metricsCount);

  const thS  = `border:1px solid rgba(${colorRgb},0.8);padding:1.5mm 1mm;text-align:center;background:${color};color:#fff;font-size:${fs}pt;vertical-align:middle`;
  const tdS  = `border:1px solid #d0d5dd;padding:1mm;text-align:center;font-size:${fs}pt;height:5mm;vertical-align:middle`;
  const tdSR = `${tdS};text-align:right;padding-right:1.5mm`;
  const sumS = `background:#eef2f8;font-weight:bold;font-size:${fs}pt`;

  const headHtml = visibleCols.map(c =>
    `<th style="${thS}${c.w?`;width:${c.w*0.45}mm`:""}">
      <div style="font-weight:bold">${c.arH}</div>
      ${isBi?`<div style="font-size:${fs-2}pt;opacity:0.82;font-weight:normal">${c.enH}</div>`:""}
    </th>`
  ).join("");

  const linesHtml = data.lines.map((ln, i) => {
    const calc = lineCalcs[i];
    const bg   = i%2===1?"background:#f7f9fc":"";
    return `<tr style="${bg}">${visibleCols.map(c => {
      const v   = getColVal(c.key, ln, calc, i);
      const sty = c.alignRight ? tdSR : tdS;
      return `<td style="${sty}">${v}</td>`;
    }).join("")}</tr>`;
  }).join("");

  const emptyHtml = Array(emptyRows).fill(null).map((_,i) => {
    const bg = (data.lines.length+i)%2===1?"background:#f7f9fc":"";
    return `<tr style="${bg}">${visibleCols.map(()=>`<td style="${tdS}">&nbsp;</td>`).join("")}</tr>`;
  }).join("");

  const sumRow = `<tr style="${sumS}">
    <td style="${tdSR};border:1px solid #d0d5dd" colspan="${labelColSpan}">${isBi?"المجموع / Total":"المجموع"}</td>
    ${C.columns.qty      ? `<td style="${tdS}">${data.lines.reduce((s,l)=>s+(parseFloat(l.quantity)||0),0).toFixed(2)}</td>` : ""}
    ${C.columns.discount ? `<td style="${tdS}">${data.discountTotal.toFixed(2)}</td>` : ""}
    ${C.columns.taxable  ? `<td style="${tdS}">${(data.subtotal-data.discountTotal).toFixed(2)}</td>` : ""}
    ${C.columns.taxRate  ? `<td style="${tdS}">—</td>` : ""}
    ${C.columns.taxAmt   ? `<td style="${tdS}">${data.taxTotal.toFixed(2)}</td>` : ""}
    ${C.columns.total    ? `<td style="${tdS}">${data.grandTotal.toFixed(2)}</td>` : ""}
  </tr>`;

  return `<div style="${elStyle(el, "overflow:visible")}">
    <table style="border-collapse:collapse;width:100%">
      <thead><tr>${headHtml}</tr></thead>
      <tbody>${linesHtml}${emptyHtml}${sumRow}</tbody>
    </table>
  </div>`;
}

function renderPosTotals(el: InvLayoutElement, data: InvPrintData, color: string, isBi: boolean): string {
  const fs         = el.fontSize ?? 10;
  const netExclVAT = data.subtotal - data.discountTotal;
  const sumTdLbl   = `border:1px solid #ccc;padding:1.5mm 2mm;font-size:${fs}pt`;
  const sumTdVal   = `border:1px solid #ccc;padding:1.5mm 2mm;font-size:${fs}pt;font-weight:bold;text-align:center;white-space:nowrap`;
  const rows = [
    { ar: "الإجمالي (غير شامل ضريبة)",  en: "Total (Excl. VAT)",   val: data.subtotal.toFixed(2),     grand: false },
    { ar: "الخصم",                       en: "Discount",            val: `(${data.discountTotal.toFixed(2)})`, grand: false },
    { ar: "الصافي (غير شامل ضريبة)",    en: "Net (Excl. VAT)",    val: netExclVAT.toFixed(2),        grand: false },
    { ar: "ضريبة القيمة المضافة (15%)", en: "VAT (15%)",           val: data.taxTotal.toFixed(2),     grand: false },
    { ar: "إجمالي المبلغ المستحق",      en: "Total Amount Due",    val: data.grandTotal.toFixed(2),   grand: true  },
  ];
  const rowsHtml = rows.map(r =>
    `<tr style="${r.grand?`background:${color};color:#fff`:""}">
      <td style="${sumTdVal}${r.grand?";color:#fff":""}">${r.val}</td>
      <td style="${sumTdLbl}${r.grand?";color:#fff;font-weight:bold":""}">
        ${r.ar}${isBi?`<span style="font-size:${fs-2}pt;opacity:0.72;margin-right:4px"> ${r.en}</span>`:""}
      </td>
    </tr>`
  ).join("");

  const bdr = el.border ? `border:1px solid ${el.color ?? "#ccc"}` : "";
  return `<div style="${elStyle(el)};${bdr};direction:rtl">
    <table style="border-collapse:collapse;width:100%">${rowsHtml}</table>
  </div>`;
}

function buildPositionedHtml(
  data: InvPrintData,
  C: InvDocTemplateConfig,
  qrDataUrl?: string,
  qrLabel = "QR Code",
  _qrSize = 100,
  docType = "sales_invoice",
): string {
  const color        = C.primaryColor;
  const isBi         = C.language === "bilingual";
  const elements     = C.elements ?? [];
  const lineCalcs    = computeLines(data);
  const netExclVAT   = data.subtotal - data.discountTotal;
  const amountWords  = toArabicWords(data.grandTotal, data.currency || "ريال");
  const paymentText  = data.paymentType === "cash"    ? (isBi?"نقداً / Cash":"نقداً")
                     : data.paymentType === "partial"  ? (isBi?"جزئي / Partial":"جزئي")
                                                       : (isBi?"آجل / Credit":"آجل");

  /* Paper size */
  const ps  = C.paperSize ?? "A4";
  const pW  = ps==="A5"?148:ps==="Thermal80"?80:ps==="Thermal58"?58:210;
  const pH  = ps==="A5"?210:ps==="Thermal80"?280:ps==="Thermal58"?280:297;

  const elemHtml = elements.map(el => {
    const fs  = el.fontSize ?? 9;
    const fw  = el.fontWeight ?? "normal";
    const ta  = el.textAlign  ?? "right";
    const col = el.color ?? "#111";

    switch (el.type) {

      case "line": {
        const lineColor = el.color ?? "#ccc";
        return `<div style="${elStyle(el, "background:" + lineColor + ";overflow:visible")}"></div>`;
      }

      case "vline": {
        const vlineColor = el.color ?? "#ccc";
        return `<div style="${elStyle(el)}"><div style="width:1px;height:100%;background:${vlineColor}"></div></div>`;
      }

      case "rect": {
        const rectColor = el.color ?? "#333";
        const rectBg    = el.bgColor ?? "transparent";
        return `<div style="${elStyle(el, "border:1.5px solid " + rectColor + ";background:" + rectBg)}"></div>`;
      }

      case "text": {
        const txt = processVars(el.content ?? "", data, amountWords);
        return `<div style="${elStyle(el)};font-size:${fs}pt;font-weight:${fw};text-align:${ta};color:${col};white-space:pre-line;display:flex;align-items:center;justify-content:${ta==="center"?"center":ta==="left"?"flex-end":"flex-start"};padding:0.5mm 1mm">${txt.replace(/\n/g,"<br>")}</div>`;
      }

      case "notes": {
        const txt = processVars(el.content ?? "", data, amountWords);
        return `<div style="${elStyle(el)};font-size:${fs}pt;color:${col};padding:1mm 1.5mm;white-space:pre-wrap;overflow:hidden">${txt.replace(/\n/g,"<br>")}</div>`;
      }

      case "qr":
        if (!qrDataUrl) return `<div style="${elStyle(el)}"></div>`;
        {
          const qrMm = Math.max(1, Math.min(el.w - 2, el.h - 4));
          const qrPx = Math.max(1, Math.round(qrMm * 3.7795));
          return `<div style="${elStyle(el)};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:0.5mm">
          <img
            src="${qrDataUrl}"
            width="${qrPx}"
            height="${qrPx}"
            style="width:${qrMm}mm;height:${qrMm}mm;object-fit:contain;image-rendering:pixelated;display:block"
          />
          <span style="font-size:6pt;color:#888">${qrLabel}</span>
        </div>`;
        }

      case "image":
        return `<div style="${elStyle(el)};display:flex;align-items:center;justify-content:center;opacity:0.3;font-size:${fs}pt;color:#999">شعار</div>`;

      case "company_info":
        return renderPosCompanyInfo(el, data, isBi, color);

      case "customer_info":
        return renderPosCustomerInfo(el, data, isBi, color, docType);

      case "invoice_info":
        return renderPosInvoiceInfo(el, data, isBi, color, paymentText);

      case "items_table":
        return renderPosItemsTable(el, data, C, lineCalcs, color, isBi);

      case "totals":
        return renderPosTotals(el, data, color, isBi);

      case "signature": {
        const sigLbl = el.content ?? (isBi?"التوقيع / Signature":"التوقيع");
        return `<div style="${elStyle(el)};display:flex;flex-direction:column;justify-content:flex-end;align-items:center;padding-bottom:1mm">
          <div style="width:80%;border-top:1px solid #999;padding-top:1mm;text-align:center;font-size:${fs}pt;color:${col}">${sigLbl}</div>
        </div>`;
      }

      case "barcode":
        return `<div style="${elStyle(el)};display:flex;align-items:center;justify-content:center;font-size:${fs-2}pt;color:#555">|||||||||||</div>`;

      default:
        return "";
    }
  }).join("\n");

  /* Summary rows below elements (if no totals element) */
  const hasTotals = elements.some(e => e.type === "totals");
  const hasNotes  = elements.some(e => e.type === "notes");
  const hasSummaryInFlow = !hasTotals; // fallback

  const extraHtml = hasSummaryInFlow ? buildFlowTotalsSection(data, C, netExclVAT, color, isBi, qrDataUrl, qrLabel) : "";
  const extraNotes = (!hasNotes && data.notes) ? `<div style="border-right:3px solid ${color};background:#fffbe8;padding:2mm 3mm;margin:2mm;font-size:9pt">ملحوظة: ${data.notes}</div>` : "";

  return `<!DOCTYPE html>
<html dir="rtl">
<head>
<meta charset="utf-8"/>
<title>فاتورة ${data.invoiceNumber}</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{font-family:'Tahoma','Arial',sans-serif;color:#111;background:#e8e8e8}
  .page{position:relative;width:${pW}mm;min-height:${pH}mm;margin:8mm auto;background:#fff;box-shadow:0 2px 12px rgba(0,0,0,0.2)}
  @media print{
    *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
    body{background:#fff;margin:0}
    .page{box-shadow:none;margin:0;width:${pW}mm;min-height:${pH}mm}
    @page{size:${ps};margin:0}
  }
</style>
</head>
<body>
<div class="page">
${elemHtml}
${extraHtml}${extraNotes}
</div>
</body>
</html>`;
}

/* Fallback totals block for positioned mode when no "totals" element exists */
function buildFlowTotalsSection(data: InvPrintData, C: InvDocTemplateConfig, netExclVAT: number, color: string, isBi: boolean, qrDataUrl?: string, qrLabel?: string): string {
  const qrHtml = qrDataUrl ? `<div style="display:flex;flex-direction:column;align-items:center;gap:2px;padding:5px;border:1px solid #ddd;border-radius:3px;margin-left:8px">
    <img src="${qrDataUrl}" width="80" height="80" style="display:block"/>
    <span style="font-size:7px;color:#888">${qrLabel}</span>
  </div>` : "";
  const summaryRows = [
    { ar:"الإجمالي (غير شامل ضريبة)", en:"Total (Excl. VAT)",  val:data.subtotal.toFixed(2),     grand:false },
    { ar:"الخصم",                      en:"Discount",           val:`(${data.discountTotal.toFixed(2)})`, grand:false },
    { ar:"الصافي (غير شامل ضريبة)",   en:"Net (Excl. VAT)",   val:netExclVAT.toFixed(2),        grand:false },
    { ar:"ضريبة القيمة المضافة (15%)",en:"VAT (15%)",          val:data.taxTotal.toFixed(2),     grand:false },
    { ar:"إجمالي المبلغ المستحق",     en:"Total Amount Due",   val:data.grandTotal.toFixed(2),   grand:true  },
  ];
  const sumTdL = "border:1px solid #ccc;padding:3px 6px;font-size:9px";
  const sumTdV = `${sumTdL};font-weight:bold;text-align:center;white-space:nowrap`;
  const summaryHtml = summaryRows.map(r =>
    `<tr style="${r.grand?`background:${color};color:#fff`:""}">
      <td style="${sumTdV}${r.grand?";color:#fff":""}">${r.val}</td>
      <td style="${sumTdL}${r.grand?";color:#fff;font-weight:bold":""}">
        ${r.ar}${isBi?`<span style="font-size:7.5px;opacity:0.75;margin-right:6px"> ${r.en}</span>`:""}
      </td>
    </tr>`
  ).join("");
  return `<div style="padding:0 5mm;margin-top:2mm;display:flex;align-items:flex-start;gap:8px">
    ${qrHtml}
    <div style="margin-right:auto;min-width:70mm">
      <table style="width:100%;border-collapse:collapse">${summaryHtml}</table>
    </div>
  </div>`;
}

/* ════════════════════════════════════════════════════════════════════
   FLOW MODE — التخطيط التدفقي الكلاسيكي (unchanged, fallback)
   ════════════════════════════════════════════════════════════════════ */

export function buildInvoiceHtml(
  data:      InvPrintData,
  cfg?:      InvDocTemplateConfig | null,
  qrDataUrl?: string,
  qrLabel  = "QR Code",
  qrSize   = 100,
  docType  = "sales_invoice",
): string {
  if (cfg?.renderer === "sales_invoice_reference_v1") {
    return buildSalesInvoiceHtml(data, qrDataUrl);
  }

  const C = cfg ?? DEFAULT_CFG;

  /* ── Use positioned mode when elements are defined ── */
  if (C.elements && C.elements.length > 0) {
    return buildPositionedHtml(data, C, qrDataUrl, qrLabel, qrSize, docType);
  }

  /* ── Flow mode (original) ── */
  const color    = C.primaryColor;
  const colorRgb = hex2rgb(color);
  const isBi     = C.language === "bilingual";
  const visibleCols  = COL_DEFS.filter(c => C.columns[c.key]);
  const METRIC_KEYS: ColKey[] = ["qty", "discount", "taxable", "taxRate", "taxAmt", "total"];
  const metricsCount = METRIC_KEYS.filter(k => visibleCols.some(c => c.key === k)).length;
  const labelColSpan = Math.max(1, visibleCols.length - metricsCount);
  const lineCalcs    = computeLines(data);
  const minRows      = C.minRows ?? 5;
  const emptyRows    = Math.max(0, minRows - data.lines.length);
  const netExclVAT   = data.subtotal - data.discountTotal;
  const amountWords  = C.sections.amountInWords ? toArabicWords(data.grandTotal, data.currency || "ريال") : "";

  const paymentText =
    data.paymentType === "cash"    ? (isBi ? "نقداً / Cash"   : "نقداً") :
    data.paymentType === "partial" ? (isBi ? "جزئي / Partial" : "جزئي") :
                                     (isBi ? "آجل / Credit"   : "آجل");

  const thS  = `border:1px solid rgba(${colorRgb},0.8);padding:4px 3px;text-align:center;background:${color};color:#fff;font-size:8.5px;vertical-align:middle`;
  const tdS  = `border:1px solid #d0d5dd;padding:2.5px 3px;text-align:center;font-size:8.5px;height:19px;vertical-align:middle`;
  const tdSR = `${tdS};text-align:right;padding-right:5px`;

  const headersHtml = visibleCols.map(c =>
    `<th style="${thS}${c.w ? `;width:${c.w}px` : ""}">
      <div style="font-weight:bold">${c.arH}</div>
      ${isBi ? `<div style="font-size:7px;opacity:0.82;font-weight:normal">${c.enH}</div>` : ""}
    </th>`
  ).join("");

  const linesHtml = data.lines.map((ln, i) => {
    const calc = lineCalcs[i];
    const bg   = i % 2 === 1 ? "background:#f7f9fc" : "";
    return `<tr style="${bg}">${visibleCols.map(c => {
      const v   = getColVal(c.key, ln, calc, i);
      const sty = c.alignRight ? tdSR : tdS;
      return `<td style="${sty}">${v}</td>`;
    }).join("")}</tr>`;
  }).join("");

  const emptyHtml = Array(emptyRows).fill(null).map((_, i) => {
    const bg = (data.lines.length + i) % 2 === 1 ? "background:#f7f9fc" : "";
    return `<tr style="${bg}">${visibleCols.map(() => `<td style="${tdS}">&nbsp;</td>`).join("")}</tr>`;
  }).join("");

  const sumRowStyle = `background:#eef2f8;font-weight:bold;font-size:8.5px`;
  const sumRow = `<tr style="${sumRowStyle}">
    <td style="${tdSR};border:1px solid #d0d5dd" colspan="${labelColSpan}">${isBi ? "المجموع / Total" : "المجموع"}</td>
    ${C.columns.qty      ? `<td style="${tdS}">${data.lines.reduce((s,l)=>s+(parseFloat(l.quantity)||0),0).toFixed(2)}</td>` : ""}
    ${C.columns.discount ? `<td style="${tdS}">${data.discountTotal.toFixed(2)}</td>` : ""}
    ${C.columns.taxable  ? `<td style="${tdS}">${netExclVAT.toFixed(2)}</td>` : ""}
    ${C.columns.taxRate  ? `<td style="${tdS}">—</td>` : ""}
    ${C.columns.taxAmt   ? `<td style="${tdS}">${data.taxTotal.toFixed(2)}</td>` : ""}
    ${C.columns.total    ? `<td style="${tdS}">${data.grandTotal.toFixed(2)}</td>` : ""}
  </tr>`;

  type Row3 = [string, string, string];
  const partyBox = (titleAr: string, titleEn: string, rows: Row3[]) => {
    const filtered = rows.filter(r => r[2]);
    return `<div style="flex:1;border:1px solid #ccc;overflow:hidden;border-radius:3px">
      <div style="background:${color};color:#fff;padding:3px 8px;font-size:9.5px;font-weight:bold">
        ${titleAr}${isBi ? ` <span style="font-size:8px;font-weight:normal;opacity:0.85">/ ${titleEn}</span>` : ""}
      </div>
      <div style="padding:5px 8px">
        <table style="width:100%;border-collapse:collapse;font-size:8px">
          ${filtered.map(([ar, en, val]) => `<tr>
            ${isBi ? `<td style="color:#888;width:82px;padding:1.5px 2px;vertical-align:top" dir="ltr">${en}:</td>` : ""}
            <td style="color:#555;width:${isBi ? 85 : 100}px;padding:1.5px 2px;vertical-align:top">${ar}:</td>
            <td style="font-weight:500;padding:1.5px 4px;vertical-align:top">${val}</td>
          </tr>`).join("")}
        </table>
      </div>
    </div>`;
  };

  const customerRows: Row3[] = [
    ["الإسم",                    "Name",           data.customerName],
    ["رقم تسجيل ضريبة القيمة المضافة","VAT Number", data.customerTaxNumber || ""],
    ["رقم المبنى",               "Building No",    data.customerBuildingNo || ""],
    ["إسم الشارع",               "Street",         data.customerStreet || ""],
    ["الحي",                     "District",       data.customerDistrict || ""],
    ["المدينة",                  "City",           data.customerCity || ""],
    ["الدولة",                   "Country",        data.customerCountry || ""],
    ["الرمز البريدي",            "Postal Code",    data.customerPostalCode || ""],
    ["كود العميل",               "Customer ID",    data.customerCode || ""],
  ];

  const sellerRows: Row3[] = [
    ["الإسم",                    "Name",           data.sellerName],
    ["رقم تسجيل ضريبة القيمة المضافة","VAT Number", data.sellerTaxNumber || ""],
    ["السجل التجاري",             "Comm. Reg",      data.sellerCommercialReg || ""],
    ["رقم المبنى",               "Building No",    data.sellerBuildingNo || ""],
    ["إسم الشارع",               "Street",         data.sellerStreet || ""],
    ["الحي",                     "District",       data.sellerDistrict || ""],
    ["المدينة",                  "City",           data.sellerCity || ""],
    ["الدولة",                   "Country",        data.sellerCountry || "المملكة العربية السعودية"],
    ["الرمز البريدي",            "Postal Code",    data.sellerPostalCode || ""],
    ["هاتف",                     "Phone",          data.sellerPhone || ""],
  ];

  const summaryRows = [
    { ar: "الإجمالي (غير شامل ضريبة القيمة المضافة)", en: "Total (Excl. VAT)",  val: data.subtotal.toFixed(2),      grand: false },
    { ar: "الخصم",                                    en: "Discount",           val: `(${data.discountTotal.toFixed(2)})`, grand: false },
    { ar: "الصافي (غير شامل ضريبة القيمة المضافة)",  en: "Net Amount (Excl.)", val: netExclVAT.toFixed(2),         grand: false },
    { ar: "ضريبة القيمة المضافة (15%)",              en: "VAT Amount (15%)",   val: data.taxTotal.toFixed(2),      grand: false },
    { ar: "إجمالي المبلغ المستحق",                   en: "Total Amount Due",   val: data.grandTotal.toFixed(2),    grand: true  },
  ];
  const sumTdLbl = `border:1px solid #ccc;padding:4px 8px;font-size:9px`;
  const sumTdVal = `border:1px solid #ccc;padding:4px 8px;font-size:9px;font-weight:bold;text-align:center;white-space:nowrap`;
  const summaryHtml = summaryRows.map(r =>
    `<tr style="${r.grand ? `background:${color};color:#fff` : ""}">
      <td style="${sumTdVal}${r.grand ? ";color:#fff" : ""}">${r.val}</td>
      <td style="${sumTdLbl}${r.grand ? ";color:#fff;font-weight:bold" : ""}">
        ${r.ar}${isBi ? `<span style="font-size:7.5px;opacity:0.75;margin-right:6px"> ${r.en}</span>` : ""}
      </td>
    </tr>`
  ).join("");

  const qrHtml = qrDataUrl
    ? `<div style="display:flex;flex-direction:column;align-items:center;gap:3px;padding:8px;border:1px solid #ddd;border-radius:3px;margin-left:8px">
         <img src="${qrDataUrl}" width="${qrSize}" height="${qrSize}" style="display:block;width:40mm;height:40mm;object-fit:contain;image-rendering:pixelated"/>
         <span style="font-size:7px;color:#888">${qrLabel}</span>
       </div>`
    : "";

  return `<!DOCTYPE html>
<html dir="rtl">
<head>
<meta charset="utf-8"/>
<title>فاتورة ${data.invoiceNumber}</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{font-family:'Tahoma','Arial',sans-serif;font-size:10px;color:#111;background:#fff;direction:rtl}
  .page{max-width:980px;margin:auto}
  @media print{body{margin:0}.page{padding:0}}
</style>
</head>
<body><div class="page">

  <div style="height:6px;background:${color}"></div>

  <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 18px 8px;border-bottom:2px solid ${color};gap:8px">
    ${isBi ? `<div style="flex:1;text-align:left;direction:ltr">
      <div style="font-size:14px;font-weight:bold;color:${color};line-height:1.3">${data.sellerNameEn || data.sellerName}</div>
      ${data.sellerPhone ? `<div style="font-size:8px;color:#666;margin-top:2px">Tel: ${data.sellerPhone}</div>` : ""}
      ${data.sellerTaxNumber ? `<div style="font-size:8px;color:#666">VAT No: ${data.sellerTaxNumber}</div>` : ""}
    </div>` : `<div style="flex:1"></div>`}
    <div style="flex:1;text-align:center">
      <div style="display:inline-block;border:2.5px solid ${color};padding:5px 22px;border-radius:2px;line-height:1.5">
        <div style="font-size:16px;font-weight:bold;color:${color}">${docType === "purchase_invoice" ? "فاتورة مشتريات" : "فاتورة ضريبية"}</div>
        ${isBi ? `<div style="font-size:11px;font-weight:bold;color:${color};opacity:0.85;letter-spacing:0.5px">${docType === "purchase_invoice" ? "PURCHASE INVOICE" : "TAX INVOICE"}</div>` : ""}
      </div>
    </div>
    <div style="flex:1;text-align:right">
      <div style="font-size:15px;font-weight:bold;color:${color};line-height:1.3">${data.sellerName}</div>
      ${data.sellerCommercialReg ? `<div style="font-size:8px;color:#666;margin-top:2px">س.ت: ${data.sellerCommercialReg}</div>` : ""}
      ${data.sellerCity ? `<div style="font-size:8px;color:#666">${data.sellerCity}${data.sellerCountry ? "، " + data.sellerCountry : ""}</div>` : ""}
    </div>
  </div>

  <div style="padding:6px 18px">
    <table style="width:100%;border-collapse:collapse;font-size:9px">
      <tr style="background:#f5f7fb">
        <td style="border:1px solid #ddd;padding:3.5px 7px;color:#666;width:90px">رقم الفاتورة${isBi ? `<br><span style="font-size:7.5px;color:#aaa">Invoice No</span>` : ""}</td>
        <td style="border:1px solid #ddd;padding:3.5px 7px;font-weight:bold;width:130px">${data.invoiceNumber}</td>
        <td style="border:1px solid #ddd;padding:3.5px 7px;color:#666;width:90px">تاريخ التحرير${isBi ? `<br><span style="font-size:7.5px;color:#aaa">Issue Date</span>` : ""}</td>
        <td style="border:1px solid #ddd;padding:3.5px 7px;font-weight:bold;width:110px">${data.invoiceDate}${data.invoiceTime ? " " + data.invoiceTime.slice(0,5) : ""}</td>
        <td style="border:1px solid #ddd;padding:3.5px 7px;color:#666;width:80px">نوع السند${isBi ? `<br><span style="font-size:7.5px;color:#aaa">Type</span>` : ""}</td>
        <td style="border:1px solid #ddd;padding:3.5px 7px;font-weight:bold">${paymentText}</td>
      </tr>
      <tr>
        <td style="border:1px solid #ddd;padding:3.5px 7px;color:#666">مندوب المبيعات${isBi ? `<br><span style="font-size:7.5px;color:#aaa">Salesperson</span>` : ""}</td>
        <td style="border:1px solid #ddd;padding:3.5px 7px;font-weight:bold">${data.salesperson || "—"}</td>
        <td style="border:1px solid #ddd;padding:3.5px 7px;color:#666">العملة${isBi ? `<br><span style="font-size:7.5px;color:#aaa">Currency</span>` : ""}</td>
        <td style="border:1px solid #ddd;padding:3.5px 7px;font-weight:bold">${data.currency || "SAR"}</td>
        <td style="border:1px solid #ddd;padding:3.5px 7px;color:#666" colspan="2"></td>
      </tr>
    </table>
  </div>

  ${(C.sections.customerInfo || C.sections.sellerInfo) ? `
  <div style="display:flex;gap:8px;padding:0 18px 8px">
    ${C.sections.customerInfo ? partyBox(docType === "purchase_invoice" ? "المورد" : "العميل", docType === "purchase_invoice" ? "Supplier" : "Customer", customerRows) : ""}
    ${C.sections.sellerInfo   ? partyBox("البائع", "Seller", sellerRows) : ""}
  </div>` : ""}

  ${data.notes ? `<div style="border-right:3px solid ${color};background:#fffbe8;padding:4px 10px;margin:0 18px 6px;font-size:9px">
    <strong>${isBi ? "ملحوظة / Note:" : "ملحوظة:"}</strong> ${data.notes}
  </div>` : ""}

  <div style="padding:0 18px;margin-bottom:8px">
    <table style="width:100%;border-collapse:collapse">
      <thead><tr>${headersHtml}</tr></thead>
      <tbody>${linesHtml}${emptyHtml}${sumRow}</tbody>
    </table>
  </div>

  <div style="padding:0 18px;margin-bottom:6px">
    <div style="display:flex;align-items:flex-start;gap:10px">
      ${qrHtml}
      <div style="margin-right:auto;min-width:310px">
        <table style="width:100%;border-collapse:collapse">${summaryHtml}</table>
      </div>
    </div>
  </div>

  ${C.sections.amountInWords && amountWords ? `
  <div style="border:1px solid #ccc;padding:5px 12px;margin:0 18px 5px;border-radius:2px;font-size:9.5px">
    <strong style="color:${color}">${isBi ? "المبلغ كتابةً / Amount in Words:" : "المبلغ كتابةً:"}</strong>
    <span style="font-weight:bold"> ${amountWords}</span>
  </div>` : ""}

  ${C.sections.signatures ? `
  <div style="display:flex;justify-content:space-around;padding:0 18px;margin-top:22px;margin-bottom:6px">
    ${[
      isBi ? "المدير / Manager"    : "المدير",
      isBi ? "المحاسب / Accountant": "المحاسب",
      isBi ? "المستلم / Receiver"  : "المستلم",
    ].map(s => `<div style="text-align:center;width:170px">
      <div style="border-top:1px solid #999;padding-top:4px;font-size:8px;color:#666;margin-top:28px">${s}</div>
    </div>`).join("")}
  </div>` : ""}

  ${C.sections.pageNumber ? `
  <div style="display:flex;justify-content:space-between;font-size:8px;color:#888;margin:4px 18px 0;border-top:1px solid #e0e0e0;padding-top:3px">
    <span>OneSoft ERP</span>
    <span>${isBi ? "صفحة 1 من 1 / Page 1 of 1" : "صفحة 1 من 1"}</span>
  </div>` : ""}

  <div style="height:4px;background:${color};margin-top:5px"></div>

</div></body></html>`;
}
