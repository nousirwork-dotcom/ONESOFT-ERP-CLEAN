/**
 * One count, in a window laid out as the receipt voucher: its particulars on the
 * side (type, warehouse, number from its book, count date, state), its lines
 * beside them, and, before it is confirmed, the vouchers posting will issue.
 */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { trpc } from "@/shared/lib/trpc";
import { Button } from "@/core/ui/button";
import { DesktopWorkWindow } from "@/components/work-window";
import ProductLookupCell from "@/shared/components/ProductLookupCell";
import DateSegmentInput from "@/shared/components/DateSegmentInput";
import { useToolbarActions } from "@/components/unified-toolbar/ToolbarActionsContext";
import type { ToolbarActionMap } from "@/components/unified-toolbar/toolbar.types";
import { todayISO } from "@/shared/utils/dateUtils";
import CountLines from "./CountLines";
import "./SupplyReceiptDialog.css";
import "./InventoryCount.css";

type CountState = { status: string; isPosted: boolean; approval?: string | null; approvalReason?: string | null };
export const stateOf = (count: CountState) => count.status === "confirmed" && !count.isPosted && count.approval ? (count.approval === "pending" ? "بانتظار الاعتماد" : `مرفوض: ${count.approvalReason ?? ""}`) : count.status === "draft" ? "جاري العد" : count.status === "cancelled" ? "ملغي" : count.isPosted ? "مرحّل" : "معتمد، غير مرحّل";
export const stateColor = (count: CountState) => count.status === "draft" ? "text-sky-700" : count.isPosted ? "text-emerald-700" : "text-amber-700";
const amount = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 });

type Props = { id: number; warehouseName: (id: number | null) => string; products: unknown[]; isManager: boolean; onClose: () => void };

export default function CountWindow(props: Props) {
  const { data: count } = trpc.inventoryCount.get.useQuery({ id: props.id });
  // Inside the window, so its toolbar is the window's.
  return (
    <DesktopWorkWindow title={count ? `جرد المخزون ${count.countNumber}` : "جرد المخزون"} preset="wide" placement="top-right" onClose={props.onClose}>
      <CountBody {...props} />
    </DesktopWorkWindow>
  );
}

