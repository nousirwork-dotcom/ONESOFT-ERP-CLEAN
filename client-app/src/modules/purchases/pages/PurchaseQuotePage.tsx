import DocumentInvoicePage, { type DocPageConfig } from "@/shared/components/DocumentInvoicePage";

/** Outside the screen: a new one at each render would register the command bar without end. */
const CONFIG: DocPageConfig = {
  pageTitle: "عروض أسعار المشتريات",
  docCategory: "purchase",
  // A supplier's offer: no stock and no account moves, and it is not posted (as a purchase order).
  invoiceType: "quote",
  journalDocType: "purchase_quote",
  docTypeFilter: "purchases",
  partyLabel: "المورد",
  numberPrefix: "PQ",
  journalDropdownTitle: "دفاتر عروض أسعار المشتريات",
  canPost: true, // posts as every document does, and moves nothing
  themeColor: "#4A5568",
};

export default function PurchaseQuotePage(props: { onExit?: () => void; registerExit?: (requestExit: () => void) => void; openId?: number | null; importFile?: File | null }) {
  return (
    <DocumentInvoicePage {...props} config={CONFIG} />
  );
}
