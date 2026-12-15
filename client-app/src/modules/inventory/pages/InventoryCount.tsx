import { useState } from "react";
import { forDocuments } from "@/shared/lib/documentProducts";
import { fmtDate, todayISO } from "@/shared/utils/dateUtils";
import { trpc } from "@/shared/lib/trpc";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { Label } from "@/core/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/core/ui/table";
import { toast } from "sonner";
import { ClipboardList, Plus, Scale } from "lucide-react";
import { useAuth } from "@/core/hooks/useAuth";
import DateSegmentInput from "@/shared/components/DateSegmentInput";
import CountWindow, { stateColor, stateOf } from "./CountWindow";
import "./InventoryCount.css";

const money = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 });

/** Counts: the list, by branch, each opening in its window; and «نتيجة الجرد», what the confirmed ones found. */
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
  const [showResults, setShowResults] = useState(false);
  const results = trpc.inventoryCount.results.useQuery(branch ? { warehouseId: branch } : undefined, { enabled: showResults });
  const create = trpc.inventoryCount.create.useMutation({
    onSuccess: (id) => { setCreating(false); setWarehouseId(""); setNotes(""); setCountDate(todayISO()); setOpenId(id); void utils.inventoryCount.invalidate(); },
    onError: (e) => toast.error(e.message),
  });
  const isManager = ["admin", "superadmin", "warehouse_manager"].includes(user?.role ?? "");
  const warehouseName = (id: number | null) => (warehouses as any[]).find((w) => w.id === id)?.name ?? "—";
  const signed = (value: number) => <span dir="ltr" className={value > 0 ? "text-emerald-700" : value < 0 ? "text-red-700" : ""}>{money(value)}</span>;

  return (
    <div className="space-y-4" dir="rtl">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold flex items-center gap-2"><ClipboardList className="w-5 h-5 text-primary" /> جرد المخزون</h2>
        <div className="flex items-center gap-2">
          <Button onClick={() => setShowResults(!showResults)} size="sm" variant={showResults ? "default" : "outline"} className="gap-2" title="الجرود المعتمدة: الفروقات وقيمتها بالتكلفة وبسعر البيع والمستندات المرتبطة"><Scale className="w-4 h-4" /> نتيجة الجرد</Button>
          <Button onClick={() => setCreating(true)} size="sm" className="gap-2"><Plus className="w-4 h-4" /> جلسة جرد جديدة</Button>
        </div>
      </div>
      <div className="count-bar" role="group" aria-label="الفرع">
        <span className="count-bar-label">الفرع</span>
        <Button size="sm" variant={branch === null ? "default" : "outline"} onClick={() => setBranch(null)}>الكل</Button>
        {(warehouses as any[]).map((w) => <Button key={w.id} size="sm" variant={branch === w.id ? "default" : "outline"} onClick={() => setBranch(w.id)}>{w.name}</Button>)}
      </div>
      {error && <p className="text-sm text-destructive">{error.message}</p>}
      {showResults ? (
        <div className="count-table-wrap">
          <table className="count-table">
            <thead>
              <tr><th rowSpan={2}>رقم الجرد</th><th rowSpan={2}>المخزن</th><th rowSpan={2}>تاريخ الجرد</th><th rowSpan={2}>أصناف بفرق</th>
                <th colSpan={3} className="count-group">العجز</th><th colSpan={3} className="count-group">الزيادة</th><th rowSpan={2}>الصافي بالتكلفة</th><th rowSpan={2}>السندات / القيود</th><th rowSpan={2}>الحالة</th></tr>
              <tr><th>الكمية</th><th>بالتكلفة</th><th>بسعر البيع</th><th>الكمية</th><th>بالتكلفة</th><th>بسعر البيع</th></tr>
            </thead>
            <tbody>
              {!results.data?.length && <tr><td colSpan={13} className="count-empty">{results.isLoading ? "جاري التحميل..." : "لا توجد جرود معتمدة"}</td></tr>}
              {results.data?.map((r) => (
                <tr key={r.id} className="cursor-pointer" onClick={() => setOpenId(r.id)} title="افتح الجرد">
                  <td className="font-mono">{r.number}</td><td>{warehouseName(r.warehouseId)}</td><td className="font-mono">{r.countDate}</td><td className="num">{r.lines}</td>
                  <td className="num">{r.shortQty ? money(r.shortQty) : ""}</td><td className="num">{r.shortCost ? signed(-r.shortCost) : ""}</td><td className="num">{r.shortSale ? signed(-r.shortSale) : ""}</td>
                  <td className="num">{r.overQty ? money(r.overQty) : ""}</td><td className="num">{r.overCost ? signed(r.overCost) : ""}</td><td className="num">{r.overSale ? signed(r.overSale) : ""}</td>
                  <td className="num">{signed(r.overCost - r.shortCost)}</td><td className="font-mono text-[11px]">{[r.vouchers, r.entry].filter(Boolean).join("، ")}</td>
                  <td>{r.isPosted ? "مرحّل" : "معتمد، غير مرحّل"}</td>
                </tr>
              ))}
            </tbody>
            {!!results.data?.length && <tfoot><tr><td colSpan={5}>الإجمالي</td>
              <td className="num">{signed(-results.data.reduce((s, r) => s + r.shortCost, 0))}</td><td className="num">{signed(-results.data.reduce((s, r) => s + r.shortSale, 0))}</td><td />
              <td className="num">{signed(results.data.reduce((s, r) => s + r.overCost, 0))}</td><td className="num">{signed(results.data.reduce((s, r) => s + r.overSale, 0))}</td>
              <td className="num">{signed(results.data.reduce((s, r) => s + r.overCost - r.shortCost, 0))}</td><td colSpan={2} /></tr></tfoot>}
          </table>
        </div>
      ) : (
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
      )}
      {openId !== null && <CountWindow key={openId} id={openId} warehouseName={warehouseName} products={products as unknown[]} isManager={isManager} onClose={() => setOpenId(null)} />}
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
