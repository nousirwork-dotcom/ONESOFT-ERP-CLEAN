import DocumentInvoicePage, { type DocPageConfig } from "@/shared/components/DocumentInvoicePage";

/** Outside the screen: a new one at each render would register the command bar without end. */
const CONFIG: DocPageConfig = {
  pageTitle: "فواتير المشتريات",
  docCategory: "purchase",
  invoiceType: "invoice",
  journalDocType: "purchase_invoice",
  docTypeFilter: "purchases",
  partyLabel: "المورد",
  numberPrefix: "PUR",
  journalDropdownTitle: "دفاتر فاتورة المشتريات",
  canPost: true,
  themeColor: "#4A5568",
};

export default function PurchaseInvoicePage(props: { onExit?: () => void; registerExit?: (requestExit: () => void) => void; openId?: number | null; importFile?: File | null }) {
  return (
    <DocumentInvoicePage {...props} config={CONFIG} />
  );
}
