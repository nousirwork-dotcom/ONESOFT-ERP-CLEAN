/**
 * One count, in a window laid out as the receipt voucher: its particulars on the
 * side (type, warehouse, number from its book, count date, state), its lines
 * beside them, and, before it is confirmed, the vouchers posting will issue.
 */
import { useMemo, useRef, useState, type ReactNode } from "react";
import { Info, TriangleAlert } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/core/ui/popover";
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
import sharedForm from "../../../styles/shared-form.module.css";

type CountState = { status: string; isPosted: boolean; approval?: string | null; approvalReason?: string | null };
export const stateOf = (count: CountState) => count.status === "confirmed" && !count.isPosted && count.approval ? (count.approval === "pending" ? "بانتظار الاعتماد" : `مرفوض: ${count.approvalReason ?? ""}`) : count.status === "draft" ? "جاري العد" : count.status === "cancelled" ? "ملغي" : count.isPosted ? "مرحّل" : "معتمد، غير مرحّل";
export const stateColor = (count: CountState) => count.status === "draft" ? "text-sky-700" : count.isPosted ? "text-emerald-700" : "text-amber-700";
const amount = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 });

type Props = { id: number; warehouseName: (id: number | null) => string; warehouses: Array<{ id: number; name: string }>; products: unknown[]; isManager: boolean; onClose: () => void };

/** A count's window; with no id, a new count: its warehouse and date are chosen in it, then it is counted in the same window. */
export default function CountWindow(props: Omit<Props, "id"> & { id: number | null }) {
  const [id, setId] = useState<number | null>(props.id);
  // A count just started opens on its lines.
  const [started, setStarted] = useState(false);
  const { data: count } = trpc.inventoryCount.get.useQuery({ id: id ?? 0 }, { enabled: id !== null });
  // Inside the window, so its toolbar is the window's.
  return (
    <DesktopWorkWindow title={id === null ? "جلسة جرد جديدة" : count ? `جرد المخزون ${count.countNumber}` : "جرد المخزون"} preset="wide" placement="top-right" onClose={props.onClose}>
      {id === null ? <NewCount {...props} onStarted={(newId) => { setStarted(true); setId(newId); }} /> : <CountBody {...props} id={id} initialTab={started ? "count" : "main"} />}
    </DesktopWorkWindow>
  );
}

