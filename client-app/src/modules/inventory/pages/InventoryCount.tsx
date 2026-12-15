import { useState } from "react";
import { forDocuments } from "@/shared/lib/documentProducts";
import { fmtDate } from "@/shared/utils/dateUtils";
import { trpc } from "@/shared/lib/trpc";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { Label } from "@/core/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/core/ui/table";
import { toast } from "sonner";
import { ClipboardList, Plus } from "lucide-react";
import { useAuth } from "@/core/hooks/useAuth";
import ProductLookupCell from "@/shared/components/ProductLookupCell";
import DateSegmentInput from "@/shared/components/DateSegmentInput";
import { todayISO } from "@/shared/utils/dateUtils";
import "./InventoryCount.css";

type CountState = { id?: number; status: string; isPosted: boolean; approval?: string | null; approvalReason?: string | null };
const stateOf = (count: CountState) => count.status === "confirmed" && !count.isPosted && count.approval ? (count.approval === "pending" ? "بانتظار الاعتماد" : `مرفوض: ${count.approvalReason ?? ""}`) : count.status === "draft" ? "جاري العد" : count.status === "cancelled" ? "ملغي" : count.isPosted ? "مرحّل" : "معتمد، غير مرحّل";
const stateColor = (count: CountState) => count.status === "draft" ? "text-sky-700" : count.isPosted ? "text-emerald-700" : "text-amber-700";
const amount = (value: string | number | null) => Number(value ?? 0).toLocaleString("en-US", { maximumFractionDigits: 3 });

