import DocumentInvoicePage, { type DocPageConfig } from "@/shared/components/DocumentInvoicePage";

/** Outside the screen: a new one at each render would register the command bar without end. */
const CONFIG: DocPageConfig = {
  pageTitle: "عروض أسعار المبيعات",
  docCategory: "sales",
  invoiceType: "quote",
  journalDocType: "sales_quote",
  docTypeFilter: "sales",
  partyLabel: "العميل",
  numberPrefix: "QTE",
  journalDropdownTitle: "دفاتر عروض الأسعار",
  canPost: false,
  themeColor: "#B45309",
};

export default function SalesQuotePage() {
  return (
    <DocumentInvoicePage config={CONFIG} />
  );
}