/** A new count: the warehouse (its book gives the number), the count date and a note; starting it reads the book balances. */
function NewCount({ warehouses, onStarted, onClose }: { warehouses: Array<{ id: number; name: string }>; onStarted: (id: number) => void; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [warehouseId, setWarehouseId] = useState("");
  const [countDate, setCountDate] = useState(todayISO());
  const [notes, setNotes] = useState("");
  const [basis, setBasis] = useState<"live" | "posted">("live");
  const create = trpc.inventoryCount.create.useMutation({
    onSuccess: (newId) => { void utils.inventoryCount.invalidate(); toast.success("بدأ الجرد: الأصناف برصيد آخر يوم الجرد"); onStarted(newId); },
    onError: (e) => toast.error(e.message),
  });
  const start = () => {
    if (!warehouseId) { toast.error("اختر المخزن"); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(countDate)) { toast.error("اكتب تاريخ الجرد"); return; }
    create.mutate({ warehouseId: Number(warehouseId), countDate, basis, notes: notes.trim() || undefined });
  };
  const startRef = useRef(start); startRef.current = start;
  const closeRef = useRef(onClose); closeRef.current = onClose;
  const actions = useMemo<ToolbarActionMap>(() => ({
    save: { supported: true, stateEnabled: !create.isPending, loading: create.isPending, onClick: () => startRef.current() },
    draft: { supported: false }, new: { supported: false }, duplicate: { supported: false }, tools: { supported: false }, edit: { supported: false }, delete: { supported: false },
    first: { supported: false }, previous: { supported: false }, next: { supported: false }, last: { supported: false },
    approve: { supported: false }, cancel: { supported: false }, preview: { supported: false }, send: { supported: false }, print: { supported: false },
    exit: { supported: true, onClick: () => closeRef.current() },
  }), [create.isPending]);
  useToolbarActions(actions);
  return (
    <div className="supply-receipt-window count-window" dir="rtl">
      <div className="supply-receipt-subtitle count-topbar"><span>جلسة جرد جديدة</span><Notes notes={[{ text: "الرصيد الدفتري يتحسب لآخر يوم الجرد، والقيد بتاريخه. وتقدر تغيّر التاريخ بعدين وهو بيتعد." }]} /><span>اختر المخزن وتاريخ الجرد</span></div>
      <div className="supply-receipt-scroll">
        <div className="supply-receipt-main-layout">
          <div className="supply-receipt-materials">
            <div className="supply-receipt-materials-title"><span>أصناف الجرد</span></div>
            <div className="count-empty count-start-hint">
              اختر المخزن وتاريخ الجرد، ثم «ابدأ العد».<br />
              هتنزل أصناف المخزن برصيدها الدفتري في آخر يوم الجرد، ورقم الجرد من دفتر الفرع.
            </div>
          </div>
          <div className="supply-receipt-header-side">
            <div className="supply-receipt-card">
              <Field label="نوع السند"><input readOnly value="جرد" /></Field>
              <Field label="المخزن" required>
                <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} autoFocus>
                  <option value="">اختر المخزن</option>
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </Field>
              <Field label="رقم الجرد"><input readOnly value="" placeholder="يظهر من دفتر الفرع عند البدء" /></Field>
              <Field label="تاريخ الجرد" required><DateSegmentInput className="supply-receipt-date-field" standalone value={countDate} onChange={setCountDate} /></Field>
              <Field label="حسب الرصيد"><select value={basis} onChange={(e) => setBasis(e.target.value as "live" | "posted")} title="الرصيد اللي العد بيتقارن بيه"><option value="live">الآني (كل المستندات)</option><option value="posted">المرحّل (المستندات المرحّلة بس)</option></select></Field>
              <Field label="ملاحظة"><input value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} /></Field>
            </div>
            <div className="supply-receipt-card count-side-actions">
              <Button size="sm" disabled={create.isPending || !warehouseId} onClick={start}>ابدأ العد</Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function CountBody({ id, warehouseName, products, isManager, onClose, initialTab = "main" }: Props & { initialTab?: "main" | "count" }) {
  const utils = trpc.useUtils();
  const { data: count, error } = trpc.inventoryCount.get.useQuery({ id });
  const [tab, setTab] = useState<"main" | "count" | "books" | "notes">(initialTab);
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

  // «الملاحظات»: the count's warnings and explanations, in their own tab.
  const notesList: Array<{ text: ReactNode; warn?: boolean }> = !count ? [] : [
    ...(isDraft && count.basis === "posted" ? [{ text: `الجرد حسب الرصيد المرحّل: المستندات اللي لسه ماترحّلتش مش محسوبة في الرصيد، ومش بتمنع الاعتماد${count.unposted.length ? ` (${count.unposted.length} مستند لحد تاريخ الجرد)` : ""}. استخدمه لو المستندات دي ماتنفّذتش فعلًا في المخزن.` }] : []),
    ...(isDraft && count.basis !== "posted" && count.unposted.length ? [{ warn: true, text: `فيه ${count.unposted.length} مستند للمخزن حتى تاريخ الجرد لم يُرحَّل: ${count.unposted.slice(0, 10).join("، ")}${count.unposted.length > 10 ? ` و${count.unposted.length - 10} غيرها` : ""}. رحّلها من مركز الترحيل قبل اعتماد الجرد.` }] : []),
    ...(isDraft ? [{ text: "الرصيد الدفتري هو رصيد آخر يوم الجرد، والقيد بتاريخه. عند الاعتماد يتعدّل الرصيد الحالي بالفرق بس، فاللي اتباع أو اتورد بعد تاريخ الجرد محسوب ومش هيضيع." }] : []),
    ...(!count.isPosted && (count.issued.out || count.issued.in) ? [{ text: "قيمة السندات اللي هتطلع تقديرية بمتوسط المخزن الآن، وتتثبّت عند الترحيل." }] : []),
    ...(count.issued.atSale ? [{ text: "دفتر الجرد بيقيّم الفروق بسعر البيع: القيد فيه كمان فرق سعر البيع عن التكلفة على حساب «فرق تسعير الجرد»." }] : []),
    { text: "الأعمدة: زرار ⚙ في آخر الجدول يظهر ويخفي، و«حفظ كعرض افتراضي» يفتح معاك كده كل مرة. وورقة الجرد بتطبع الأعمدة الظاهرة." },
  ];
  return (
      <div className="supply-receipt-window count-window" dir="rtl">
        {!count ? <p className="p-4 text-muted-foreground">{error ? error.message : "جاري التحميل..."}</p> : <>
        <div className="supply-receipt-subtitle count-topbar"><span>{count.countNumber}</span><span className={stateColor(count)}>{stateOf(count)}</span></div>
        <div className="count-tabs" role="tablist" dir="rtl">
          {([["main", "الرئيسية"], ["count", "العد"], ["books", "الدفاتر"], ["notes", "الملاحظات"]] as const).map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
              className={`${sharedForm.tabButton} ${tab === key ? sharedForm.tabButtonActive : ""}`}>
              {label}{key === "notes" && <span className={`count-notes-badge${notesList.some((note) => note.warn) ? " warn" : ""}`}>{notesList.length}</span>}
            </button>
          ))}
        </div>
        {tab === "books" && (
          <div className="supply-receipt-scroll"><div className="count-tab-page">
            <div className="supply-receipt-card">
              <Field label="دفتر الجرد"><input readOnly value={count.issued.book ?? "—"} /></Field>
              <Field label="ضبط - صرف"><input readOnly value={count.issued.out ? `${count.issued.out.numberPrefix ?? ""} — ${count.issued.out.name}` : "غير محدد"} /></Field>
              <Field label="ضبط - توريد"><input readOnly value={count.issued.in ? `${count.issued.in.numberPrefix ?? ""} — ${count.issued.in.name}` : "غير محدد"} /></Field>
              <Field label="التقييم"><input readOnly value={count.issued.atSale ? "بسعر البيع (والفرق على «فرق تسعير الجرد»)" : "بالتكلفة"} /></Field>
            </div>
                <div className="supply-receipt-card count-issued" aria-label="السندات اللي هتطلع">
                  <h4>{count.isPosted ? "السندات اللي طلعت" : "السندات اللي هتطلع عند الترحيل"}</h4>
                  {count.isPosted ? (
                    count.vouchers.length
                      ? count.vouchers.map((v) => <p key={v.id}><b>{v.type === "issue" ? "سند صرف أصناف" : "سند توريد أصناف"}</b> <span className="font-mono">{v.number}</span> — {amount(Number(v.total))}{v.entry && <> — قيد <span className="font-mono">{v.entry}</span></>}</p>)
                      : <p>قيد واحد بالفرق من دفتر الجرد.</p>
                  ) : (count.issued.out || count.issued.in) ? <>
                    <p><b>سند صرف أصناف</b> (ضبط مخزون){count.issued.out ? <> — {count.issued.out.name} <span className="font-mono">{count.issued.out.numberPrefix}</span></> : <span className="text-destructive"> — دفتر الصرف غير محدد</span>}{short.length ? <br /> : null}
                      {short.length ? `${short.length} صنف عجز — بالتكلفة ${amount(worth(short))}${count.issued.atSale ? ` + فرق سعر البيع ${amount(markup(short))}` : ""}` : null}</p>
                    <p><b>سند توريد أصناف</b> (ضبط مخزون){count.issued.in ? <> — {count.issued.in.name} <span className="font-mono">{count.issued.in.numberPrefix}</span></> : <span className="text-destructive"> — دفتر التوريد غير محدد</span>}{over.length ? <br /> : null}
                      {over.length ? `${over.length} صنف زيادة — بالتكلفة ${amount(worth(over))}${count.issued.atSale ? ` + فرق سعر البيع ${amount(markup(over))}` : ""}` : null}</p>
                  </> : <p>دفتر الجرد مش مربوط بدفاتر ضبط المخزون: هيطلع قيد واحد بالفرق من روابطه.</p>}
                </div>
              <p className="text-[11px] text-muted-foreground">الدفاتر وروابطها تتغيّر من الإعدادات ← دفاتر المستندات ← جرد المخزون ← «خصائص السندات المصدرة».</p>
          </div></div>
        )}
        {tab === "notes" && (
          <div className="supply-receipt-scroll"><div className="count-tab-page">
            <ul className="space-y-1.5">{notesList.map((note, index) => <li key={index} className={`count-note-item${note.warn ? " warn" : ""}`}>{note.text}</li>)}</ul>
          </div></div>
        )}
        {tab === "main" && (
        <div className="supply-receipt-scroll">
          <div className="count-main-page">

              <div className="supply-receipt-card count-summary">
                <h4>ملخص العد</h4>
                <p><span>عدد الأصناف</span><b>{count.items.length}</b></p>
                <p><span>أصناف بفرق</span><b>{changed.length}</b></p>
                <p><span>العجز</span><b className="text-red-700">{short.length} صنف — {amount(worth(short))}</b></p>
                <p><span>الزيادة</span><b className="text-emerald-700">{over.length} صنف — {amount(worth(over))}</b></p>
                <Button size="sm" onClick={() => setTab("count")}>{isDraft ? "ابدأ العد" : "عرض الأصناف"}</Button>
              </div>
              <div className="supply-receipt-card">
                <Field label="نوع السند"><input readOnly value="جرد" /></Field>
                <Field label="المخزن"><input readOnly value={warehouseName(count.warehouseId)} /></Field>
                <Field label="رقم الجرد"><input readOnly value={count.countNumber} title={count.issued.book ? `من دفتر ${count.issued.book}` : undefined} /></Field>
                <Field label="تاريخ الجرد" required>
                  {isDraft
                    ? <DateSegmentInput className="supply-receipt-date-field" standalone value={day} onChange={(value) => { if (/^\d{4}-\d{2}-\d{2}$/.test(value) && value !== day) changeDate.mutate({ id: count.id, countDate: value }); }} />
                    : <input readOnly value={day} />}
                </Field>
                <Field label="حسب الرصيد">
                  {isDraft
                    ? <select value={count.basis} disabled={busy} onChange={(e) => changeDate.mutate({ id: count.id, countDate: day, basis: e.target.value as "live" | "posted" })} title="الرصيد اللي العد بيتقارن بيه"><option value="live">الآني (كل المستندات)</option><option value="posted">المرحّل (المستندات المرحّلة بس)</option></select>
                    : <input readOnly value={count.basis === "posted" ? "المرحّل" : "الآني"} />}
                </Field>
                <Field label="الحالة"><input readOnly value={stateOf(count)} /></Field>
                {count.notes && <Field label="ملاحظة"><input readOnly value={count.notes} /></Field>}
              </div>

              {isDraft && (
                <div className="supply-receipt-card count-side-actions">
                  <Button size="sm" variant="secondary" disabled={busy} title="يحسب الرصيد الدفتري في تاريخ الجرد لكل الأسطر" onClick={() => changeDate.mutate({ id: count.id, countDate: day })}>اعرض رصيد التاريخ</Button>
                  <Button size="sm" variant="secondary" disabled={busy} title="يضيف سطرًا لكل صنف مخزني ليس في الجرد" onClick={() => addMissing.mutate({ id: count.id })}>إضافة أصناف بدون رصيد</Button>
                </div>
              )}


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
        )}
        {tab === "count" && (
        <div className="supply-receipt-scroll">
          <div className="count-lines-page">
            <div className="supply-receipt-materials space-y-2">
              <div className="supply-receipt-materials-title"><span>أصناف الجرد</span></div>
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
          </div>
        </div>
        )}
        </>}
      </div>
  );
}

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return <label className="supply-receipt-field"><span>{label}{required ? " *" : ""}</span>{children}</label>;
}

/** «الملاحظات»: the screen's warnings and explanations in one place, out of the way; a warning colours the button. */
function Notes({ notes }: { notes: Array<{ text: ReactNode; warn?: boolean }> }) {
  if (!notes.length) return null;
  const warns = notes.filter((note) => note.warn).length;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" className={`count-notes-button${warns ? " warn" : ""}`} aria-label={`الملاحظات: ${notes.length}${warns ? `، منها ${warns} تنبيه` : ""}`}>
          {warns ? <TriangleAlert className="h-3.5 w-3.5" /> : <Info className="h-3.5 w-3.5" />} الملاحظات <span className="count-notes-badge">{notes.length}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" dir="rtl" className="w-96 p-2" onOpenAutoFocus={(e) => e.preventDefault()}>
        <ul className="space-y-1.5">
          {notes.map((note, index) => <li key={index} className={`count-note-item${note.warn ? " warn" : ""}`}>{note.text}</li>)}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