export default function InventoryCount() {
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const { data: counts = [], isLoading, error } = trpc.inventoryCount.list.useQuery();
  const { data: warehouses = [] } = trpc.warehouses.list.useQuery();
  const { data: products = [] } = trpc.products.list.useQuery(undefined, { select: forDocuments });
  const [creating, setCreating] = useState(false);
  const [warehouseId, setWarehouseId] = useState("");
  const [notes, setNotes] = useState("");
  const [countDate, setCountDate] = useState(todayISO());
  const [branch, setBranch] = useState<number | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("");
  const [onlyDifferences, setOnlyDifferences] = useState(false);
  const { data: count } = trpc.inventoryCount.get.useQuery({ id: openId ?? 0 }, { enabled: openId !== null });

  const refresh = () => { void utils.inventoryCount.invalidate(); };
  const action = (message: string, after?: () => void) => ({
    onSuccess: () => { toast.success(message); after?.(); },
    onError: (e: { message: string }) => { toast.error(e.message, { duration: 10000 }); },
    onSettled: refresh,
  });
  const create = trpc.inventoryCount.create.useMutation({
    onSuccess: (id) => { setCreating(false); setWarehouseId(""); setNotes(""); setCountDate(todayISO()); setOpenId(id); refresh(); },
    onError: (e) => toast.error(e.message),
  });
  const updateItem = trpc.inventoryCount.updateItem.useMutation({ onError: (e) => toast.error(e.message), onSettled: refresh });
  const addItem = trpc.inventoryCount.addItem.useMutation(action("تمت إضافة الصنف"));
  const changeDate = trpc.inventoryCount.changeDate.useMutation(action("اتحسب الرصيد في تاريخ الجرد"));
  const addMissing = trpc.inventoryCount.addMissing.useMutation({ onSuccess: (r) => toast.success(r.added ? `اتضاف ${r.added} صنف بدون رصيد` : "كل الأصناف موجودة في الجرد"), onError: (e) => toast.error(e.message), onSettled: refresh });
  const confirmCount = trpc.inventoryCount.confirm.useMutation({
    onSuccess: (data) => {
      if (data.postingError) toast.warning("الجرد اتعتمد، لكن الترحيل لم يتم", { description: data.postingError, duration: 10000 });
      else toast.success(`تم اعتماد الجرد${data.isPosted ? " وترحيله" : ""}`);
    },
    onError: (e) => toast.error(e.message, { duration: 10000 }),
    onSettled: refresh,
  });
  const reopen = trpc.inventoryCount.reopen.useMutation(action("الجرد رجع للعد"));
  const post = trpc.inventoryCount.post.useMutation(action("تم ترحيل الجرد"));
  const unpost = trpc.inventoryCount.unpost.useMutation(action("تم فك ترحيل الجرد"));
  const remove = trpc.inventoryCount.delete.useMutation(action("تم حذف الجرد", () => setOpenId(null)));
  const busy = [updateItem, addItem, changeDate, addMissing, confirmCount, reopen, post, unpost, remove].some((m) => m.isPending);
  const isManager = ["admin", "superadmin", "warehouse_manager"].includes(user?.role ?? "");
  const warehouseName = (id: number | null) => (warehouses as any[]).find((w) => w.id === id)?.name ?? "—";

  if (openId !== null) {
    if (!count) return <p className="p-4 text-muted-foreground">جاري التحميل...</p>;
    const isDraft = count.status === "draft";
    const text = filter.trim().toLowerCase();
    const items = count.items.filter((i) => (!onlyDifferences || Number(i.difference) !== 0) && (!text || i.productName.toLowerCase().includes(text)));
    const changed = count.items.filter((i) => Number(i.difference) !== 0);
    // A difference is worth the cost fixed when posted, or the warehouse average until then.
    const costOf = (i: typeof count.items[number]) => (count.isPosted ? Number(i.unitCost) : i.currentCost);
    const atCost = (i: typeof count.items[number]) => Number(i.difference) * costOf(i);
    const atPrice = (i: typeof count.items[number]) => Number(i.difference) * i.salePrice;
    const totalCost = items.reduce((sum, i) => sum + atCost(i), 0);
    const totalPrice = items.reduce((sum, i) => sum + atPrice(i), 0);
    const day = count.countDate ?? todayISO();
    const signed = (value: number) => <span dir="ltr" className={value > 0 ? "text-emerald-700" : value < 0 ? "text-red-700" : ""}>{value > 0 ? "+" : ""}{amount(value)}</span>;
    return (
      <div className="space-y-3" dir="rtl">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setOpenId(null)}>رجوع</Button>
          <h3 className="font-bold font-mono">{count.countNumber}</h3>
          <span className="text-sm">{warehouseName(count.warehouseId)}</span>
          <span className={`text-sm font-semibold ${stateColor(count)}`}>{stateOf(count)}</span>
          <div className="flex-1" />
          {isManager && isDraft && <>
            <Button size="sm" disabled={busy} onClick={() => { if (window.confirm(`اعتماد الجرد؟ هيتعدّل رصيد ${changed.length} صنف بالفرق.`)) confirmCount.mutate({ id: count.id }); }}>اعتماد الجرد</Button>
            <Button size="sm" variant="outline" className="text-destructive" disabled={busy} onClick={() => { if (window.confirm(`حذف الجرد ${count.countNumber}؟`)) remove.mutate({ id: count.id }); }}>حذف</Button>
          </>}
          {isManager && count.status === "confirmed" && !count.isPosted && <>
            <Button size="sm" disabled={busy} onClick={() => post.mutate({ id: count.id })}>ترحيل</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => reopen.mutate({ id: count.id })}>إرجاع للعد</Button>
          </>}
          {isManager && count.isPosted && <Button size="sm" variant="outline" disabled={busy} onClick={() => { if (window.confirm("فك ترحيل الجرد؟")) unpost.mutate({ id: count.id }); }}>فك الترحيل</Button>}
        </div>

        <div className="count-bar" role="group" aria-label="شريط الجرد">
          <span className="count-bar-label">تاريخ الجرد</span>
          {isDraft
            ? <DateSegmentInput className="count-bar-date" standalone value={day} onChange={(value) => { if (/^\d{4}-\d{2}-\d{2}$/.test(value) && value !== day) changeDate.mutate({ id: count.id, countDate: value }); }} />
            : <b className="font-mono">{day}</b>}
          {isDraft && <>
            <Button size="sm" variant="secondary" disabled={busy} title="يحسب الرصيد الدفتري في تاريخ الجرد لكل الأسطر" onClick={() => changeDate.mutate({ id: count.id, countDate: day })}>اعرض رصيد التاريخ</Button>
            <Button size="sm" variant="secondary" disabled={busy} title="يضيف سطرًا لكل صنف مخزني ليس في الجرد" onClick={() => addMissing.mutate({ id: count.id })}>إضافة أصناف بدون رصيد</Button>
          </>}
          <span className="count-bar-hint">القيد بتاريخ <b className="font-mono">{day}</b></span>
        </div>
        {isDraft && count.unposted.length > 0 && (
          <div role="alert" className="count-pending">
            فيه {count.unposted.length} مستند للمخزن حتى تاريخ الجرد لم يُرحَّل: {count.unposted.slice(0, 10).join("، ")}{count.unposted.length > 10 ? ` و${count.unposted.length - 10} غيرها` : ""}. رحّلها من مركز الترحيل قبل اعتماد الجرد.
          </div>
        )}
        {isDraft && <p className="text-xs text-muted-foreground">الرصيد الدفتري هو رصيد آخر يوم الجرد. عند الاعتماد يتعدّل الرصيد الحالي بالفرق بس، فاللي اتباع أو اتورد بعد تاريخ الجرد محسوب ومش هيضيع.</p>}

        <div className="flex flex-wrap items-center gap-3">
          <Input className="h-8 w-56" placeholder="بحث في الجرد" aria-label="بحث في الجرد" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <label className="flex items-center gap-1 text-sm cursor-pointer"><input type="checkbox" checked={onlyDifferences} onChange={() => setOnlyDifferences(!onlyDifferences)} /> الفروق فقط ({changed.length})</label>
          {isDraft && (
            <div className="w-72 border border-input rounded-md bg-white px-2 py-1">
              <ProductLookupCell value={search} placeholder="أضف صنف مش موجود في الجرد..." products={products as any[]} onChange={setSearch}
                onSelect={(product) => { addItem.mutate({ countId: count.id, productId: product.id }); setSearch(""); }}
                onNavigate={() => {}} onInvalid={() => toast.error("الصنف غير موجود")} />
            </div>
          )}
        </div>
        <div className="count-table-wrap">
          <table className="count-table">
            <thead>
              <tr>
                <th>الصنف</th>
                <th title="الرصيد الدفتري في آخر يوم الجرد">الرصيد في تاريخ الجرد</th>
                <th title="الرصيد الدفتري الآن">الرصيد الآني اليوم</th>
                <th>الكمية المعدودة</th>
                <th>الفرق</th>
                <th>قيمة الفرق بالتكلفة</th>
                <th>قيمة الفرق بسعر البيع</th>
                <th>ملحوظة</th>
              </tr>
            </thead>
            <tbody>
              {!items.length && <tr><td colSpan={8} className="count-empty">لا توجد أصناف</td></tr>}
              {items.map((item) => {
                const difference = Number(item.difference);
                return (
                  <tr key={item.id} className={difference ? "count-diff" : undefined}>
                    <td className="count-product">{item.productCode && <span className="count-code">[{item.productCode}]</span>} {item.productName}</td>
                    <td className="num">{amount(item.systemQuantity)}</td>
                    <td className={`num${item.liveQuantity !== Number(item.systemQuantity) ? " count-live-moved" : ""}`}>{amount(item.liveQuantity)}</td>
                    <td className="num">
                      {isDraft
                        ? <input key={item.actualQuantity} type="text" inputMode="decimal" aria-label={`الكمية المعدودة ${item.productName}`} defaultValue={Number(item.actualQuantity)} className="count-input"
                            onBlur={(e) => { const v = e.target.value.trim(); if (v === "" || !(Number(v) >= 0)) e.target.value = String(Number(item.actualQuantity)); else if (Number(v) !== Number(item.actualQuantity)) updateItem.mutate({ id: item.id, actualQuantity: v }); }} />
                        : amount(item.actualQuantity)}
                    </td>
                    <td className="num font-semibold">{signed(difference)}{difference !== 0 && <span className="count-kind">{difference > 0 ? "زيادة" : "عجز"}</span>}</td>
                    <td className="num">{difference ? signed(atCost(item)) : ""}</td>
                    <td className="num">{difference ? signed(atPrice(item)) : ""}</td>
                    <td>
                      {isDraft
                        ? <input key={item.note ?? ""} type="text" maxLength={500} aria-label={`ملحوظة ${item.productName}`} defaultValue={item.note ?? ""} className="count-note"
                            onBlur={(e) => { if (e.target.value.trim() !== (item.note ?? "")) updateItem.mutate({ id: item.id, note: e.target.value }); }} />
                        : item.note}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={5}>الإجمالي ({items.length} صنف، منها {items.filter((i) => Number(i.difference) !== 0).length} بفرق)</td>
                <td className="num">{signed(totalCost)}</td>
                <td className="num">{signed(totalPrice)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4" dir="rtl">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold flex items-center gap-2"><ClipboardList className="w-5 h-5 text-primary" /> جرد المخزون</h2>
        <Button onClick={() => setCreating(true)} size="sm" className="gap-2"><Plus className="w-4 h-4" /> جلسة جرد جديدة</Button>
      </div>
      <div className="count-bar" role="group" aria-label="الفرع">
        <span className="count-bar-label">الفرع</span>
        <Button size="sm" variant={branch === null ? "default" : "outline"} onClick={() => setBranch(null)}>الكل</Button>
        {(warehouses as any[]).map((w) => <Button key={w.id} size="sm" variant={branch === w.id ? "default" : "outline"} onClick={() => setBranch(w.id)}>{w.name}</Button>)}
      </div>
      {error && <p className="text-sm text-destructive">{error.message}</p>}
      <div className="border border-border rounded-xl overflow-x-auto bg-card">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/30">
              <TableHead className="text-right">رقم الجرد</TableHead><TableHead className="text-right">المخزن</TableHead><TableHead className="text-right">تاريخ الجرد</TableHead>
              <TableHead className="text-right">ملاحظات</TableHead><TableHead className="text-right">الحالة</TableHead><TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {!counts.length && <TableRow><TableCell colSpan={6} className="text-center py-10 text-muted-foreground">{isLoading ? "جاري التحميل..." : "لا توجد جلسات جرد بعد"}</TableCell></TableRow>}
            {counts.filter((c) => branch === null || c.warehouseId === branch).map((c) => (
              <TableRow key={c.id}>
                <TableCell className="font-mono">{c.countNumber}</TableCell><TableCell>{warehouseName(c.warehouseId)}</TableCell><TableCell className="font-mono">{c.countDate ?? fmtDate(c.createdAt)}</TableCell>
                <TableCell>{c.notes}</TableCell><TableCell className={`font-semibold ${stateColor(c)}`}>{stateOf(c)}</TableCell>
                <TableCell><Button size="sm" variant="outline" className="h-7" onClick={() => setOpenId(c.id)}>فتح</Button></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent className="max-w-sm" dir="rtl">
          <DialogHeader><DialogTitle>جلسة جرد جديدة</DialogTitle></DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="count-warehouse">المخزن *</Label>
            <select id="count-warehouse" className="w-full h-9 rounded-md border border-input bg-background px-2 text-sm" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
              <option value="">اختر المخزن</option>
              {(warehouses as any[]).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label>تاريخ الجرد *</Label>
            <DateSegmentInput standalone value={countDate} onChange={setCountDate} />
            <p className="text-xs text-muted-foreground">الرصيد الدفتري يتحسب لآخر اليوم ده، والقيد بتاريخه.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="count-notes">ملاحظات</Label>
            <Input id="count-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreating(false)}>إلغاء</Button>
            <Button disabled={!warehouseId || create.isPending} onClick={() => create.mutate({ warehouseId: Number(warehouseId), notes: notes.trim() || undefined, countDate })}>ابدأ العد</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
