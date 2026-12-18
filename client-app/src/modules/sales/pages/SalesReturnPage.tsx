import DocumentInvoicePage, { type DocPageConfig } from "@/shared/components/DocumentInvoicePage";

/** Outside the screen: a new one at each render would register the command bar without end. */
const CONFIG: DocPageConfig = {
  pageTitle: "مردود المبيعات",
  docCategory: "sales",
  invoiceType: "return",
  journalDocType: "sales_return",
  docTypeFilter: "sales",
  partyLabel: "العميل",
  numberPrefix: "SRN",
  journalDropdownTitle: "دفاتر مردود المبيعات",
  basedOnOptions: [{ value: "sale", label: "فاتورة مبيعات" }],
  requireReference: true,
  requireReason: true,
  canPost: true,
  themeColor: "#C0392B",
};

export default function SalesReturnPage(props: { onExit?: () => void; registerExit?: (requestExit: () => void) => void; openId?: number | null; importFile?: File | null } = {}) {
  return (
    <DocumentInvoicePage {...props} config={CONFIG} />
  );
}
