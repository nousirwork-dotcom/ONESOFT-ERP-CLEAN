import { buildVoucherHtml } from "@/modules/accounting/pages/AccountingModule";
import POSReceiptModal, { parsePosConfig } from "@/shared/components/POSReceiptModal";
import { buildInvoiceHtml } from "@/shared/lib/buildInvoiceHtml";
import { TemplateEngine } from "@/shared/lib/print/TemplateEngine";
import { trpc } from "@/shared/lib/trpc";
import { PrintPreview } from "./PrintLibraryPage";

/** A template of the designer as it prints, with sample data. `layout` need not be saved. */
export default function TemplatePreview({ docType, name, layout, onClose }: { docType: string; name: string; layout: string | null | undefined; onClose: () => void }) {
  const { data: org } = trpc.orgs.currentOrg.useQuery();
  if (!org) return null;
  const day = new Date().toLocaleDateString("en-CA"); const seller = { sellerName: String(org.legalName || org.name), sellerTaxNumber: String(org.vatNumber || org.taxNumber || "300000000000003") };
  if (docType === "pos_receipt") return (
    <POSReceiptModal open onClose={onClose} templateConfig={parsePosConfig(layout)} qrSettings={null} data={{ ...seller, invoiceNumber: "0001", invoiceDate: day, invoiceTime: "12:00", customerName: "عميل نقدي", paymentMethod: "cash", lines: [{ productName: "صنف تجريبي", quantity: 2, unitPrice: 57.5, discount: 0, total: 115 }], subtotal: 115, discountTotal: 0, grandTotal: 115, paidAmount: 115, changeAmount: 0 }} />
  );
  const config = TemplateEngine.resolveConfig(layout); const voucher = docType === "receipt_voucher" || docType === "payment_voucher";
  const html = voucher
    ? buildVoucherHtml({ voucherNumber: "0001", voucherDate: day, party: docType === "receipt_voucher" ? "عميل تجريبي" : "مورد تجريبي", amount: 1150, paymentMethod: "cash", description: "بيان تجريبي", voucherType: docType === "receipt_voucher" ? "receipt" : "payment" }, org.name, config)
    : buildInvoiceHtml({
      ...seller, invoiceNumber: "0001", invoiceDate: day, deliveryDate: day, customerName: docType.startsWith("purchase") ? "مورد تجريبي" : "عميل تجريبي", customerTaxNumber: "300000000000003", paymentType: "cash", currency: "ريال سعودي",
      lines: [{ productCode: "1001", productName: "صنف تجريبي 1", quantity: "2", unit: "قطعة", unitPrice: "100", discountPct: "0", taxPct: "15", taxAmt: "30", total: "230" }, { productCode: "1002", productName: "صنف تجريبي 2", quantity: "1", unit: "كرتون", unitPrice: "50", discountPct: "0", taxPct: "15", taxAmt: "7.5", total: "57.5" }],
      subtotal: 250, discountTotal: 0, taxTotal: 37.5, grandTotal: 287.5, paidAmount: 287.5, remainingAmount: 0,
    }, config, undefined, undefined, undefined, docType);
  const wide = /@page\s*\{[^}]*landscape/.test(html);
  return <PrintPreview title={name} html={html} width={wide ? 297 : 210} onClose={onClose} />;
}
