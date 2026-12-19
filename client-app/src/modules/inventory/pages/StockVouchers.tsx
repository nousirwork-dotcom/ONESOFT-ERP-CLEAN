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
import DocumentsBrowser, { isoDay, type BrowserRow, type BrowserTab } from "@/shared/components/DocumentsBrowser";
import { Warehouse } from "lucide-react";
import { findSheetItem, groupByDocument, ITEM_COLUMNS, readLinesFile, sheetDate, sheetNumber, type LinesColumn } from "@/shared/lib/documentLinesIO";

/** A voucher's own columns in a sheet: which voucher, its date, its warehouse, the receiving one (a transfer), and why. */
const VOUCHER_COLUMNS: LinesColumn[] = [
  { key: "doc", label: "رقم المستند", aliases: ["رقم السند", "المستند", "document", "doc"] },
  { key: "date", label: "التاريخ", aliases: ["تاريخ", "date"] },
  { key: "store", label: "المخزن", aliases: ["الفرع", "من مخزن", "warehouse", "branch"] },
  { key: "to", label: "إلى مخزن", aliases: ["المخزن المستلم", "to warehouse"] },
  { key: "reason", label: "البيان", aliases: ["السبب", "الوصف", "reason", "description"] },
];

type VoucherType = "receipt" | "issue" | "transfer" | "revaluation";
const TYPES: Record<VoucherType, string> = { receipt: "سند توريد مخزني", issue: "سند صرف مخزني", transfer: "سند تحويل", revaluation: "سند تقييم" };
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
  const createVoucher = trpc.stockVouchers.create.useMutation();
  /** «عدة مستندات»: each «رقم المستند» of the sheet saved as a voucher of this type, on its warehouse's book (the price column is the cost). */
  const importMany = async (t: string, file: File) => {
    let sheet: Array<Record<string, string>>;
    try { sheet = await readLinesFile(file, [...VOUCHER_COLUMNS, ...ITEM_COLUMNS]); } catch { toast.error("تعذّر قراءة الملف"); return; }
    const made: string[] = []; const failed: string[] = [];
    const storeOf = (text?: string) => (warehouses as any[]).find((w) => String(w.name).trim() === String(text ?? "").trim());
    for (const group of groupByDocument(sheet)) {
      const head = group.rows.find((r) => r.date || r.store || r.to || r.reason) ?? group.rows[0];
      const store = storeOf(head.store) ?? ((warehouses as any[]).length === 1 ? (warehouses as any[])[0] : null);
      if (!store) { failed.push(`${group.doc}: ${head.store ? `المخزن «${head.store}» غير موجود` : "حدد المخزن في عمود «المخزن»"}`); continue; }
      const to = t === "transfer" ? storeOf(head.to) : null;
      if (t === "transfer" && !to) { failed.push(`${group.doc}: حدد المخزن المستلم في «إلى مخزن»`); continue; }
      const missing: string[] = [];
      const items = group.rows.map((row) => {
        const product = findSheetItem(products as any[], row) as any;
        if (!product) { missing.push(row.code || row.name || "؟"); return null; }
        const quantity = sheetNumber(row.quantity) ?? 1; const cost = sheetNumber(row.price) ?? Number(product.purchasePrice ?? product.costPrice ?? 0);
        return { productId: product.id, productName: product.name, productCode: product.code ?? "", unit: product.unit ?? "", quantity: String(quantity), unitCost: String(cost), totalCost: (quantity * cost).toFixed(4) };
      }).filter(Boolean) as any[];
      if (!items.length) { failed.push(`${group.doc}: لا صنف معروف`); continue; }
      try {
        const saved: any = await createVoucher.mutateAsync({ type: t as VoucherType, warehouseId: store.id, toWarehouseId: to?.id, voucherDate: sheetDate(head.date) ?? undefined,
          reason: [head.reason, missing.length ? `أصناف لم تُستورد: ${missing.join("، ")}` : ""].filter(Boolean).join(" — ") || undefined, items });
        made.push(saved?.voucherNumber ?? group.doc);
      } catch (e) { failed.push(`${group.doc}: ${e instanceof Error ? e.message : "تعذّر الحفظ"}`); }
    }
    if (made.length) toast.success(`تم إنشاء ${made.length} سند`, { description: made.slice(0, 10).join("، "), duration: 8000 });
    if (failed.length) toast.error(`لم يُنشأ ${failed.length} سند`, { description: failed.slice(0, 6).join(" | "), duration: 15000 });
    void refetch();
  };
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
  const saved = (voucher: { id: number; journalId?: number | null; voucherNumber: string; isPosted: boolean; postingError?: string; awaitingReceipt?: boolean }) => {
    setCreating(false);
    void utils.stockVouchers.list.invalidate();
    if (voucher.awaitingReceipt) toast.success(`تم حفظ السند ${voucher.voucherNumber}، وهو بانتظار موافقة المخزن المستلم`, { description: "تبقى الكميات في المخزن المحوِّل حتى يوافق المخزن المستلم من شاشة «الموافقة على سندات التحويل»، فتنتقل إليه ويُرحَّل السند.", duration: 10000 });
    else if (voucher.postingError) toast.warning(`السند ${voucher.voucherNumber} اتحفظ، لكن الترحيل لم يتم`, { description: voucher.postingError, duration: 10000 });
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
    .filter((v) => { const day = isoDay(v.voucherDate); return day >= range.from && day <= range.to; })
    .map((v) => ({
      id: v.id, type: v.type, number: v.voucherNumber, date: isoDay(v.voucherDate),
      party: `${warehouseName(v.warehouseId)}${v.type === "transfer" ? ` ← ${warehouseName(v.toWarehouseId)}` : ""}${v.reason || v.sourceDocNumber ? ` — ${v.reason ?? v.sourceDocNumber}` : ""}`,
      total: Number(v.totalCost ?? 0), status: v.isPosted ? "posted" : v.receiptStatus === "rejected" || v.receiptStatus === "cancelled" ? "cancelled" : "saved", branch: warehouseName(v.warehouseId),
      // Into a warehouse that receives by approval: waiting for it, sent back, or cancelled by its sender.
      statusText: v.receiptStatus === "pending" ? "بانتظار موافقة المستلم" : v.receiptStatus === "rejected" ? `رفضه المستلم: ${v.receiptReason ?? ""}` : v.receiptStatus === "cancelled" ? "ملغى" : undefined,
    }));

  return (
    <div className="erp-standard-ui h-full" dir="rtl">
      {error && <p className="px-4 py-2 text-sm text-destructive">{error.message}</p>}
      <DocumentsBrowser title="سندات المخزون" icon={Warehouse} partyLabel="المخزن / البيان" tabs={TABS} initialTab={type} onTabChange={(t) => setType(t as VoucherType)}
        rows={rows} loading={isLoading} onRefresh={() => void refetch()} showMoney={false}
        onAdd={(t) => { setType(t as VoucherType); setCreating(true); }}
        onOpen={(row) => { setType(row.type as VoucherType); void edit(row.id, true); }}
        onImportMany={importMany}
        onImport={(t) => { toast.info("في السند الجديد: «أدوات» ← استيراد السطور من ملف Excel"); setType(t as VoucherType); setCreating(true); }}
        template={{ columns: [...VOUCHER_COLUMNS, ...ITEM_COLUMNS], sample: [
          { doc: "1", date: new Date().toLocaleDateString("en-CA"), store: (warehouses as any[])[0]?.name ?? "", to: "", reason: "رصيد افتتاحي", code: "1001", name: "اسم الصنف", unit: "قطعة", quantity: 10, price: 5 },
          { doc: "1", code: "1002", name: "صنف آخر في نفس السند", unit: "قطعة", quantity: 4, price: 12 }] }}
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
