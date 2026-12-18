import SalesInvoicePage from "./SalesInvoicePage";

/**
 * «مردود المبيعات»: the sales invoice's own screen in its return mode — the same layout, payment window and tools —
 * on the returns' books, based on the sale it returns, with its reason.
 */
export default function SalesReturnPage(props: { onExit?: () => void; registerExit?: (requestExit: () => void) => void; openId?: number | null; importFile?: File | null } = {}) {
  return (
    <SalesInvoicePage kind="return" initialInvoiceId={props.openId ?? undefined} onClose={props.onExit} registerClose={props.registerExit} />
  );
}
