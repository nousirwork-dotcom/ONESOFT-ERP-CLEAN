import DocumentInvoicePage, { type DocPageConfig } from "@/shared/components/DocumentInvoicePage";

/** Outside the screen: a new one at each render would register the command bar without end. */
const CONFIG: DocPageConfig = {
  pageTitle: "أوامر الشراء",
  docCategory: "purchase",
  invoiceType: "order",
  journalDocType: "purchase_order",
  docTypeFilter: "purchases",
  partyLabel: "المورد",
  numberPrefix: "POD",
  journalDropdownTitle: "دفاتر أوامر الشراء",
  canPost: true, // posts as every document does, and moves nothing
  themeColor: "#1565C0",
};

export default function PurchaseOrderPage(props: { onExit?: () => void; registerExit?: (requestExit: () => void) => void; openId?: number | null; importFile?: File | null }) {
  return (
    <DocumentInvoicePage {...props} config={CONFIG} />
  );
}
