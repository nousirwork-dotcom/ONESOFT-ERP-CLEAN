import DocumentInvoicePage, { type DocPageConfig } from "@/shared/components/DocumentInvoicePage";

/** Outside the screen: a new one at each render would register the command bar without end. */
const CONFIG: DocPageConfig = {
  pageTitle: "أوامر البيع",
  docCategory: "sales",
  invoiceType: "order",
  journalDocType: "sales_order",
  docTypeFilter: "sales",
  partyLabel: "العميل",
  numberPrefix: "ORD",
  journalDropdownTitle: "دفاتر أوامر البيع",
  basedOnOptions: [
    { value: "quote", label: "عرض أسعار" },
  ],
  canPost: true, // posts as every document does, and moves nothing
  themeColor: "#1565C0",
};

export default function SalesOrderPage(props: { onExit?: () => void; registerExit?: (requestExit: () => void) => void; openId?: number | null; importFile?: File | null } = {}) {
  return (
    <DocumentInvoicePage {...props} config={CONFIG} />
  );
}
