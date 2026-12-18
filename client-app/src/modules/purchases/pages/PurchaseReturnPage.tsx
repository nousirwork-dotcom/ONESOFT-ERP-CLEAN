import DocumentInvoicePage, { type DocPageConfig } from "@/shared/components/DocumentInvoicePage";

/** Outside the screen: a new one at each render would register the command bar without end. */
const CONFIG: DocPageConfig = {
  pageTitle: "مردود المشتريات",
  docCategory: "purchase",
  invoiceType: "return",
  journalDocType: "purchase_return",
  docTypeFilter: "purchases",
  partyLabel: "المورد",
  numberPrefix: "PRN",
  journalDropdownTitle: "دفاتر مردود المشتريات",
  canPost: true, // a return posts as the invoice does (stock out at its average, the supplier credited)
  themeColor: "#4A5568",
};

export default function PurchaseReturnPage(props: { onExit?: () => void; registerExit?: (requestExit: () => void) => void; openId?: number | null; importFile?: File | null }) {
  return (
    <DocumentInvoicePage {...props} config={CONFIG} />
  );
}
