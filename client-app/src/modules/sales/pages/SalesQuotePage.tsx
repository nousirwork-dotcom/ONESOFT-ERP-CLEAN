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
  canPost: true, // posts as every document does, and moves nothing
  themeColor: "#4A5568",
};

export default function SalesQuotePage(props: { onExit?: () => void; registerExit?: (requestExit: () => void) => void; openId?: number | null; importFile?: File | null } = {}) {
  return (
    <DocumentInvoicePage {...props} config={CONFIG} />
  );
}
