import DocumentInvoicePage, { type DocPageConfig } from "@/shared/components/DocumentInvoicePage";

/** Outside the screen: a new one at each render would register the command bar without end. */
const CONFIG: DocPageConfig = {
  pageTitle: "الإشعار المدين",
  docCategory: "sales",
  invoiceType: "debit_note",
  journalDocType: "debit_note",
  docTypeFilter: "sales",
  partyLabel: "العميل",
  numberPrefix: "SDN",
  journalDropdownTitle: "دفاتر الإشعار المدين",
  basedOnOptions: [{ value: "sale", label: "فاتورة مبيعات أصلية" }],
  requireReference: true,
  requireReason: true,
  canPost: true,
  themeColor: "#4A5568",
};

export default function SalesDebitNotePage(props: { onExit?: () => void; registerExit?: (requestExit: () => void) => void; openId?: number | null; importFile?: File | null } = {}) {
  return (
    <DocumentInvoicePage {...props} config={CONFIG} />
  );
}
