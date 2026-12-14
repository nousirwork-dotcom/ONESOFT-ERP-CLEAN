import DateSegmentInput from "@/shared/components/DateSegmentInput";
import { useState } from "react";
import OwnershipBar from "@/shared/components/OwnershipBar";
import { trpc } from "@/shared/lib/trpc";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../../server-app/src/routers/index";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { Label } from "@/core/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/core/ui/table";
import { toast } from "sonner";
import { Trash2 } from "lucide-react";
import ProductLookupCell from "@/shared/components/ProductLookupCell";

/**
 * New stock issue or transfer. No cost is entered: the goods go out at the
 * warehouse's average cost when the voucher is posted.
 */

type Item = { productId: number; productName: string; unit?: string; quantity: string };
/** A saved, unposted voucher opened again. */
export type EditedVoucher = NonNullable<inferRouterOutputs<AppRouter>["stockVouchers"]["get"]>;
type Props = {
  edited?: EditedVoucher;
  type: "issue" | "transfer";
  warehouses: Array<{ id: number; name: string }>;
  products: any[];
  onClose: () => void;
  onSaved: (saved: { id: number; journalId?: number | null; voucherNumber: string; isPosted: boolean; postingError?: string }) => void;
};

const localToday = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};
const SELECT = "w-full h-9 rounded-md border border-input bg-background px-2 text-sm";

export default function StockIssueDialog({ type, edited, warehouses, products, onClose, onSaved }: Props) {
  const isTransfer = type === "transfer";
  const [warehouseId, setWarehouseId] = useState(String(edited?.warehouseId ?? ""));
  const [toWarehouseId, setToWarehouseId] = useState(String(edited?.toWarehouseId ?? ""));
  const [voucherDate, setVoucherDate] = useState(edited ? new Date(edited.voucherDate).toLocaleDateString("en-CA") : localToday());
  const [reason, setReason] = useState(edited?.reason ?? "");
  const [notes, setNotes] = useState(edited?.notes ?? "");
  const [search, setSearch] = useState("");
  const [items, setItems] = useState<Item[]>(() => (edited?.items ?? []).map(item => ({ productId: item.productId!, productName: item.productName ?? "", unit: item.unit ?? undefined, quantity: String(Number(item.quantity)) })));
  const create = trpc.stockVouchers.create.useMutation({
    onSuccess: (saved) => onSaved(saved),
    onError: (e) => toast.error(e.message),
  });

  const save = () => {
    if (!warehouseId) return toast.error(isTransfer ? "اختر المخزن المحوِّل" : "اختر المخزن");
    if (isTransfer && !toWarehouseId) return toast.error("اختر المخزن المستلم");
    if (!voucherDate) return toast.error("حدد تاريخ السند");
    if (!items.length) return toast.error("أضف صنفاً واحداً على الأقل");
    const bad = items.findIndex((item) => !(Number(item.quantity) > 0));
    if (bad >= 0) return toast.error(`الكمية غير صحيحة في السطر ${bad + 1}`);
    create.mutate({
      type, voucherDate, replacedId: edited?.id,
      warehouseId: Number(warehouseId),
      toWarehouseId: isTransfer ? Number(toWarehouseId) : undefined,
      reason: reason.trim() || undefined,
      notes: notes.trim() || undefined,
      items: items.map((item) => ({ ...item, unitCost: "0", totalCost: "0" })),
    });
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto" dir="rtl">
        <OwnershipBar table="stock" id={edited?.id} />
        <DialogHeader><DialogTitle>{edited ? `تعديل السند ${edited.voucherNumber}` : isTransfer ? "سند تحويل جديد" : "سند صرف جديد"}</DialogTitle></DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="voucher-from">{isTransfer ? "من مخزن *" : "المخزن *"}</Label>
            <select id="voucher-from" className={SELECT} disabled={!!edited} value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
              <option value="">اختر المخزن</option>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
          {isTransfer && (
            <div className="space-y-1.5">
              <Label htmlFor="voucher-to">إلى مخزن *</Label>
              <select id="voucher-to" className={SELECT} value={toWarehouseId} onChange={(e) => setToWarehouseId(e.target.value)}>
                <option value="">اختر المخزن</option>
                {warehouses.filter((w) => String(w.id) !== warehouseId).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="voucher-date">التاريخ *</Label>
            <DateSegmentInput value={voucherDate} onChange={setVoucherDate} standalone className="h-9 w-full text-sm" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="voucher-reason">السبب</Label>
            <Input id="voucher-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder={isTransfer ? "سبب التحويل" : "مثلًا: تالف، استخدام داخلي"} />
          </div>
          <div className="space-y-1.5 col-span-2">
            <Label htmlFor="voucher-notes">ملاحظات</Label>
            <Input id="voucher-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label>إضافة أصناف</Label>
          <ProductLookupCell
            value={search}
            placeholder="ابحث بالكود أو الاسم أو الباركود..."
            products={products}
            onChange={setSearch}
            onSelect={(product) => {
              setItems((current) => [...current, { productId: product.id, productName: product.name, unit: product.unit ?? undefined, quantity: "1" }]);
              setSearch("");
            }}
            onNavigate={() => {}}
            onInvalid={() => toast.error("الصنف غير موجود")}
          />
        </div>
        {items.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow><TableHead className="text-right">الصنف</TableHead><TableHead className="text-right w-24">الوحدة</TableHead><TableHead className="text-right w-28">الكمية</TableHead><TableHead className="w-10" /></TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item, index) => (
                <TableRow key={index}>
                  <TableCell>{item.productName}</TableCell>
                  <TableCell>{item.unit}</TableCell>
                  <TableCell>
                    <Input type="number" min="0.001" step="0.001" aria-label={`كمية ${item.productName}`} value={item.quantity} className="h-8 w-24 text-center font-mono"
                      onChange={(e) => setItems((current) => current.map((x, i) => (i === index ? { ...x, quantity: e.target.value } : x)))} />
                  </TableCell>
                  <TableCell>
                    <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" aria-label={`حذف ${item.productName}`}
                      onClick={() => setItems((current) => current.filter((_, i) => i !== index))}><Trash2 className="w-3.5 h-3.5" /></Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <p className="text-xs text-muted-foreground">التكلفة بتتحسب من متوسط تكلفة المخزن وقت الترحيل.</p>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>إلغاء</Button>
          <Button onClick={save} disabled={create.isPending}>{create.isPending ? "جاري الحفظ..." : "حفظ السند"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
