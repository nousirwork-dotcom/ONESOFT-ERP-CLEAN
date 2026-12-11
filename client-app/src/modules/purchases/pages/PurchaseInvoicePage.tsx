import DocumentInvoicePage from "@/shared/components/DocumentInvoicePage";

export default function PurchaseInvoicePage(props: { onExit?: () => void; registerExit?: (requestExit: () => void) => void }) {
  return (
    <DocumentInvoicePage {...props} config={{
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
    }} />
  );
}
