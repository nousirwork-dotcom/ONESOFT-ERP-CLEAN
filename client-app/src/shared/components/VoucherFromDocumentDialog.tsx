import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { trpc } from "@/shared/lib/trpc";

/**
 * «سند صرف مخزني» / «سند توريد مخزني» from a document whose book moves stock by stock vouchers (0184): each stock line
 * with what it holds, what went (or came) already and what is left; the quantities going now, each up to what is left.
 * The voucher is saved as stock vouchers are and posts by their rules; it moves the stock and its cost.
 */
export function VoucherFromDocumentDialog({ table, id, onClose }: { table: "sales" | "purchase"; id: number; onClose: () => void }) {
  const utils = trpc.useUtils();
  const q = trpc.stockVouchers.documentStock.useQuery({ table, id }, { staleTime: 0 });
  const [qty, setQty] = useState<Record<number, string>>({});
  const [date, setDate] = useState(() => new Date().toLocaleDateString("en-CA"));
  const [notes, setNotes] = useState("");
  // Everything left, to start with.
  useEffect(() => { if (q.data) setQty(Object.fromEntries(q.data.lines.map(l => [l.productId, l.remaining ? String(Number(l.remaining.toFixed(4))) : "0"]))); }, [q.data]);
  const save = trpc.stockVouchers.createFromDocument.useMutation({
    onSuccess: (v) => {
      toast.success(`تم حفظ ${title} ${v.voucherNumber}${v.isPosted ? " وترحيله" : ""}`);
      void utils.stockVouchers.documentStock.invalidate({ table, id });
      onClose();
    },
    onError: (e) => toast.error(e.message),
  });
  const data = q.data;
  const title = data?.voucherType === "receipt" ? "سند توريد مخزني" : "سند صرف مخزني";
  const lines = (data?.lines ?? []).map(l => ({ ...l, now: Number(qty[l.productId] || 0) }));
  const wrong = lines.find(l => l.now < 0 || l.now > l.remaining + 0.00005);
  const any = lines.some(l => l.now > 0);
  const left = lines.every(l => l.remaining <= 0.00005);

  return (
    <Dialog open onOpenChange={() => !save.isPending && onClose()}>
      <DialogContent className="max-w-2xl" dir="rtl">
        <DialogHeader><DialogTitle>{title}{data ? ` من ${data.kindName} ${data.number}` : ""}</DialogTitle></DialogHeader>
        {q.isLoading && <p className="text-sm text-muted-foreground">جارٍ التحميل...</p>}
        {q.error && <p role="alert" className="text-sm text-destructive">{q.error.message}</p>}
        {data && data.stockAt !== "voucher" && <p role="alert" className="text-sm text-destructive">دفتر هذا المستند يخصم المخزون عند ترحيل المستند نفسه.</p>}
        {data && data.stockAt === "voucher" && (
          <form className="space-y-3" onSubmit={e => { e.preventDefault(); if (!wrong && any) save.mutate({ table, id, date, notes: notes.trim() || null, lines: lines.filter(l => l.now > 0).map(l => ({ productId: l.productId, quantity: l.now })) }); }}>
            {left ? <p className="text-sm text-emerald-700">تم {data.voucherType === "receipt" ? "توريد" : "صرف"} كل أصناف المستند.</p> : (
              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full text-sm">
                  <thead className="bg-muted/40 text-xs text-muted-foreground"><tr>
                    <th className="p-2 text-right">الصنف</th><th className="p-2 text-right">الوحدة</th><th className="p-2 text-left">في المستند</th>
                    <th className="p-2 text-left">{data.voucherType === "receipt" ? "ورد" : "صُرف"}</th><th className="p-2 text-left">المتبقي</th><th className="w-28 p-2 text-left">الآن</th>
                  </tr></thead>
                  <tbody>{lines.map(l => (
                    <tr key={l.productId} className="border-t">
                      <td className="p-2">{l.productName}</td><td className="p-2 text-muted-foreground">{l.unit ?? ""}</td>
                      <td className="p-2 text-left tabular-nums" dir="ltr">{Number(l.quantity.toFixed(4))}</td>
                      <td className="p-2 text-left tabular-nums" dir="ltr">{Number(l.delivered.toFixed(4))}</td>
                      <td className="p-2 text-left font-semibold tabular-nums" dir="ltr">{Number(l.remaining.toFixed(4))}</td>
                      <td className="p-1.5"><Input type="number" min={0} max={l.remaining} step="any" dir="ltr" aria-label={`كمية ${l.productName} الآن`} className="h-8 text-left"
                        aria-invalid={l.now > l.remaining + 0.00005} disabled={l.remaining <= 0.00005} value={qty[l.productId] ?? ""} onChange={e => setQty(v => ({ ...v, [l.productId]: e.target.value }))} /></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
            {!left && <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1 text-sm"><span className="block text-xs font-semibold text-muted-foreground">تاريخ السند</span><Input type="date" dir="ltr" value={date} onChange={e => setDate(e.target.value)} /></label>
              <label className="space-y-1 text-sm"><span className="block text-xs font-semibold text-muted-foreground">ملحوظة</span><Input value={notes} onChange={e => setNotes(e.target.value)} placeholder="مثال: الدفعة الأولى" /></label>
            </div>}
            {wrong && <p role="alert" className="text-xs text-destructive">«{wrong.productName}»: الكمية أكبر من المتبقي ({Number(wrong.remaining.toFixed(4))}).</p>}
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" size="sm" disabled={save.isPending} onClick={onClose}>إغلاق</Button>
              {!left && <Button type="submit" size="sm" disabled={save.isPending || !!wrong || !any}>{save.isPending ? "جارٍ الحفظ..." : `حفظ ${title}`}</Button>}
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