function CountBody({ id, warehouseName, products, isManager, onClose }: Props) {
  const utils = trpc.useUtils();
  const { data: count, error } = trpc.inventoryCount.get.useQuery({ id });
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("");
  const [onlyDifferences, setOnlyDifferences] = useState(false);
  const refresh = () => { void utils.inventoryCount.invalidate(); };
  const action = (message: string, after?: () => void) => ({
    onSuccess: () => { toast.success(message); after?.(); },
    onError: (e: { message: string }) => { toast.error(e.message, { duration: 10000 }); },
    onSettled: refresh,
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
  const remove = trpc.inventoryCount.delete.useMutation(action("تم حذف الجرد", onClose));
  const busy = [updateItem, addItem, changeDate, addMissing, confirmCount, reopen, post, unpost, remove].some((m) => m.isPending);

  const isDraft = count?.status === "draft";
  const changed = useMemo(() => (count?.items ?? []).filter((i) => Number(i.difference) !== 0), [count]);
  const confirmIt = () => { if (count && window.confirm(`اعتماد الجرد؟ هيتعدّل رصيد ${changed.length} صنف بالفرق.`)) confirmCount.mutate({ id: count.id }); };
  const removeIt = () => { if (count && window.confirm(`حذف الجرد ${count.countNumber}؟`)) remove.mutate({ id: count.id }); };
  const actions = useMemo<ToolbarActionMap>(() => ({
    save: { supported: false }, draft: { supported: false }, new: { supported: false }, duplicate: { supported: false }, tools: { supported: false }, edit: { supported: false },
    delete: { supported: isManager && isDraft, stateEnabled: !busy, onClick: removeIt },
    first: { supported: false }, previous: { supported: false }, next: { supported: false }, last: { supported: false },
    approve: { supported: isManager && isDraft, stateEnabled: !busy, onClick: confirmIt },
    cancel: { supported: false }, preview: { supported: false }, send: { supported: false }, print: { supported: false },
    exit: { supported: true, onClick: onClose },
  }), [isManager, isDraft, busy, count, changed.length]);
  useToolbarActions(actions);

  const text = filter.trim().toLowerCase();
  const items = (count?.items ?? []).filter((i) => (!onlyDifferences || Number(i.difference) !== 0) && (!text || i.productName.toLowerCase().includes(text) || (i.productCode ?? "").toLowerCase().includes(text)));
  const day = count?.countDate ?? todayISO();
  const costOf = (i: NonNullable<typeof count>["items"][number]) => (count?.isPosted ? Number(i.unitCost) : i.currentCost);
  const short = changed.filter((i) => Number(i.difference) < 0);
  const over = changed.filter((i) => Number(i.difference) > 0);
  const worth = (lines: typeof changed) => lines.reduce((sum, i) => sum + Math.abs(Number(i.difference)) * costOf(i), 0);
  const markup = (lines: typeof changed) => lines.reduce((sum, i) => sum + Math.abs(Number(i.difference)) * Math.max(i.salePrice - costOf(i), 0), 0);

  return (
      <div className="supply-receipt-window count-window" dir="rtl">
        {!count ? <p className="p-4 text-muted-foreground">{error ? error.message : "جاري التحميل..."}</p> : <>
        <div className="supply-receipt-subtitle">{count.countNumber} <span className={stateColor(count)}>{stateOf(count)}</span></div>
        <div className="supply-receipt-scroll">
          <div className="supply-receipt-main-layout">
            <div className="supply-receipt-materials space-y-2">
              <div className="supply-receipt-materials-title"><span>أصناف الجرد</span></div>
              {isDraft && count.unposted.length > 0 && (
                <div role="alert" className="count-pending">
                  فيه {count.unposted.length} مستند للمخزن حتى تاريخ الجرد لم يُرحَّل: {count.unposted.slice(0, 10).join("، ")}{count.unposted.length > 10 ? ` و${count.unposted.length - 10} غيرها` : ""}. رحّلها من مركز الترحيل قبل اعتماد الجرد.
                </div>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <input className="count-note count-search" placeholder="بحث بالاسم أو الكود" aria-label="بحث في الجرد" value={filter} onChange={(e) => setFilter(e.target.value)} />
                <label className="flex items-center gap-1 text-sm cursor-pointer"><input type="checkbox" checked={onlyDifferences} onChange={() => setOnlyDifferences(!onlyDifferences)} /> الفروق فقط ({changed.length})</label>
                {isDraft && (
                  <div className="w-72 border border-input rounded-md bg-white px-2 py-1">
                    <ProductLookupCell value={search} placeholder="أضف صنف مش موجود في الجرد..." products={products as any[]} onChange={setSearch}
                      onSelect={(product) => { addItem.mutate({ countId: count.id, productId: product.id }); setSearch(""); }}
                      onNavigate={() => {}} onInvalid={() => toast.error("الصنف غير موجود")} />
                  </div>
                )}
              </div>
              <CountLines count={count} items={items} isDraft={isDraft} warehouseName={warehouseName(count.warehouseId)}
                onCounted={(item, value) => updateItem.mutate({ id: item.id, actualQuantity: value })}
                onNote={(item, value) => updateItem.mutate({ id: item.id, note: value })} />
            </div>

            <div className="supply-receipt-header-side">
              <div className="supply-receipt-card">
                <Field label="نوع السند"><input readOnly value="جرد" /></Field>
                <Field label="المخزن"><input readOnly value={warehouseName(count.warehouseId)} /></Field>
                <Field label="رقم الجرد"><input readOnly value={count.countNumber} title={count.issued.book ? `من دفتر ${count.issued.book}` : undefined} /></Field>
                <Field label="تاريخ الجرد" required>
                  {isDraft
                    ? <DateSegmentInput className="supply-receipt-date-field" standalone value={day} onChange={(value) => { if (/^\d{4}-\d{2}-\d{2}$/.test(value) && value !== day) changeDate.mutate({ id: count.id, countDate: value }); }} />
                    : <input readOnly value={day} />}
                </Field>
                <Field label="الحالة"><input readOnly value={stateOf(count)} /></Field>
                {count.notes && <Field label="ملاحظة"><input readOnly value={count.notes} /></Field>}
              </div>

              {isDraft && (
                <div className="supply-receipt-card count-side-actions">
                  <Button size="sm" variant="secondary" disabled={busy} title="يحسب الرصيد الدفتري في تاريخ الجرد لكل الأسطر" onClick={() => changeDate.mutate({ id: count.id, countDate: day })}>اعرض رصيد التاريخ</Button>
                  <Button size="sm" variant="secondary" disabled={busy} title="يضيف سطرًا لكل صنف مخزني ليس في الجرد" onClick={() => addMissing.mutate({ id: count.id })}>إضافة أصناف بدون رصيد</Button>
                  <p className="text-[11px] text-muted-foreground">الرصيد الدفتري هو رصيد آخر يوم الجرد، والقيد بتاريخه. عند الاعتماد يتعدّل الرصيد الحالي بالفرق بس.</p>
                </div>
              )}

              <div className="supply-receipt-card count-issued" aria-label="السندات اللي هتطلع">
                <h4>{count.isPosted ? "السندات اللي طلعت" : "السندات اللي هتطلع عند الترحيل"}</h4>
                {count.isPosted ? (
                  count.vouchers.length
                    ? count.vouchers.map((v) => <p key={v.id}><b>{v.type === "issue" ? "سند صرف أصناف" : "سند توريد أصناف"}</b> <span className="font-mono">{v.number}</span> — {amount(Number(v.total))}{v.entry && <> — قيد <span className="font-mono">{v.entry}</span></>}</p>)
                    : <p>قيد واحد بالفرق من دفتر الجرد.</p>
                ) : (count.issued.out || count.issued.in) ? <>
                  <p><b>سند صرف أصناف</b> (ضبط مخزون){count.issued.out ? <> — {count.issued.out.name} <span className="font-mono">{count.issued.out.numberPrefix}</span></> : <span className="text-destructive"> — دفتر الصرف غير محدد</span>}<br />
                    {short.length ? `${short.length} صنف عجز — بالتكلفة ${amount(worth(short))}${count.issued.atSale ? ` + فرق سعر البيع ${amount(markup(short))}` : ""}` : "مفيش عجز، مش هيطلع"}</p>
                  <p><b>سند توريد أصناف</b> (ضبط مخزون){count.issued.in ? <> — {count.issued.in.name} <span className="font-mono">{count.issued.in.numberPrefix}</span></> : <span className="text-destructive"> — دفتر التوريد غير محدد</span>}<br />
                    {over.length ? `${over.length} صنف زيادة — بالتكلفة ${amount(worth(over))}${count.issued.atSale ? ` + فرق سعر البيع ${amount(markup(over))}` : ""}` : "مفيش زيادة، مش هيطلع"}</p>
                  <p className="text-[11px] text-muted-foreground">التكلفة تقديرية بمتوسط المخزن الآن، وتتثبّت عند الترحيل.</p>
                </> : <p>دفتر الجرد مش مربوط بدفاتر ضبط المخزون: هيطلع قيد واحد بالفرق من روابطه.</p>}
              </div>

              {isManager && <div className="supply-receipt-card count-side-actions">
                {isDraft && <>
                  <Button size="sm" disabled={busy} onClick={confirmIt}>اعتماد الجرد</Button>
                  <Button size="sm" variant="outline" className="text-destructive" disabled={busy} onClick={removeIt}>حذف</Button>
                </>}
                {count.status === "confirmed" && !count.isPosted && <>
                  <Button size="sm" disabled={busy} onClick={() => post.mutate({ id: count.id })}>ترحيل</Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => reopen.mutate({ id: count.id })}>إرجاع للعد</Button>
                </>}
                {count.isPosted && <Button size="sm" variant="outline" disabled={busy} onClick={() => { if (window.confirm("فك ترحيل الجرد؟")) unpost.mutate({ id: count.id }); }}>فك الترحيل</Button>}
              </div>}
            </div>
          </div>
        </div>
        </>}
      </div>
  );
}

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return <label className="supply-receipt-field"><span>{label}{required ? " *" : ""}</span>{children}</label>;
}
