import { usePrintOnSave } from "@/shared/hooks/usePrintOnSave";
import DocumentPrintWindow from "@/shared/components/DocumentPrintWindow";
import { forDocuments } from "@/shared/lib/documentProducts";
import { useRef, useState } from "react";
import { fmtDate } from "@/shared/utils/dateUtils";
import { trpc } from "@/shared/lib/trpc";
import { Button } from "@/core/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/core/ui/table";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import SupplyReceiptDialog, { type EditedVoucher, type ListTools } from "./SupplyReceiptDialog";
import { PostedState } from "@/shared/components/ApprovalState";
import { DesktopWorkWindow } from "@/components/work-window";
import DocumentsBrowser, { type BrowserRow, type BrowserTab } from "@/shared/components/DocumentsBrowser";
import { Warehouse } from "lucide-react";

type VoucherType = "receipt" | "issue" | "transfer" | "revaluation";
const TYPES: Record<VoucherType, string> = { receipt: "سند توريد", issue: "سند صرف", transfer: "سند تحويل", revaluation: "سند تقييم" };
const TITLES: Record<VoucherType, string> = { receipt: "سند توريد مخزني", issue: "سند صرف مخزني", transfer: "سند تحويل مخزني", revaluation: "سند تقييم المخزون" };

export default function StockVouchers({ initialTab = "receipt" }: { initialTab?: VoucherType }) {
  const utils = trpc.useUtils();
  const [type, setType] = useState<VoucherType>(initialTab);
  // Every type at once: each tab shows its count, as in sales and purchases.
  const { data: allVouchers = [], isLoading, error, refetch } = trpc.stockVouchers.list.useQuery({});
  const vouchers = allVouchers.filter((v) => v.type === type);
  const [range, setRange] = useState(() => { const now = new Date(); return { from: new Date(now.getFullYear(), now.getMonth(), 1).toLocaleDateString("en-CA"), to: now.toLocaleDateString("en-CA") }; });
  const { data: warehouses = [] } = trpc.warehouses.list.useQuery();
  const { data: suppliers = [] } = trpc.suppliers.list.useQuery();
  const { data: products = [] } = trpc.products.list.useQuery(undefined, { select: forDocuments });
  const [creating, setCreatingOnly] = useState(false);
  const [editing, setEditing] = useState<EditedVoucher | undefined>();
  const [viewing, setViewing] = useState(false);
  const setCreating = (open: boolean) => { setEditing(undefined); setViewing(false); setCreatingOnly(open); };
  /** The voucher in its own window: to change it, or only to see it (`view`). */
  const edit = async (id: number, view = false) => {
    try { setEditing(await utils.stockVouchers.get.fetch({ id }, { staleTime: 0 })); setViewing(view); setCreatingOnly(true); }
    catch (e) { toast.error(e instanceof Error ? e.message : "تعذر فتح السند"); }
  };
  const [printId, setPrintId] = useState<number | null>(null);
  const closeReceiptRef = useRef<() => void>(() => setCreating(false));

  const done = (message: string) => ({
    onSuccess: () => { toast.success(message); },
    onError: (e: { message: string }) => { toast.error(e.message, { duration: 10000 }); },
    onSettled: () => { void utils.stockVouchers.list.invalidate(); },
  });
  const post = trpc.stockVouchers.post.useMutation(done("تم ترحيل السند"));
  const remove = trpc.stockVouchers.delete.useMutation(done("تم حذف السند"));
  const busy = post.isPending || remove.isPending;
  const warehouseName = (id: number | null) => (warehouses as any[]).find((w) => w.id === id)?.name ?? "—";
  const printOnSave = usePrintOnSave();
  // The open voucher's toolbar: the vouchers around it in the list, and what the list does to it.
  const at = editing ? vouchers.findIndex((v) => v.id === editing.id) : -1;
  const openAt = (i: number) => (at >= 0 && i !== at && vouchers[i] ? () => void edit(vouchers[i].id, true) : undefined);
  const listTools: ListTools | undefined = editing && {
    onEdit: () => setViewing(false),
    onDelete: () => {
      if (!window.confirm(`حذف السند ${editing.voucherNumber}؟ ستعود كمياته كما كانت.`)) return;
      remove.mutate({ id: editing.id }, { onSuccess: () => setCreating(false) });
    },
    onPrint: () => setPrintId(editing.id),
    onNew: () => setCreating(true),
    onPost: () => post.mutate({ id: editing.id }, { onSuccess: () => void edit(editing.id, viewing) }),
    nav: { first: openAt(0), previous: openAt(at - 1), next: openAt(at + 1), last: openAt(vouchers.length - 1) },
  };
  const saved = (voucher: { id: number; journalId?: number | null; voucherNumber: string; isPosted: boolean; postingError?: string }) => {
    setCreating(false);
    void utils.stockVouchers.list.invalidate();
    if (voucher.postingError) toast.warning(`السند ${voucher.voucherNumber} اتحفظ، لكن الترحيل لم يتم`, { description: voucher.postingError, duration: 10000 });
    else toast.success(`تم حفظ السند ${voucher.voucherNumber}${voucher.isPosted ? " وترحيله" : ""}`);
    void printOnSave(voucher, () => setPrintId(voucher.id));
  };

  const TABS: BrowserTab[] = [
    { id: "receipt", label: "سندات التوريد", addLabel: "سند توريد جديد", color: "#0F766E" },
    { id: "issue", label: "سندات الصرف", addLabel: "سند صرف جديد", color: "#BE123C" },
    { id: "transfer", label: "سندات التحويل", addLabel: "سند تحويل جديد", color: "#4D7C0F" },
    { id: "revaluation", label: "سندات التقييم", addLabel: "سند تقييم جديد", color: "#7C3AED" },
  ];
  const rows: BrowserRow[] = allVouchers
    .filter((v) => { const day = String(v.voucherDate ?? "").slice(0, 10); return day >= range.from && day <= range.to; })
    .map((v) => ({
      id: v.id, type: v.type, number: v.voucherNumber, date: String(v.voucherDate ?? "").slice(0, 10),
      party: `${warehouseName(v.warehouseId)}${v.type === "transfer" ? ` ← ${warehouseName(v.toWarehouseId)}` : ""}${v.reason || v.sourceDocNumber ? ` — ${v.reason ?? v.sourceDocNumber}` : ""}`,
      total: Number(v.totalCost ?? 0), status: v.isPosted ? "posted" : "saved", branch: warehouseName(v.warehouseId),
    }));

  return (
    <div className="erp-standard-ui h-full" dir="rtl">
      {error && <p className="px-4 py-2 text-sm text-destructive">{error.message}</p>}
      <DocumentsBrowser title="سندات المخزون" icon={Warehouse} partyLabel="المخزن / البيان" tabs={TABS} initialTab={type} onTabChange={(t) => setType(t as VoucherType)}
        rows={rows} loading={isLoading} onRefresh={() => void refetch()} showMoney={false}
        onAdd={(t) => { setType(t as VoucherType); setCreating(true); }}
        onOpen={(row) => { setType(row.type as VoucherType); void edit(row.id, true); }}
        range={range} onRange={setRange} />

      {creating && (
        <DesktopWorkWindow title={TITLES[type]} preset="wide" placement="top-right" onClose={() => closeReceiptRef.current()}>
          <SupplyReceiptDialog
            key={editing?.id ?? "new"}
            listTools={listTools}
            type={type}
            open
            edited={editing}
            viewOnly={viewing}
            onClose={() => setCreating(false)}
            warehouses={warehouses as any}
            suppliers={suppliers as any}
            products={products as any}
            onSaved={saved}
            registerClose={(requestClose) => { closeReceiptRef.current = requestClose; }}
          />
        </DesktopWorkWindow>
      )}
      {printId && <DocumentPrintWindow doc={{ kind: "stock", id: printId }} onClose={() => setPrintId(null)} />}
    </div>
  );
}
