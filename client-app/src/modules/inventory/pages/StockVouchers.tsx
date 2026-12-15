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

type VoucherType = "receipt" | "issue" | "transfer" | "revaluation";
const TYPES: Record<VoucherType, string> = { receipt: "سند توريد", issue: "سند صرف", transfer: "سند تحويل", revaluation: "سند تقييم" };
const TITLES: Record<VoucherType, string> = { receipt: "سند توريد مخزني", issue: "سند صرف مخزني", transfer: "سند تحويل مخزني", revaluation: "سند تقييم المخزون" };

export default function StockVouchers({ initialTab = "receipt" }: { initialTab?: VoucherType }) {
  const utils = trpc.useUtils();
  const [type, setType] = useState<VoucherType>(initialTab);
  const { data: vouchers = [], isLoading, error } = trpc.stockVouchers.list.useQuery({ type });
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

  return (
    <div className="erp-standard-ui space-y-4" dir="rtl">
      <div className="flex items-center justify-between">
        <div role="tablist" className="flex gap-1">
          {(Object.keys(TYPES) as VoucherType[]).map((t) => (
            <Button key={t} role="tab" aria-selected={type === t} size="sm" variant={type === t ? "default" : "outline"} onClick={() => setType(t)}>{TYPES[t]}</Button>
          ))}
        </div>
        <Button onClick={() => setCreating(true)} size="sm" className="gap-2"><Plus className="w-4 h-4" />{TYPES[type]} جديد</Button>
      </div>
      {error && <p className="text-sm text-destructive">{error.message}</p>}
      <div className="border border-border rounded-xl overflow-x-auto bg-card">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/30">
              <TableHead className="text-right">رقم السند</TableHead>
              <TableHead className="text-right">التاريخ</TableHead>
              <TableHead className="text-right">{type === "transfer" ? "من ← إلى" : "المخزن"}</TableHead>
              <TableHead className="text-right">السبب / المصدر</TableHead>
              <TableHead className="text-right">إجمالي التكلفة</TableHead>
              <TableHead className="text-right">الحالة</TableHead>
              <TableHead className="text-right">الإجراءات</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!vouchers.length && (
              <TableRow><TableCell colSpan={7} className="text-center py-10 text-muted-foreground">{isLoading ? "جاري التحميل..." : "لا توجد سندات بعد"}</TableCell></TableRow>
            )}
            {vouchers.map((v) => {
              // Made by posting an invoice: it is posted and unposted with that invoice.
              const generated = v.sourceDocId !== null;
              return (
                <TableRow key={v.id}>
                  <TableCell className="font-mono text-sm">{v.voucherNumber}</TableCell>
                  <TableCell className="text-sm">{fmtDate(v.voucherDate)}</TableCell>
                  <TableCell className="text-sm">{warehouseName(v.warehouseId)}{v.type === "transfer" && ` ← ${warehouseName(v.toWarehouseId)}`}</TableCell>
                  <TableCell className="text-sm">{v.reason ?? v.sourceDocNumber}</TableCell>
                  <TableCell className="font-mono">{Number(v.totalCost).toFixed(3)}</TableCell>
                  <TableCell><PostedState posted={v.isPosted} approval={v.approval} reason={v.approvalReason} /></TableCell>
                  <TableCell>
                    <div className="flex gap-1">
                      <Button size="sm" variant="outline" className="h-7" onClick={() => void edit(v.id, true)}>عرض</Button>
                      <Button size="sm" variant="outline" className="h-7" onClick={() => setPrintId(v.id)}>طباعة</Button>
                      {!generated && !v.isPosted && (
                        <>
                          {!v.approval && <Button size="sm" className="h-7" disabled={busy} onClick={() => post.mutate({ id: v.id })}>ترحيل</Button>}
                          <Button size="sm" variant="outline" className="h-7" disabled={busy} onClick={() => void edit(v.id)}>تعديل</Button>
                          <Button size="sm" variant="outline" className="h-7 text-destructive" disabled={busy}
                            onClick={() => { if (window.confirm(`حذف السند ${v.voucherNumber}؟ ستعود كمياته كما كانت.`)) remove.mutate({ id: v.id }); }}>حذف</Button>
                        </>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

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
