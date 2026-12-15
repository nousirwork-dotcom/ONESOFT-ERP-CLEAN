import { usePrintOnSave } from "@/shared/hooks/usePrintOnSave";
import { RelatedDocuments } from "@/shared/components/RelatedDocuments";
import DocumentPrintWindow from "@/shared/components/DocumentPrintWindow";
import { forDocuments } from "@/shared/lib/documentProducts";
import { useRef, useState } from "react";
import { fmtDate } from "@/shared/utils/dateUtils";
import { trpc } from "@/shared/lib/trpc";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/core/ui/table";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import SupplyReceiptDialog, { type EditedVoucher } from "./SupplyReceiptDialog";
import { PostedState } from "@/shared/components/ApprovalState";
import { DesktopWorkWindow } from "@/components/work-window";

type VoucherType = "receipt" | "issue" | "transfer" | "revaluation";
const TYPES: Record<VoucherType, string> = { receipt: "سند توريد", issue: "سند صرف", transfer: "سند تحويل", revaluation: "سند تقييم" };
const TITLES: Record<VoucherType, string> = { receipt: "سند توريد مخزني", issue: "سند صرف مخزني", transfer: "سند تحويل مخزني", revaluation: "سند تقييم المخزون" };

function VoucherDetails({ voucher, onClose }: { voucher: any; onClose: () => void }) {
  const { data, error } = trpc.stockVouchers.get.useQuery({ id: voucher.id });
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto" dir="rtl">
        <DialogHeader><DialogTitle>{TYPES[voucher.type as VoucherType]} {voucher.voucherNumber}</DialogTitle></DialogHeader>
        {(voucher.reason || voucher.notes) && <p className="text-sm">{[voucher.reason, voucher.notes].filter(Boolean).join(" — ")}</p>}
        {error && <p className="text-sm text-destructive">{error.message}</p>}
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-right">الصنف</TableHead><TableHead className="text-right">الوحدة</TableHead><TableHead className="text-right">{voucher.type === "revaluation" ? "الكمية المرحلة" : "الكمية"}</TableHead>
              {voucher.type === "revaluation" && <TableHead className="text-right">التكلفة القديمة</TableHead>}
              <TableHead className="text-right">{voucher.type === "revaluation" ? "التكلفة الجديدة" : "تكلفة الوحدة"}</TableHead><TableHead className="text-right">{voucher.type === "revaluation" ? "الفرق" : "الإجمالي"}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(data?.items ?? []).map((item) => (
              <TableRow key={item.id}>
                <TableCell>{item.productName}</TableCell><TableCell>{item.unit}</TableCell>
                <TableCell className="font-mono">{Number(item.quantity)}</TableCell>
                {voucher.type === "revaluation" && <TableCell className="font-mono">{item.avgCostBefore == null ? "—" : Number(item.avgCostBefore).toFixed(3)}</TableCell>}
                <TableCell className="font-mono">{Number(item.unitCost).toFixed(3)}</TableCell>
                <TableCell className="font-mono">{Number(item.totalCost).toFixed(3)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <section className="space-y-2"><h3 className="text-sm font-bold">مستندات مرتبطة</h3><RelatedDocuments doc={{ kind: "stock", id: voucher.id }} /></section>
        {!voucher.isPosted && voucher.type !== "receipt" && <p className="text-xs text-muted-foreground">{voucher.type === "revaluation" ? "الكمية والفرق يُحسبان عند الترحيل." : "التكلفة هتظهر بعد الترحيل."}</p>}
      </DialogContent>
    </Dialog>
  );
}

export default function StockVouchers({ initialTab = "receipt" }: { initialTab?: VoucherType }) {
  const utils = trpc.useUtils();
  const [type, setType] = useState<VoucherType>(initialTab);
  const { data: vouchers = [], isLoading, error } = trpc.stockVouchers.list.useQuery({ type });
  const { data: warehouses = [] } = trpc.warehouses.list.useQuery();
  const { data: suppliers = [] } = trpc.suppliers.list.useQuery();
  const { data: products = [] } = trpc.products.list.useQuery(undefined, { select: forDocuments });
  const [creating, setCreatingOnly] = useState(false);
  const [editing, setEditing] = useState<EditedVoucher | undefined>();
  const setCreating = (open: boolean) => { setEditing(undefined); setCreatingOnly(open); };
  const edit = async (id: number) => {
    try { setEditing(await utils.stockVouchers.get.fetch({ id }, { staleTime: 0 })); setCreatingOnly(true); }
    catch (e) { toast.error(e instanceof Error ? e.message : "تعذر فتح السند"); }
  };
  const [details, setDetails] = useState<any>(null);
  const [printId, setPrintId] = useState<number | null>(null);
  const closeReceiptRef = useRef<() => void>(() => setCreating(false));

  const done = (message: string) => ({
    onSuccess: () => { toast.success(message); },
    onError: (e: { message: string }) => { toast.error(e.message, { duration: 10000 }); },
    onSettled: () => { void utils.stockVouchers.list.invalidate(); },
  });
  const post = trpc.stockVouchers.post.useMutation(done("تم ترحيل السند"));
  const unpost = trpc.stockVouchers.unpost.useMutation(done("تم فك ترحيل السند"));
  const remove = trpc.stockVouchers.delete.useMutation(done("تم حذف السند"));
  const busy = post.isPending || unpost.isPending || remove.isPending;
  const warehouseName = (id: number | null) => (warehouses as any[]).find((w) => w.id === id)?.name ?? "—";
  const printOnSave = usePrintOnSave();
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
                      <Button size="sm" variant="outline" className="h-7" onClick={() => setDetails(v)}>عرض</Button>
                      <Button size="sm" variant="outline" className="h-7" onClick={() => setPrintId(v.id)}>طباعة</Button>
                      {!generated && !v.isPosted && (
                        <>
                          {!v.approval && <Button size="sm" className="h-7" disabled={busy} onClick={() => post.mutate({ id: v.id })}>ترحيل</Button>}
                          <Button size="sm" variant="outline" className="h-7" disabled={busy} onClick={() => void edit(v.id)}>تعديل</Button>
                          <Button size="sm" variant="outline" className="h-7 text-destructive" disabled={busy}
                            onClick={() => { if (window.confirm(`حذف السند ${v.voucherNumber}؟ كميته هترجع زي ما كانت.`)) remove.mutate({ id: v.id }); }}>حذف</Button>
                        </>
                      )}
                      {!generated && v.isPosted && (
                        <Button size="sm" variant="outline" className="h-7" disabled={busy}
                          onClick={() => { if (window.confirm(`فك ترحيل السند ${v.voucherNumber}؟`)) unpost.mutate({ id: v.id }); }}>فك الترحيل</Button>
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
            type={type}
            open
            edited={editing}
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
      {details && <VoucherDetails voucher={details} onClose={() => setDetails(null)} />}
    </div>
  );
}
