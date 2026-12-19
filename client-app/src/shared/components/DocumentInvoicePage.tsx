import { todayISO } from "@/shared/utils/dateUtils";
import { VoucherFromDocumentDialog } from "@/shared/components/VoucherFromDocumentDialog";
import { createPortal } from "react-dom";
import { exportLinesToExcel, findSheetItem, ITEM_COLUMNS, pickLinesFile, readLinesFile, sheetNumber } from "@/shared/lib/documentLinesIO";
import { findByCode } from "@/shared/lib/productExtras";
import { untaxedPrice } from "@/shared/lib/taxIncluded";
/**
 * DocumentInvoicePage.tsx — صفحة مستندات متعددة الأغراض
 * تعمل مع: فاتورة مبيعات/مشتريات، مردود، عرض سعر، أمر بيع/شراء
 */
import ProductLookupCell, { productLabel, type ProductLookupOption } from "@/shared/components/ProductLookupCell";
import { GridColumnChooser, useGridColumns } from "@/shared/components/ColumnChooser";
import { EMPTY_LINE_REFUSED } from "@/shared/lib/lineGrid";
import { INVOICE_GRID_COLUMNS, type InvoiceGridColumn } from "@/components/responsive-layout/responsive-layout.presets";
import { forDocuments } from "@/shared/lib/documentProducts";
import { offeredIn } from "@/shared/lib/productLimits";
import OwnershipBar from "@/shared/components/OwnershipBar";
import PaymentModal from "@/shared/components/PaymentModal";
import { supplierMethods } from "@/shared/lib/bookLinks";
import { usePostingHold } from "@/shared/components/PostingHold";
import { UNPOST_ELSEWHERE } from "@/components/unified-toolbar/toolbar.constants";
import { RelatedCount, RelatedDocumentsWindow } from "@/shared/components/RelatedDocuments";
import { PrintSaved } from "@/shared/components/DocumentPrintWindow";
import React, { useState, useRef, useCallback, useEffect, useMemo, KeyboardEvent } from "react";
import { hides, invoiceField } from "@/shared/lib/rights";
import { Plus, X } from "lucide-react";
import { toast } from "sonner";
import { notifyNoChanges } from "@/shared/hooks/useSavedForm";
import { useDocumentCurrency } from "@/shared/hooks/useDocumentCurrency";
import { typedDiscount, useAutomaticDiscounts, withDiscounts } from "@/shared/hooks/useAutomaticDiscounts";
import { trpc } from "@/shared/lib/trpc";
import { DateSegmentInput } from "@/shared/components/DateSegmentInput";
import ContextSelectInput from "@/shared/components/ContextSelectInput";
import { useToolbarActions } from "@/components/unified-toolbar/ToolbarActionsContext";
import type { ToolbarActionMap } from "@/components/unified-toolbar/toolbar.types";
import { navOrder, useCentralRecordNavigation } from "@/shared/hooks/useCentralRecordNavigation";
type ERPMode = "view" | "new" | "edit" | "search";
import { UnsavedChangesDialog } from "@/shared/components/UnsavedChangesDialog";
import PostingPreviewModal from "@/shared/components/PostingPreviewModal";
import InvoicePrintModal, { type DocTemplateConfig } from "@/shared/components/InvoicePrintModal";
import styles from "@/components/responsive-layout/ResponsiveLayout.module.css";
import { InvoiceTableColgroup } from "@/components/responsive-layout";
import "./purchase-invoice-header.css";

// ─── Config ────────────────────────────────────────────────────────────────────
export interface DocPageConfig {
  pageTitle: string;
  docCategory: "sales" | "purchase";
  invoiceType: string;
  journalDocType: string;
  docTypeFilter: string;
  partyLabel: string;
  numberPrefix: string;
  journalDropdownTitle: string;
  basedOnOptions?: Array<{ value: string; label: string }>;
  requireReference?: boolean;
  requireReason?: boolean;
  canPost?: boolean;
  themeColor?: string;
}

// ─── Types ─────────────────────────────────────────────────────────────────────
interface InvoiceLine {
  id: string;
  productCode: string;
  productName: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  discountPct: string;
  discountAmt: string;
  taxPct: string;
  taxAmt: string;
  total: string;
  batchNumber: string;
  expiryDate: string;
  productId?: number;
  taxId?: number;
  ownDiscount?: boolean;
  discountNames?: string[];
  isFree?: boolean;
}

type PaymentType = "cash" | "credit";

const EMPTY_LINE = (): InvoiceLine => ({
  id: crypto.randomUUID(),
  productCode: "", productName: "", quantity: "", unit: "",
  unitPrice: "", discountPct: "0", discountAmt: "0", taxPct: "0", taxAmt: "0", total: "0",
  batchNumber: "", expiryDate: "",
});

const COL_FIELDS: (keyof InvoiceLine)[] = [
  "productCode", "productName", "quantity", "unit", "unitPrice",
  "discountPct", "discountAmt", "taxPct", "taxAmt", "batchNumber", "expiryDate",
];

/** Money to the halala: the discount, tax and total of a line are never kept below it (an entry would be a fraction out). */
const halala = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

function calcLineTotal(line: InvoiceLine): string {
  const qty   = parseFloat(line.quantity)   || 0;
  const price = parseFloat(line.unitPrice)  || 0;
  const disc  = parseFloat(line.discountPct) || 0;
  const tax   = parseFloat(line.taxPct)     || 0;
  const base  = qty * price;
  const afterDisc = base - base * (disc / 100);
  return (halala(afterDisc) + halala(halala(afterDisc) * (tax / 100))).toFixed(3);
}

function fmt(n: number) { return n.toFixed(3); }

// ─── Helper: Header Field ──────────────────────────────────────────────────────
function HF({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div data-f={invoiceField(label)} className="flex flex-col gap-0.5">
      <label style={{ fontSize: "var(--app-font-size-field-label)", fontWeight: 700, color: "var(--app-text-primary)", fontFamily: "var(--app-font-family)" }}>
        {label}
      </label>
      {children}
    </div>
  );
}

/** A number cell that shows thousands separators until it is typed in, then the plain number. */
function FmtNumberInput({ value, min, max, inputRef, onFocus, onBlur, ...rest }: Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "min" | "max"> & {
  value: string; min: number; max: number; inputRef: (el: HTMLInputElement | null) => void;
}) {
  const [typing, setTyping] = useState(false);
  const n = parseFloat(value);
  const shown = typing || value === "" || !Number.isFinite(n) ? value : n.toLocaleString("en-US", { minimumFractionDigits: min, maximumFractionDigits: max });
  return <input {...rest} ref={inputRef} type="text" inputMode="decimal" dir="ltr" value={shown}
    onFocus={(e) => { setTyping(true); onFocus?.(e); }} onBlur={(e) => { setTyping(false); onBlur?.(e); }} />;
}

function PurchaseField({
  label,
  children,
  alignStart = false,
}: {
  label: string;
  children: React.ReactNode;
  alignStart?: boolean;
}) {
  return (
    <div data-f={invoiceField(label)} className={`purchase-field-row${alignStart ? " purchase-field-row-start" : ""}`}>
      <label>{label}</label>
      <div className="purchase-field-control">{children}</div>
    </div>
  );
}

// ─── Helper: Total Field ───────────────────────────────────────────────────────
function TF({ label, value, highlight, big, color }: {
  label: string; value: string; highlight?: boolean; big?: boolean; color?: string;
}) {
  return (
    <div className="flex items-center gap-1">
      <span style={{ fontSize: "var(--app-font-size-field-label)", color: "var(--app-text-primary)", whiteSpace: "nowrap" }}>{label}</span>
      <input readOnly value={value} className="classic-input text-center"
        style={{
          width: big ? 100 : 88,
          background: highlight ? "#FFFDE7" : "var(--tone-F5F3EF)",
          fontWeight: highlight || big ? 700 : 400,
          color: color ?? (highlight ? "#003399" : "#333"),
          fontSize: big ? 13 : 12,
          borderColor: highlight ? "#F59E0B" : "var(--tone-C0BAB2)",
        }} />
    </div>
  );
}

// ─── Helper: Product Name Cell ─────────────────────────────────────────────────
function ProductNameCell({
  rowIdx, value, products, cellRefs, onSelect, onKeyDown, onFocus,
}: {
  rowIdx: number; value: string; products: any[];
  cellRefs: React.MutableRefObject<Map<string, HTMLInputElement>>;
  onSelect: (name: string, code: string, id: number, unit: string, price: string, tax: string, taxId?: number) => void;
  onKeyDown: (e: KeyboardEvent<HTMLInputElement>) => void;
  onFocus: () => void;
}) {
  const [search, setSearch] = useState(value);
  const [open, setOpen] = useState(false);
  const [filtered, setFiltered] = useState<any[]>([]);
  const [highlighted, setHighlighted] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const dropRef = useRef<HTMLDivElement>(null);

  useEffect(() => { setSearch(value); }, [value]);

  const handleChange = (v: string) => {
    setSearch(v);
    if (v.length >= 1) {
      const f = products.filter(p =>
        p.name.includes(v) || (p.code && p.code.includes(v)) ||
        (p.sku && p.sku.includes(v)) || (p.barcode && p.barcode.includes(v))
      ).slice(0, 12);
      setFiltered(f); setOpen(f.length > 0); setHighlighted(0);
    } else { setOpen(false); }
  };

  const handleSelect = (p: any) => {
    if (p.stopped) { toast.error(p.stopped, { id: "stopped-product" }); return; }
    setSearch(p.name); setOpen(false);
    onSelect(
      p.name,
      p.sku ?? p.barcode ?? p.code ?? "",
      p.id,
      p.unit ?? "",
      p.salePrice ? String(p.salePrice) : "",
      p.taxRate ? String(p.taxRate) : "0",
      p.taxId ?? undefined,
    );
  };

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (!dropRef.current?.contains(e.target as Node) && !inputRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  return (
    <div className="relative w-full">
      <input
        ref={el => { (inputRef as any).current = el; if (el) cellRefs.current.set(`${rowIdx}-1`, el); }}
        value={search}
        onChange={e => handleChange(e.target.value)}
        onFocus={onFocus}
        onKeyDown={e => {
          if (open) {
            if (e.key === "ArrowDown") { e.preventDefault(); setHighlighted(h => Math.min(h + 1, filtered.length - 1)); return; }
            if (e.key === "ArrowUp")   { e.preventDefault(); setHighlighted(h => Math.max(h - 1, 0)); return; }
            if (e.key === "Enter" && filtered[highlighted]) { e.preventDefault(); handleSelect(filtered[highlighted]); return; }
            if (e.key === "Escape")    { setOpen(false); return; }
          }
          onKeyDown(e);
        }}
        className="inv-cell w-full" autoComplete="off"
      />
      {open && (
        <div ref={dropRef} style={{
          position: "absolute", top: "100%", right: 0, zIndex: 100,
          background: "#fff", border: "1px solid #a0a0a0",
          boxShadow: "0 4px 16px rgba(0,0,0,0.15)",
          width: 280, maxHeight: 200, overflowY: "auto", fontSize: "12px",
        }}>
          {filtered.map((p, i) => (
            <div key={p.id}
              style={{ padding: "4px 8px", background: i === highlighted ? "#D4E3F7" : (i % 2 === 0 ? "#fff" : "#FAFAF8"), cursor: "pointer", borderBottom: "1px solid #f0f0f0", display: "flex", gap: 8 }}
              onMouseDown={() => handleSelect(p)} onMouseEnter={() => setHighlighted(i)}>
              <span style={{ color: "#406B93", fontWeight: 600, minWidth: 60 }}>{p.sku ?? p.code ?? ""}</span>
              <span style={{ flex: 1 }}>{p.name}</span>
              <span style={{ color: "#16A34A", fontWeight: 600 }}>{p.salePrice}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Main Component ────────────────────────────────────────────────────────────
export default function DocumentInvoicePage({ config, onExit, registerExit, openId, importFile }: {
  config: DocPageConfig;
  /** A file picked from the list's ⚙ «استيراد»: the new document fills its lines from it. */
  importFile?: File | null;
  /** A saved document to open on (picked in the transactions list); none: a new one. */
  openId?: number | null;
  /** Leaving the document (after the unsaved-changes check), e.g. closing the window it opens in. */
  onExit?: () => void;
  /** Hands over «خروج» with its unsaved-changes check, for the window's own close button. */
  registerExit?: (requestExit: () => void) => void;
}) {
  const onExitRef = useRef(onExit); onExitRef.current = onExit;
  const themeColor = config.themeColor ?? "#406B93";

  // ── State ──────────────────────────────────────────────────────────────────
  const [invoiceNumber, setInvoiceNumber]             = useState("");
  const [invoiceDate, setInvoiceDate]                 = useState(() => todayISO());
  const [dueDate, setDueDate]                         = useState("");
  const [partyId, setPartyId]                         = useState<number | null>(null);
  const [partyName, setPartyName]                     = useState("");
  const [sellerLegalNameSnapshot, setSellerLegalNameSnapshot] = useState("");
  const [sellerTaxNumberSnapshot, setSellerTaxNumberSnapshot] = useState("");
  const [zatcaQrCodeSnapshot, setZatcaQrCodeSnapshot] = useState("");
  const [zatcaPhase2, setZatcaPhase2] = useState(false);
  const [supplierInvoiceNumber, setSupplierInvoiceNumber] = useState("");
  const [branchId, setBranchId]                         = useState<number | null>(null);
  const [warehouseId, setWarehouseId]                 = useState<number | null>(null);
  const [warehouseDisplayName, setWarehouseDisplayName] = useState<string>("");
  const [journalWarehouseId, setJournalWarehouseId]   = useState<number | null>(null);
  const [docTypeWarehouseId, setDocTypeWarehouseId]   = useState<number | null>(null);
  const [paymentType, setPaymentType]                 = useState<PaymentType>("cash");
  const [docTypeId, setDocTypeId]                     = useState<string>("");
  const [currency, setCurrency]                       = useState("SAR");
  const [exchangeRate, setExchangeRate]               = useState("1.000");
  const [salesperson, setSalesperson]                 = useState("");
  const [basedOnType, setBasedOnType]                 = useState<string>("");
  const [basedOnNum, setBasedOnNum]                   = useState("");
  const [basedOnTrigger, setBasedOnTrigger]           = useState("");
  const [notes, setNotes]                             = useState("");
  const [paidAmountOverride, setPaidAmountOverride]   = useState<string>("");

  const [lines, setLines]               = useState<InvoiceLine[]>([EMPTY_LINE()]);
  const [selectedLineIdx, setSelectedLineIdx] = useState(0);
  const [copiedLine, setCopiedLine]     = useState<InvoiceLine | null>(null);

  const [journalId, setJournalId]       = useState<number | null>(null);
  const [journalOpen, setJournalOpen]   = useState(false);

  const [savedInvoiceId, setSavedInvoiceId]       = useState<number | null>(null);
  const [navInvoiceId, setNavInvoiceId]           = useState<number | null>(null);
  const [isPosted, setIsPosted]                   = useState(false);
  const [documentStatus, setDocumentStatus]       = useState<"draft" | "confirmed" | "paid" | "cancelled">("draft");
  const [showPostingPreview, setShowPostingPreview] = useState(false);
  const [showRelated, setShowRelated] = useState(false);
  // An invoice or a return is paid on the payment screen as it is saved, one way or more; an order or a quotation is not paid.
  const isPaid = config.docCategory === "purchase" ? ["invoice", "return"].includes(config.invoiceType) : ["return", "credit_note", "debit_note"].includes(config.invoiceType);
  const [payments, setPayments] = useState<Record<string, number>>({});
  const [showPayment, setShowPayment] = useState(false);
  const paymentMethodsQuery = trpc.paymentMethods.listActive.useQuery(undefined, { enabled: isPaid });
  const [purchaseBranchMenuOpen, setPurchaseBranchMenuOpen] = useState(false);
  const [purchaseBranchEditMode, setPurchaseBranchEditMode] = useState(false);
  const [purchaseBranchEditText, setPurchaseBranchEditText] = useState("");
  const [supplierPickerOpen, setSupplierPickerOpen] = useState(false);
  const [supplierSearch, setSupplierSearch] = useState("");
  const [showAddSupplier, setShowAddSupplier] = useState(false);
  const [newSupplierName, setNewSupplierName] = useState("");
  const [newSupplierType, setNewSupplierType] = useState<"individual" | "organization">("individual");
  const [newSupplierPhone, setNewSupplierPhone] = useState("");
  const [newSupplierEmail, setNewSupplierEmail] = useState("");
  const [newSupplierAddress, setNewSupplierAddress] = useState("");
  /** An organization's: its tax number (required), commercial register and national address, as the customer's. */
  const NO_SUPPLIER_ORG = { taxNumber: "", registrationNumber: "", shortAddress: "", city: "", building: "", additional: "", postal: "" };
  const [newSupplierOrg, setNewSupplierOrg] = useState(NO_SUPPLIER_ORG);
  const purchaseBranchMenuRef = useRef<HTMLDivElement>(null);
  const purchaseBranchInputRef = useRef<HTMLInputElement>(null);

  const [erpMode, setErpMode] = useState<ERPMode>("new");
  const isDirty = erpMode === "new" || erpMode === "edit";

  const money: ReturnType<typeof useDocumentCurrency> = useDocumentCurrency({
    currency, exchangeRate, setCurrency, setExchangeRate,
    branchPrice: id => {
      const branch = warehousesQuery.data?.find(w => w.id === (config.docCategory === "sales" ? warehouseId : null));
      const price = branch && (productsQuery.data ?? []).find(p => p.id === id)?.branchPrices[branch.id];
      return price ? { price, currency: branch.currency ?? money.base } : null;
    },
    onReprice: convert => setLines(prev => prev.map(line => {
      const next = { ...line, unitPrice: convert(line.unitPrice) };
      const gross = (parseFloat(next.quantity) || 0) * (parseFloat(next.unitPrice) || 0);
      const discount = gross * (parseFloat(next.discountPct) || 0) / 100;
      next.discountAmt = halala(discount).toFixed(3);
      next.taxAmt = halala((gross - discount) * (parseFloat(next.taxPct) || 0) / 100).toFixed(3);
      next.total = calcLineTotal(next);
      return next;
    })),
  });
  const [showPrintModal, setShowPrintModal] = useState(false);
  const [showUnsaved, setShowUnsaved] = useState(false);
  const [pendingNav, setPendingNav] = useState<(() => void) | null>(null);

  const cellRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  // The grid's columns this user shows (the chooser at the end of its head); a purchase has its batch and expiry too.
  const gridColumns = useMemo(() => [...INVOICE_GRID_COLUMNS, ...(config.docCategory === "purchase" ? [{ key: "batch", label: "التشغيلة" }, { key: "expiry", label: "تاريخ الصلاحية" }] as const : [])] as Array<{ key: InvoiceGridColumn; label: string; required?: boolean }>, [config.docCategory]);
  const gridCols = useGridColumns(`${config.docCategory}-document-lines`, gridColumns);

  // ── Queries ────────────────────────────────────────────────────────────────
  const customersQuery  = trpc.customers.list.useQuery(undefined, { enabled: config.docCategory === "sales" });
  const suppliersQuery  = trpc.suppliers.list.useQuery(undefined, { enabled: config.docCategory === "purchase" });
  const utils = trpc.useUtils();
  const createSupplierMutation = trpc.suppliers.create.useMutation({
    onError: error => toast.error(error.message),
  });
  const parties = config.docCategory === "sales"
    ? (customersQuery.data ?? [])
    : (suppliersQuery.data ?? []);
  const filteredSuppliers = useMemo(() => {
    const term = supplierSearch.trim().toLowerCase();
    return (parties as any[]).filter((supplier: any) =>
      !term || supplier.name.toLowerCase().includes(term) ||
      supplier.phone?.toLowerCase().includes(term) ||
      supplier.code?.toLowerCase().includes(term)
    );
  }, [parties, supplierSearch]);
  const selectedSupplier = (parties as any[]).find((supplier: any) => supplier.id === partyId);
  /** The chosen supplier's balance to this day, from its opening and every movement (the stored field is not kept up). */
  const supplierBalancesQuery = trpc.partyAccounts.balances.useQuery({ kind: config.docCategory === "purchase" ? "supplier" : "customer", toDate: todayISO() }, { enabled: !!partyId, staleTime: 30_000, retry: false });
  const supplierBalance = partyId ? (supplierBalancesQuery.data ?? []).find(row => row.id === partyId)?.balance ?? null : null;
  const supplierOptions = useMemo(() => [
    { value: "", label: "بدون اختيار" },
    ...(parties as any[]).map(supplier => ({
      value: String(supplier.id),
      label: supplier.code ? `${supplier.code} — ${supplier.name}` : supplier.name,
      sublabel: supplier.phone ?? undefined,
    })),
  ], [parties]);

  const selectSupplier = useCallback((value: string) => {
    const id = Number(value);
    const supplier = (parties as any[]).find(item => item.id === id);
    setPartyId(Number.isFinite(id) && id > 0 ? id : null);
    setPartyName(supplier?.name ?? "");
    setSupplierPickerOpen(false);
    setSupplierSearch("");
  }, [parties]);

  const createSupplierFromInvoice = useCallback(async () => {
    const name = newSupplierName.trim();
    if (!name) {
      toast.error("اسم المورد مطلوب");
      return;
    }
    const org = newSupplierType === "organization";
    if (org && !newSupplierOrg.taxNumber.trim()) { toast.error("الرقم الضريبي مطلوب للمؤسسات"); return; }
    // A supplier has one address: an organization's national address is written into it, part by part.
    const national = [newSupplierOrg.shortAddress && `العنوان المختصر ${newSupplierOrg.shortAddress}`, newSupplierOrg.city, newSupplierOrg.building && `مبنى ${newSupplierOrg.building}`,
      newSupplierOrg.additional && `الرقم الفرعي ${newSupplierOrg.additional}`, newSupplierOrg.postal && `الرمز البريدي ${newSupplierOrg.postal}`].filter(Boolean).join("، ");
    try {
      const created = await createSupplierMutation.mutateAsync({
        name,
        warehouseId: warehouseId ?? undefined,
        supplierType: newSupplierType,
        phone: newSupplierPhone.trim() || undefined,
        email: newSupplierEmail.trim() || undefined,
        address: (org ? national : newSupplierAddress.trim()) || undefined,
        taxNumber: org ? newSupplierOrg.taxNumber.trim() : undefined,
        registrationNumber: org ? newSupplierOrg.registrationNumber.trim() || undefined : undefined,
      });
      await utils.suppliers.list.invalidate();
      setPartyId(created.id);
      setPartyName(created.name);
      setShowAddSupplier(false);
      setSupplierPickerOpen(false);
      setSupplierSearch("");
      setNewSupplierName("");
      setNewSupplierType("individual");
      setNewSupplierPhone("");
      setNewSupplierEmail("");
      setNewSupplierAddress("");
      setNewSupplierOrg(NO_SUPPLIER_ORG);
      toast.success("تم إضافة المورد واختياره");
    } catch {
      // mutation يعرض رسالة الخطأ عبر onError
    }
  }, [
    createSupplierMutation,
    newSupplierAddress,
    newSupplierOrg,
    newSupplierEmail,
    newSupplierName,
    newSupplierType,
    newSupplierPhone,
    utils.suppliers.list,
  ]);

  const warehousesQuery = trpc.warehouses.list.useQuery();
  const branchesQuery   = trpc.branches.list.useQuery(undefined, {
    enabled: true,
    retry: 2,
    refetchOnMount: "always",
  });
  const productsQuery   = trpc.products.list.useQuery({}, { select: forDocuments });
  // A stopped product comes back on a return or a note still, as the server has it.
  const takesStopped = ["return", "credit_note", "debit_note"].includes(config.invoiceType);
  const offered = useMemo(() => offeredIn(productsQuery.data ?? [], warehouseId, takesStopped), [productsQuery.data, warehouseId, takesStopped]);
  const activeTaxesQuery = trpc.taxDefinitions.list.useQuery({ activeOnly: true }, { staleTime: 60000 });
  const activeTaxes = activeTaxesQuery.data ?? [];
  const journalsQuery   = trpc.documentJournals.list.useQuery({ docType: config.journalDocType });
  // «خصم المخزون عند السند المخزني» (0184): a purchase or its return on such a book moves stock by its own voucher.
  const movesStock = config.docCategory === "purchase" && ["invoice", "return"].includes(config.invoiceType);
  /** The look of the purchase invoice, for every document of this screen: its header, grid, totals and colours. */
  const modern = true;
  const stockByVoucher = movesStock && (journalsQuery.data ?? []).find((j: any) => j.id === journalId)?.stockAt === "voucher";
  const [voucherFrom, setVoucherFrom] = useState(false);
  const docTypesQuery   = trpc.documentTypes.list.useQuery({ typeId: config.docTypeFilter });
  // Every document of this screen picks its branch here (its book and warehouse follow).
  const purchaseBranchOptions = useMemo(() => {

    const branches = branchesQuery.data ?? [];
    const warehouses = warehousesQuery.data ?? [];
    const journals = journalsQuery.data ?? [];
    const options: Array<{ value: string; label: string; branchId: number | null; warehouseId: number; journalId: number }> = [];
    const usedWarehouses = new Set<number>();

    // Prefer the normal branch → warehouse → purchase journal relationship.
    for (const branch of branches as any[]) {
      const warehouse = warehouses.find((item: any) => item.branchId === branch.id);
      const journal = warehouse
        ? journals.find((item: any) => item.warehouseId === warehouse.id)
        : undefined;
      if (warehouse && journal) {
        options.push({
          value: `branch:${branch.id}`,
          label: branch.name,
          branchId: branch.id,
          warehouseId: warehouse.id,
          journalId: journal.id,
        });
        usedWarehouses.add(warehouse.id);
      }
    }

    // Some existing organizations have purchase journals linked to warehouses
    // whose branch_id is empty. Keep those selectable instead of hiding them.
    for (const journal of journals as any[]) {
      if (!journal.warehouseId || usedWarehouses.has(journal.warehouseId)) continue;
      const warehouse = warehouses.find((item: any) => item.id === journal.warehouseId);
      if (!warehouse) continue;
      options.push({
        value: `journal:${journal.id}`,
        label: journal.name || warehouse.name,
        branchId: warehouse.branchId ?? (branches[0]?.id ?? null),
        warehouseId: warehouse.id,
        journalId: journal.id,
      });
    }

    // If no journal has been configured yet, still show the actual branches.
    if (options.length === 0) {
      return (branches as any[]).map((branch: any) => ({
        value: `branch:${branch.id}`,
        label: branch.name,
        branchId: branch.id,
        warehouseId: 0,
        journalId: 0,
      }));
    }
    return options;
  }, [config.docCategory, branchesQuery.data, warehousesQuery.data, journalsQuery.data]);

  // Every document of the screen shows its branch: a sales return or credit note as a purchase does.
  const selectedPurchaseBranchValue = useMemo(() => {
    // The invoice's book says where it belongs, though its warehouse names no branch.
    const byJournal = journalId
      ? purchaseBranchOptions.find(option => option.journalId === journalId)
      : undefined;
    const byBranch = branchId ? purchaseBranchOptions.find(option => option.branchId === branchId) : undefined;
    return (byJournal ?? byBranch)?.value ?? "";
  }, [config.docCategory, branchId, journalId, purchaseBranchOptions]);
  const selectedPurchaseBranchLabel = useMemo(
    () => purchaseBranchOptions.find(option => option.value === selectedPurchaseBranchValue)?.label ?? "",
    [purchaseBranchOptions, selectedPurchaseBranchValue],
  );

  const salesNextNumberQuery = trpc.salesInvoices.nextNumber.useQuery(
    { prefix: config.numberPrefix },
    { enabled: config.docCategory === "sales" }
  );
  const purchaseNextNumberQuery = trpc.purchases.nextNumber.useQuery(
    { prefix: config.numberPrefix },
    { enabled: config.docCategory === "purchase" }
  );

  const listQuery = config.docCategory === "sales"
    ? trpc.salesInvoices.list.useQuery({ invoiceType: (config.invoiceType === "invoice" ? "sale" : config.invoiceType) as any })
    : trpc.purchases.list.useQuery({ invoiceType: config.invoiceType });

  const linkedDocumentsQuery = trpc.salesInvoices.getLinkedDocuments.useQuery(
    { id: savedInvoiceId! },
    {
      enabled: config.docCategory === "sales" && savedInvoiceId !== null,
      staleTime: 5000,
    },
  );
  const linkedDocuments = linkedDocumentsQuery.data as any;

  const applyLoadedInvoice = useCallback((inv: any) => {
    setInvoiceNumber(inv.invoiceNumber || "");
    setInvoiceDate(inv.invoiceDate ? new Date(inv.invoiceDate).toISOString().split("T")[0] : "");
    setDueDate(inv.dueDate ? new Date(inv.dueDate).toISOString().split("T")[0] : "");
    setPartyId(inv.customerId ?? inv.supplierId ?? null);
    setPartyName(inv.customerName ?? inv.supplierName ?? "");
    setSellerLegalNameSnapshot(config.docCategory === "sales" ? (inv.sellerLegalName ?? "") : "");
    setSellerTaxNumberSnapshot(config.docCategory === "sales" ? (inv.sellerTaxNumber ?? "") : "");
    setZatcaQrCodeSnapshot(config.docCategory === "sales" ? (inv.zatcaQrCode ?? "") : "");
    setZatcaPhase2(config.docCategory === "sales" && Boolean(inv.zatcaPhase2));
    setSupplierInvoiceNumber(inv.supplierInvoiceNumber || "");
    setWarehouseId(inv.warehouseId ?? null);
    setBranchId(
      inv.branchId ??
      warehousesQuery.data?.find((warehouse: any) => warehouse.id === inv.warehouseId)?.branchId ??
      null,
    );
    setWarehouseDisplayName(
      inv.warehouseName ??
      warehousesQuery.data?.find((warehouse: any) => warehouse.id === inv.warehouseId)?.name ??
      "",
    );
    setJournalId(inv.journalId ?? null);
    setJournalWarehouseId(
      inv.journalId
        ? (journalsQuery.data ?? []).find((journal: any) => journal.id === inv.journalId)?.warehouseId ?? null
        : null,
    );
    setCurrency(inv.currency ?? "SAR");
    setExchangeRate(inv.exchangeRate ?? "1.000");
    setPaymentType((inv.paymentMethod ?? "cash") as PaymentType);
    setPayments((inv.paymentBreakdown as Record<string, number> | null) ?? {});
    setNotes(inv.notes ?? "");
    setPaidAmountOverride(inv.paidAmount ?? "");
    setSavedInvoiceId(inv.id);
    setIsPosted(inv.isPosted ?? false);
    setDocumentStatus((inv.status as "draft" | "confirmed" | "paid" | "cancelled") ?? "draft");
    setErpMode("view");
    if (inv.items && inv.items.length > 0) {
      setLines(inv.items.map((item: any) => ({
        id: crypto.randomUUID(),
        productCode: item.productCode ?? "",
        productName: item.productName,
        unit: item.unit ?? "",
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        discountPct: item.discountPercent ?? "0",
        discountAmt: item.discountAmount ?? "0",
        taxPct: item.taxPercent ?? "0",
        taxAmt: item.taxAmount ?? "0",
        total: item.total,
         batchNumber: item.batchNumber ?? "",
         expiryDate: item.expiryDate ?? "",
        productId: item.productId ?? undefined,
        isFree: item.isFree ?? false,
        ownDiscount: true,
      })));
    } else {
      setLines([EMPTY_LINE()]);
    }
  }, [config.docCategory, journalsQuery.data, warehousesQuery.data]);

  const loadInvoiceRecord = useCallback(async (id: number) => {
    if (config.docCategory === "sales") {
      return await utils.salesInvoices.get.fetch({ id }, { staleTime: 10_000 }) as any;
    }
    return await utils.purchases.get.fetch({ id }, { staleTime: 10_000 }) as any;
  }, [config.docCategory, utils]);
  // Opened on a document picked in the transactions list.
  const openedRef = useRef<number | null>(null);
  useEffect(() => {
    // After the books and warehouses are in: its branch, number and warehouse are read from them.
    if (!openId || openedRef.current === openId || !journalsQuery.data || !warehousesQuery.data) return;
    openedRef.current = openId;
    // Not dropped when the lists refresh meanwhile: the ref keeps it from loading twice.
    void loadInvoiceRecord(openId).then(record => { if (record) { setNavInvoiceId(openId); applyLoadedInvoice(record); } })
      .catch(() => toast.error("تعذّر فتح المستند"));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the document it opened on
  }, [openId, journalsQuery.data, warehousesQuery.data]);

  const stockQuery = trpc.reports.stockByWarehouse.useQuery(
    { warehouseId: warehouseId! },
    { enabled: !!warehouseId }
  );

  // نوع الفاتورة للطباعة
  const isPrintEnabled =
    (config.docCategory === "purchase" && ["invoice", "order", "return"].includes(config.invoiceType)) ||
    (config.docCategory === "sales"    && ["invoice", "return", "credit_note", "debit_note"].includes(config.invoiceType));

  const printDocType: string =
    config.docCategory === "purchase" && config.invoiceType === "order"  ? "purchase_order"  :
    config.docCategory === "purchase" && config.invoiceType === "return" ? "purchase_return" :
    config.docCategory === "purchase"                                    ? "purchase_invoice" :
    config.invoiceType === "return"                                      ? "sales_return" :
    config.invoiceType === "credit_note"                                 ? "credit_note" :
    config.invoiceType === "debit_note"                                  ? "debit_note" :
    "sales_invoice";

  const orgQuery             = trpc.orgs.currentOrg.useQuery();
  const effectiveSellerLegalName = sellerLegalNameSnapshot.trim() ||
    String(orgQuery.data?.legalName ?? orgQuery.data?.name ?? "").trim();
  const effectiveSellerTaxNumber = sellerTaxNumberSnapshot.trim() ||
    String(orgQuery.data?.vatNumber ?? orgQuery.data?.taxNumber ?? "").trim();
  const issuedSalesWithoutSellerSnapshot = config.docCategory === "sales" &&
    !!savedInvoiceId &&
    documentStatus !== "draft" &&
    (!sellerLegalNameSnapshot.trim() || (!sellerTaxNumberSnapshot.trim() && !!effectiveSellerTaxNumber));
  const canUseSellerIdentityForPrint = !issuedSalesWithoutSellerSnapshot;
  const sellerSnapshotWarning = "لا يمكن إعادة طباعة أو توليد QR لهذه الفاتورة: لقطة اسم المنشأة والرقم الضريبي غير محفوظة تاريخيًا.";
  const qrSettingsQuery      = trpc.qrSettings.get.useQuery();
  const defaultTemplateQuery = trpc.documentTemplates.getDefault.useQuery(
    { docType: printDocType },
    { enabled: isPrintEnabled },
  );

  const nextJournalNumberMutation = trpc.documentJournals.nextNumber.useMutation();
  const basedOnQuery = trpc.salesInvoices.getByNumber.useQuery(
    { type: basedOnType as any, number: basedOnTrigger },
    { enabled: config.docCategory === "sales" && !!basedOnType && !!basedOnTrigger }
  );
  const sourceDocumentId = basedOnQuery.data?.id;
  const sourceInvoice = config.docCategory === "sales" && config.requireReference ? basedOnQuery.data : null;
  const sourceInvoiceTypeLabel = sourceInvoice?.zatcaInvoiceType === "standard" ? "Standard" : "Simplified";
  const sourceInvoiceDateLabel = sourceInvoice?.invoiceDate
    ? new Date(sourceInvoice.invoiceDate).toLocaleDateString("ar-SA")
    : "—";

  // Set initial invoice number
  useEffect(() => {
    const n = config.docCategory === "sales" ? salesNextNumberQuery.data : purchaseNextNumberQuery.data;
    if (config.docCategory === "sales" && n && !invoiceNumber) setInvoiceNumber(n);
  }, [config.docCategory, salesNextNumberQuery.data, purchaseNextNumberQuery.data, invoiceNumber]);

  // تحديث اسم المخزن الظاهر عند تحميل قائمة المخازن أو تغير المخزن المختار
  useEffect(() => {
    if (!warehouseId) return;
    const wh = warehousesQuery.data?.find(w => w.id === warehouseId);
    if (wh?.name) setWarehouseDisplayName(wh.name);
  }, [warehouseId, warehousesQuery.data]);

  // The branch is the UI selector while the warehouse remains the single
  // operational source of truth in the document's payload.
  useEffect(() => {
    if (!warehouseId) return;
    const warehouse = warehousesQuery.data?.find((item: any) => item.id === warehouseId);
    if (warehouse?.branchId && warehouse.branchId !== branchId) setBranchId(warehouse.branchId);
  }, [config.docCategory, warehouseId, warehousesQuery.data, branchId]);

  // Fill from source doc (بناءً على)
  useEffect(() => {
    const src = basedOnQuery.data;
    if (!src) return;
    if (src.customerName) setPartyName(src.customerName);
    if (src.customerId)   setPartyId(src.customerId);
    if (src.warehouseId && !journalWarehouseId) setWarehouseId(src.warehouseId ?? null);
    if (src.currency && !(config.requireReference && sourceDocumentId)) money.choose(src.currency, true);
    if (src.notes)    setNotes(src.notes ?? "");
    if (src.items.length > 0) {
      setLines(src.items.map(i => ({
        id: crypto.randomUUID(),
        productCode: i.productCode, productName: i.productName, unit: i.unit || "",
        quantity: i.quantity, unitPrice: i.unitPrice, discountPct: i.discountPct,
        discountAmt: i.discountAmt, taxPct: i.taxPct, taxAmt: i.taxAmt,
        total: i.total, productId: i.productId ?? undefined, isFree: i.isFree, ownDiscount: true, batchNumber: "", expiryDate: "",
      })));
    }
    toast.success(`✓ تم استيراد بيانات المستند ${src.number}`);
  }, [basedOnQuery.data, config.requireReference, sourceDocumentId]);

  // ── Mutations ──────────────────────────────────────────────────────────────
  const pendingNavRef = useRef<(() => void) | null>(null);

  const afterSalesSave = (data: any) => {
      void listQuery.refetch();
      if ((data as any).invoiceNumber) setInvoiceNumber((data as any).invoiceNumber);
      const autoPosted = (data as any).isPosted === true;
      if ((data as any).postingError) toast.warning("المستند اتحفظ، لكن الترحيل مع الحفظ لم يتم", { description: (data as any).postingError, duration: 10000 });
      toast.success(`✓ تم حفظ المستند ${data.invoiceNumber} بنجاح`, {
        description: autoPosted
          ? `الإجمالي: ${fmt(netTotal)} ${currency} — تم الترحيل المحاسبي تلقائياً ✓`
          : `الإجمالي: ${fmt(netTotal)} ${currency} — اضغط "ترحيل" لترحيل القيد`,
        duration: 5000,
      });
      setSavedInvoiceId(data.id ?? null);
      setDocumentStatus(((data as any).status as "draft" | "confirmed" | "paid" | "cancelled") ?? "confirmed");
      if (config.docCategory === "sales" && (data as any).status !== "draft") {
        setSellerLegalNameSnapshot(effectiveSellerLegalName);
        setSellerTaxNumberSnapshot(effectiveSellerTaxNumber);
      } else if (config.docCategory === "sales") {
        setSellerLegalNameSnapshot("");
        setSellerTaxNumberSnapshot("");
      }
      setIsPosted(autoPosted);
      const savedJournal = (journalsQuery.data ?? []).find((journal: any) =>
        journal.id === ((data as any).journalId ?? journalId),
      );
      setZatcaPhase2(config.docCategory === "sales" && Boolean(savedJournal?.zatcaPosUnitId));
      setZatcaQrCodeSnapshot((data as any).zatcaQrCode ?? "");
      setErpMode("view");
      if (savedJournal?.printOnSave && data.id && (data as any).status !== "draft") setShowPrintModal(true);
      pendingNavRef.current?.();
      pendingNavRef.current = null;
  };
  const onSaveError = (e: { message: string }) => { toast.error(`خطأ في الحفظ: ${e.message}`); pendingNavRef.current = null; };
  const salesCreateMutation = trpc.salesInvoices.create.useMutation({ onSuccess: afterSalesSave, onError: onSaveError });
  // A draft saved before is changed, not saved a second time (only «جديد» and «نسخة» make a new document).
  const salesDraftUpdateMutation = trpc.salesInvoices.update.useMutation({ onError: onSaveError });

  // A saved invoice, not posted, may be paid another way: only its payment changes, the rest as saved.
  const purchasePaymentMutation = trpc.purchases.update.useMutation();
  const [changingPayment, setChangingPayment] = useState(false);
  const canChangePayment = config.docCategory === "purchase" && isPaid && savedInvoiceId !== null && !isPosted && documentStatus !== "cancelled";
  const changePayment = useCallback(async (breakdown: Record<string, number>): Promise<number | null> => {
    if (savedInvoiceId === null) return null;
    try {
      await purchasePaymentMutation.mutateAsync({ id: savedInvoiceId, paymentBreakdown: breakdown } as any);
      setPayments(breakdown);
      void listQuery.refetch();
      return savedInvoiceId;
    } catch (e) { toast.error(e instanceof Error ? e.message : "تعذّر تعديل طريقة السداد"); return null; }
  }, [savedInvoiceId, purchasePaymentMutation, listQuery]);
  const afterPurchaseSave = (data: any) => {
      // The new invoice joins the list the arrows step through at once, not after the screen is opened again.
      void listQuery.refetch();
      if (data.invoiceNumber) setInvoiceNumber(data.invoiceNumber);
      toast.success(`✓ تم حفظ المستند ${data.invoiceNumber} بنجاح`, {
        description: `الإجمالي: ${fmt(netTotal)} ${currency}${data.isPosted ? " — تم الترحيل تلقائياً ✓" : ""}`,
        duration: 5000,
      });
      if ((data as any).postingError) toast.warning("المستند اتحفظ، لكن الترحيل مع الحفظ لم يتم", { description: (data as any).postingError, duration: 10000 });
      setSavedInvoiceId(data.id);
      setDocumentStatus(((data as any).status as "draft" | "confirmed" | "paid" | "cancelled") ?? "confirmed");
      setIsPosted(data.isPosted ?? false);
      setErpMode("view");
      if ((journalsQuery.data ?? []).find((journal: any) => journal.id === journalId)?.printOnSave && (data as any).status !== "draft") setShowPrintModal(true);
      pendingNavRef.current?.();
      pendingNavRef.current = null;
  };
  const purchaseCreateMutation = trpc.purchases.create.useMutation({ onSuccess: afterPurchaseSave, onError: onSaveError });
  const purchaseDraftUpdateMutation = trpc.purchases.update.useMutation({ onError: onSaveError });
  /** Saves the document: a draft already stored is updated, anything else created. Answers what was saved. */
  const storeDocument = async (payload: any, status: string): Promise<any> => {
    const draftId = savedInvoiceId !== null && documentStatus === "draft" ? savedInvoiceId : null;
    if (draftId === null) return config.docCategory === "sales" ? salesCreateMutation.mutateAsync(payload) : purchaseCreateMutation.mutateAsync(payload);
    const result: any = config.docCategory === "sales"
      ? await salesDraftUpdateMutation.mutateAsync({ ...payload, id: draftId })
      : await purchaseDraftUpdateMutation.mutateAsync({ ...payload, id: draftId });
    const data = { ...result, id: draftId, status, invoiceNumber: result?.invoiceNumber ?? invoiceNumber, journalId: payload.journalId ?? journalId };
    (config.docCategory === "sales" ? afterSalesSave : afterPurchaseSave)(data);
    return data;
  };

  const isSaving = config.docCategory === "sales"
    ? salesCreateMutation.isPending || salesDraftUpdateMutation.isPending
    : purchaseCreateMutation.isPending || purchaseDraftUpdateMutation.isPending;

  const postMutation = trpc.posting.postSalesInvoice.useMutation({
    onSuccess: (data) => {
      toast.success(`✓ تم الترحيل — قيد رقم ${data.entryNumber}`);
      setIsPosted(true);
      setShowPostingPreview(false);
    },
    onError: (e) => toast.error(`خطأ في الترحيل: ${e.message}`),
  });

  const purchasePostMutation = trpc.posting.postPurchaseInvoice.useMutation({
    onSuccess: (data) => {
      toast.success(`✓ تم الترحيل — قيد رقم ${data.entryNumber}`);
      setIsPosted(true);
      setShowPostingPreview(false);
    },
    onError: (e) => toast.error(`خطأ في ترحيل فاتورة المشتريات: ${e.message}`),
  });

  const activePostMutation = config.docCategory === "purchase"
    ? purchasePostMutation
    : postMutation;
  // «فك الترحيل» from the document itself, as from the posting centre (its rules and the strict order still hold).
  const unpostDone = {
    onSuccess: () => { setIsPosted(false); void listQuery.refetch(); toast.success("تم فك ترحيل المستند"); },
    onError: (e: { message: string }) => toast.error("تعذّر فك الترحيل", { description: e.message }),
  };
  const purchaseUnpost = trpc.posting.unpostPurchaseInvoice.useMutation(unpostDone);
  const salesUnpost = trpc.posting.unpostSalesInvoice.useMutation(unpostDone);
  const activeUnpost = config.docCategory === "purchase" ? purchaseUnpost : salesUnpost;

  // ── Calculations ───────────────────────────────────────────────────────────
  const subtotal = lines.reduce((s, l) =>
    s + (parseFloat(l.quantity) || 0) * (parseFloat(l.unitPrice) || 0), 0);

  const totalDiscount = lines.reduce((s, l) => {
    const base = (parseFloat(l.quantity) || 0) * (parseFloat(l.unitPrice) || 0);
    return s + base * ((parseFloat(l.discountPct) || 0) / 100);
  }, 0);

  const totalTax = lines.reduce((s, l) => {
    const base = (parseFloat(l.quantity) || 0) * (parseFloat(l.unitPrice) || 0);
    const afterDisc = base - base * ((parseFloat(l.discountPct) || 0) / 100);
    return s + afterDisc * ((parseFloat(l.taxPct) || 0) / 100);
  }, 0);

  const netTotal = subtotal - totalDiscount + totalTax;
  const paidAmount = isPaid ? Math.max(0, netTotal - (payments.ACCOUNT ?? (paymentType === "credit" ? netTotal : 0))) : paymentType === "cash" ? netTotal : parseFloat(paidAmountOverride || "0");
  const remainingAmount = Math.max(0, netTotal - paidAmount);

  /** Read here, chosen on the payment screen. */
  const paidText = !savedInvoiceId ? "يُحدَّد عند الحفظ"
    : Object.entries(payments).filter(([, value]) => value > 0).map(([code, value]) => `${code === "ACCOUNT" ? "آجل" : (config.docCategory === "purchase" ? supplierMethods(paymentMethodsQuery.data ?? []) : paymentMethodsQuery.data ?? []).find(m => m.code === code)?.nameAr ?? code} ${fmt(value)}`).join(" + ")
      || (paymentType === "credit" ? "آجل" : "نقدي");
  /** The invoice's payment, method by method (what the payment screen chose, else cash or on account), for the totals' row. */
  const paymentRows: Array<{ name: string; amount: number }> = (() => {
    const methods = config.docCategory === "purchase" ? supplierMethods(paymentMethodsQuery.data ?? []) : paymentMethodsQuery.data ?? [];
    const chosen = Object.entries(payments).filter(([, value]) => value > 0)
      .map(([code, value]) => ({ name: code === "ACCOUNT" ? `آجل (على حساب ${config.docCategory === "purchase" ? "المورد" : config.partyLabel})` : methods.find(m => m.code === code)?.nameAr ?? code, amount: value }));
    if (chosen.length) return chosen;
    return netTotal > 0 ? [{ name: paymentType === "credit" ? `آجل (على حساب ${config.docCategory === "purchase" ? "المورد" : config.partyLabel})` : "نقدي", amount: netTotal }] : [];
  })();
  const paidHow = <input readOnly tabIndex={-1} value={paidText} title={paidText} aria-label="السداد" className="classic-input w-full text-right" style={{ background: "var(--muted)" }} />;

  // Quotations and orders show the customer the discounts the invoice will have.
  const { data: automatic, pending: discountsPending } = useAutomaticDiscounts({
    enabled: config.docCategory === "sales" && ["quote", "order"].includes(config.invoiceType) && erpMode !== "view", date: invoiceDate, warehouseId, customerId: partyId, invoiceId: savedInvoiceId,
    rate: currency === money.base ? 1 : parseFloat(exchangeRate),
    lines: lines.map(l => ({ productId: l.productId, quantity: parseFloat(l.quantity), price: parseFloat(l.unitPrice) })),
  });
  useEffect(() => { if (automatic) setLines(prev => withDiscounts(prev, automatic, calcLineTotal)); }, [automatic]);

  // ── Line Ops ───────────────────────────────────────────────────────────────
  const updateLine = useCallback((idx: number, field: keyof InvoiceLine, value: string) => {
    setLines(prev => {
      if (prev[idx]?.isFree) return prev;
      const updated = [...prev];
      const line = typedDiscount({ ...updated[idx], [field]: value }, field, value);
      if (["discountPct", "quantity", "unitPrice"].includes(field)) {
        const qty   = parseFloat(field === "quantity"   ? value : line.quantity)   || 0;
        const price = parseFloat(field === "unitPrice"  ? value : line.unitPrice)  || 0;
        const disc  = parseFloat(field === "discountPct"? value : line.discountPct)|| 0;
        line.discountAmt = halala(qty * price * disc / 100).toFixed(3);
      }
      if (["taxPct", "quantity", "unitPrice", "discountPct", "discountAmt"].includes(field)) {
        const qty   = parseFloat(line.quantity)  || 0;
        const price = parseFloat(line.unitPrice) || 0;
        const disc  = parseFloat(line.discountPct) || 0;
        const tax   = parseFloat(field === "taxPct" ? value : line.taxPct) || 0;
        const base  = qty * price;
        const afterDisc = base - base * (disc / 100);
        line.taxAmt = halala(afterDisc * tax / 100).toFixed(3);
      }
      line.total = calcLineTotal(line);
      updated[idx] = line;
      return updated;
    });
  }, []);

  /** A new line after the last, only when the last is in use («السطور الخالية غير مقبولة»). */
  const addLine = useCallback(() => {
    const last = lines[lines.length - 1];
    if (last && !last.productId && !last.productCode.trim() && !last.productName.trim()) {
      toast.error(EMPTY_LINE_REFUSED);
      cellRefs.current.get(`${lines.length - 1}-0`)?.focus();
      return false;
    }
    setLines(prev => [...prev, EMPTY_LINE()]);
    setSelectedLineIdx(lines.length);
    return true;
  }, [lines]);

  const deleteLine = useCallback((idx: number) => {
    setLines(prev => prev.length === 1 ? [EMPTY_LINE()] : prev.filter((_, i) => i !== idx));
    setSelectedLineIdx(prev => Math.max(0, prev - 1));
  }, []);

  /** Fills a line from its item (the lookup of «الصنف», or a code typed exactly). */
  const chooseItem = useCallback((idx: number, found: (typeof offered)[number]) => {
    const code = found.code ?? found.barcode ?? "";
      setLines(prev => {
        const u = [...prev];
        const l = { ...u[idx] };
        l.productCode = found.code ?? found.barcode ?? code;
        l.quantity = l.quantity || "1";
        l.productName = found.name;
        l.productId   = found.id;
        l.taxId       = (found as any).taxId ?? undefined;
        l.unit        = found.unit ?? "";
        l.unitPrice   = money.price(found.salePrice, found.id);
        const tax = activeTaxes.find(t => t.id === found.taxId);
        const isApplicableTax = tax?.valueType === "percentage"
          && tax.category === "tax"
          && tax.applicationScope === "products_sales";
        if (found.taxId && !isApplicableTax) {
          toast.warning(`الضريبة المرتبطة بالصنف "${found.name}" غير مخصصة للأصناف والمبيعات؛ حدّث كارت الصنف قبل حفظ المستند`);
        }
        l.taxPct      = isApplicableTax ? String(tax.value) : "0";
        l.unitPrice   = untaxedPrice(found as { priceTaxIncluded?: boolean | null }, l.unitPrice, l.taxPct);
        l.total       = calcLineTotal(l);
        u[idx] = l;
        return u;
      });
  }, [activeTaxes]);

  const handleProductCodeChange = useCallback((idx: number, code: string) => {
    updateLine(idx, "productCode", code);
    if (!code) return;
    const hit = findByCode(offered as any[], code); const found = hit?.p;
    if (found?.stopped) { toast.error(found.stopped, { id: "stopped-product" }); return; }
    if (found) { chooseItem(idx, found); if (hit && hit.per !== 1) updateLine(idx, "quantity", String(hit.per)); }
  }, [offered, chooseItem, updateLine]);

  const handleCellKeyDown = useCallback((
    e: KeyboardEvent<HTMLInputElement>, rowIdx: number, colIdx: number
  ) => {
    const totalCols = COL_FIELDS.length;
    const totalRows = lines.length;
    if (e.ctrlKey && e.code === "KeyC") {
      e.preventDefault(); setCopiedLine({ ...lines[rowIdx] }); toast.info(`تم نسخ السطر ${rowIdx + 1}`); return;
    }
    if (e.ctrlKey && e.code === "KeyV") {
      e.preventDefault();
      if (!copiedLine) { toast.warning("لا يوجد سطر منسوخ"); return; }
      setLines(prev => { const u = [...prev]; u.splice(rowIdx + 1, 0, { ...copiedLine, id: crypto.randomUUID() }); return u; });
      setTimeout(() => cellRefs.current.get(`${rowIdx + 1}-0`)?.focus(), 50); return;
    }
    if (e.key === "Tab" && e.shiftKey) {
      e.preventDefault();
      // The column before that is drawn: a hidden one is skipped.
      let prevCol = colIdx - 1;
      while (prevCol >= 0 && !cellRefs.current.has(`${rowIdx}-${prevCol}`)) prevCol--;
      if (prevCol >= 0) {
        cellRefs.current.get(`${rowIdx}-${prevCol}`)?.focus();
      } else if (rowIdx > 0) {
        for (let c = totalCols; c >= 0; c--) {
          if (cellRefs.current.has(`${rowIdx - 1}-${c}`)) {
            cellRefs.current.get(`${rowIdx - 1}-${c}`)?.focus();
            break;
          }
        }
      }
      return;
    }
    if ((e.key === "Tab" && !e.shiftKey) || e.key === "Enter") {
      e.preventDefault();
      // The next column that is drawn: a hidden one is skipped.
      let nextCol = colIdx + 1;
      while (nextCol <= totalCols && !cellRefs.current.has(`${rowIdx}-${nextCol}`)) nextCol++;
      const nextKey = `${rowIdx}-${nextCol}`;
      if (cellRefs.current.has(nextKey)) {
        cellRefs.current.get(nextKey)?.focus();
      } else if (rowIdx + 1 < totalRows) {
        setSelectedLineIdx(rowIdx + 1);
        cellRefs.current.get(`${rowIdx + 1}-0`)?.focus();
      } else if (addLine()) {
        setTimeout(() => cellRefs.current.get(`${rowIdx + 1}-0`)?.focus(), 50);
      }
      return;
    }
    if (e.ctrlKey && e.key === "Delete") { e.preventDefault(); deleteLine(rowIdx); }
  }, [lines, copiedLine, addLine, deleteLine]);

  // ── Journal Select ─────────────────────────────────────────────────────────
  const handleJournalSelect = useCallback(async (id: number) => {
    setJournalId(id); setJournalOpen(false);
    const j = (journalsQuery.data ?? []).find((x: any) => x.id === id);
    if (j) {
      if (j.warehouseId) {
        setWarehouseId(j.warehouseId);
        setJournalWarehouseId(j.warehouseId);
        const whName = warehousesQuery.data?.find((w: any) => w.id === j.warehouseId)?.name ?? "";
        setWarehouseDisplayName(whName);
        if (config.docCategory === "purchase") {
          const branch = warehousesQuery.data?.find((w: any) => w.id === j.warehouseId)?.branchId;
          if (branch) setBranchId(branch);
        }
      } else {
        setJournalWarehouseId(null);
        setWarehouseDisplayName("");
        if (config.docCategory === "purchase") {
          setBranchId(null);
          setWarehouseId(null);
        }
      }
      if (j.defaultCurrency) money.choose(j.defaultCurrency);
      if (j.defaultPayMethod) setPaymentType(j.defaultPayMethod as any);
    }
    setDocTypeId(prev => {
      const filtered = (docTypesQuery.data ?? []).filter((dt: any) => dt.journal === String(id));
      return filtered.some((dt: any) => String(dt.id) === prev) ? prev : "";
    });
    setDocTypeWarehouseId(null);
    try {
      const preview = await utils.documentJournals.previewNextNumber.fetch({ journalId: id });
      if (preview) setInvoiceNumber(preview);
    } catch { toast.error("تعذّر جلب رقم المستند من الدفتر"); }
  }, [config.docCategory, journalsQuery.data, warehousesQuery.data, docTypesQuery.data, utils]);

  const handlePurchaseBranchSelect = useCallback(async (selection: string) => {
    if (config.docCategory !== "purchase") return;
    const selected = purchaseBranchOptions.find(option => option.value === selection);
    const nextBranchId = selected?.branchId ?? null;
    if (
      branchId &&
      nextBranchId &&
      branchId !== nextBranchId &&
      lines.some(line => line.productName.trim() || line.productId)
    ) {
      const accepted = window.confirm(
        "تغيير الفرع سيؤدي إلى تغيير المخزن ورقم المستند، وقد تتغير كميات الأصناف المتاحة. هل تريد المتابعة؟",
      );
      if (!accepted) return;
    }
    if (!nextBranchId) {
      setBranchId(null);
      setWarehouseId(null);
      setWarehouseDisplayName("");
      setJournalId(null);
      setJournalWarehouseId(null);
      setInvoiceNumber("");
      setPurchaseBranchMenuOpen(false);
      setPurchaseBranchEditMode(false);
      return;
    }
    const warehouse = selected?.warehouseId
      ? (warehousesQuery.data ?? []).find((item: any) => item.id === selected.warehouseId)
      : (warehousesQuery.data ?? []).find((item: any) => item.branchId === nextBranchId);
    if (!warehouse) {
      toast.error("لا يوجد مخزن مرتبط بالفرع المحدد.");
      return;
    }
    const journal = selected?.journalId
      ? (journalsQuery.data ?? []).find((item: any) => item.id === selected.journalId)
      : (journalsQuery.data ?? []).find((item: any) => item.warehouseId === warehouse.id);
    if (!journal) {
      toast.error("لا يوجد دفتر مشتريات مرتبط بالفرع المحدد.");
      return;
    }
    setBranchId(nextBranchId);
    setWarehouseId(warehouse.id);
    setWarehouseDisplayName(warehouse.name);
    setJournalId(journal.id);
    setJournalWarehouseId(warehouse.id);
    setDocTypeId(prev => {
      const filtered = (docTypesQuery.data ?? []).filter((dt: any) => dt.journal === String(journal.id));
      return filtered.some((dt: any) => String(dt.id) === prev)
        ? prev
        : (filtered[0] ? String(filtered[0].id) : "");
    });
    if (journal.defaultCurrency) money.choose(journal.defaultCurrency);
    if (journal.defaultPayMethod) setPaymentType(journal.defaultPayMethod as any);
    setPurchaseBranchMenuOpen(false);
    setPurchaseBranchEditMode(false);
    try {
      // The book's next number, shown and not taken: choosing a branch, «جديد» or a copy left unsaved used one up
      // each time, and the numbers jumped. Saving takes it (and shows another if someone took this one meanwhile).
      const preview = await utils.documentJournals.previewNextNumber.fetch({ journalId: journal.id }, { staleTime: 0 });
      setInvoiceNumber(preview ?? "");
    } catch {
      setInvoiceNumber("");
      toast.error("تعذّر جلب رقم المستند من دفتر الفرع");
    }
  }, [
    config.docCategory,
    branchId,
    lines,
    purchaseBranchOptions,
    warehousesQuery.data,
    journalsQuery.data,
    docTypesQuery.data,
    utils,
    nextJournalNumberMutation,
  ]);

  const clearPurchaseBranchSelection = useCallback(() => {
    setBranchId(null);
    setWarehouseId(null);
    setWarehouseDisplayName("");
    setJournalId(null);
    setJournalWarehouseId(null);
    setDocTypeId("");
    setDocTypeWarehouseId(null);
    setInvoiceNumber("");
    setPurchaseBranchEditMode(false);
    setPurchaseBranchEditText("");
  }, []);

  const openPurchaseBranchMenu = useCallback(() => {
    // A right-click opens it (it is caught by the box and by its frame, so it must not toggle).
    if (!purchaseBranchEditMode) setPurchaseBranchMenuOpen(true);
  }, [purchaseBranchEditMode]);
  // A press opens it, and a second press closes it.
  const togglePurchaseBranchMenu = useCallback(() => {
    if (!purchaseBranchEditMode) setPurchaseBranchMenuOpen(open => !open);
  }, [purchaseBranchEditMode]);

  const startPurchaseBranchEdit = useCallback(() => {
    setPurchaseBranchEditText(selectedPurchaseBranchLabel);
    setPurchaseBranchEditMode(true);
    setPurchaseBranchMenuOpen(false);
  }, [selectedPurchaseBranchLabel]);

  const commitPurchaseBranchEdit = useCallback(() => {
    const text = purchaseBranchEditText.trim();
    if (!text) {
      clearPurchaseBranchSelection();
      return;
    }
    const match = purchaseBranchOptions.find(option => option.label.trim() === text);
    if (match) {
      void handlePurchaseBranchSelect(match.value);
      return;
    }
    toast.error("اختر فرعًا موجودًا من القائمة");
    setPurchaseBranchEditText(selectedPurchaseBranchLabel);
    setPurchaseBranchEditMode(false);
  }, [
    clearPurchaseBranchSelection,
    handlePurchaseBranchSelect,
    purchaseBranchEditText,
    purchaseBranchOptions,
    selectedPurchaseBranchLabel,
  ]);

  useEffect(() => {
    if (!purchaseBranchMenuOpen) return;
    const close = () => { setPurchaseBranchMenuOpen(false); setPurchaseBranchEditMode(false); };
    const closeMenu = (event: PointerEvent) => {
      if (!purchaseBranchMenuRef.current?.contains(event.target as Node)) close();
    };
    const onKey = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") { event.stopPropagation(); close(); } };
    // Caught on the way down: the window stops a press inside it before it reaches the page, so the list stayed open.
    document.addEventListener("pointerdown", closeMenu, true);
    document.addEventListener("keydown", onKey, true);
    return () => { document.removeEventListener("pointerdown", closeMenu, true); document.removeEventListener("keydown", onKey, true); };
  }, [purchaseBranchMenuOpen]);

  useEffect(() => {
    if (!purchaseBranchEditMode) return;
    purchaseBranchInputRef.current?.focus();
    purchaseBranchInputRef.current?.select();
  }, [purchaseBranchEditMode]);

  const handleDocTypeSelect = useCallback((id: string) => {
    setDocTypeId(id);
    if (!id) { setDocTypeWarehouseId(null); return; }
    const dt = (docTypesQuery.data ?? []).find((d: any) => String(d.id) === id);
    const wStr = dt?.warehouse;
    if (wStr && wStr !== "all" && wStr !== "none" && wStr !== "") {
      const wId = parseInt(wStr);
      if (!isNaN(wId)) { setDocTypeWarehouseId(wId); if (!journalWarehouseId) setWarehouseId(wId); return; }
    }
    setDocTypeWarehouseId(null);
  }, [docTypesQuery.data, journalWarehouseId]);

  // ── «بناءً على» a purchase document: its number typed, pasted or picked, and its branch, supplier and lines come with it ──
  const BASED_ON_PURCHASE: Record<string, string> = { purchase_invoice: "invoice", purchase_order: "order", purchase_return: "return" };
  const basedOnKind = config.docCategory === "purchase" ? BASED_ON_PURCHASE[basedOnType] : undefined;
  const basedOnListQuery = trpc.purchases.list.useQuery({ invoiceType: basedOnKind } as any, { enabled: !!basedOnKind && savedInvoiceId === null });
  const basedOnDocs = ((basedOnListQuery.data ?? []) as any[]).filter(d => d.status !== "draft" && d.status !== "cancelled");
  const basedOnFilled = useRef("");
  const fillFromBasedOn = useCallback(async (number: string, typed = false) => {
    const doc = basedOnDocs.find(d => String(d.invoiceNumber).trim().toLowerCase() === number.trim().toLowerCase());
    if (!doc) { if (typed && number.trim()) toast.error(`لا يوجد مستند بالرقم ${number.trim()}`); return; }
    if (basedOnFilled.current === doc.invoiceNumber) return;
    basedOnFilled.current = doc.invoiceNumber;
    try {
      const src = await utils.purchases.get.fetch({ id: doc.id }) as any;
      if (!src) return;
      setBasedOnNum(src.invoiceNumber);
      // Its branch first: choosing a branch asks before it changes lines already typed.
      const branch = purchaseBranchOptions.find(o => o.warehouseId === src.warehouseId);
      if (branch && !journalId) await handlePurchaseBranchSelect(branch.value);
      setPartyId(src.supplierId ?? null); setPartyName(src.supplierName ?? "");
      if (src.currency) money.choose(src.currency, true);
      if (src.items?.length) setLines(src.items.map((item: any) => ({
        id: crypto.randomUUID(), productCode: item.productCode ?? "", productName: item.productName, unit: item.unit ?? "",
        quantity: item.quantity, unitPrice: item.unitPrice, discountPct: item.discountPercent ?? "0", discountAmt: item.discountAmount ?? "0",
        taxPct: item.taxPercent ?? "0", taxAmt: item.taxAmount ?? "0", total: item.total, batchNumber: item.batchNumber ?? "", expiryDate: item.expiryDate ?? "",
        productId: item.productId ?? undefined, isFree: item.isFree ?? false, ownDiscount: true,
      })));
      toast.success(`تم جلب بيانات ${src.invoiceNumber}`, { description: config.invoiceType === "return" ? "عدّل الكميات المرتجعة واحذف ما لا يُرتجع" : undefined });
    } catch { basedOnFilled.current = ""; toast.error("تعذّر جلب المستند"); }
  }, [basedOnDocs, utils, purchaseBranchOptions, journalId, handlePurchaseBranchSelect, money, config.invoiceType]);

  // ── Save ───────────────────────────────────────────────────────────────────
  // There is no update for these documents: saving a stored one again would
  // record a second one.
  const isStoredDocument = () => {
    if (savedInvoiceId === null || documentStatus === "draft") return false;
    toast.error("المستند محفوظ بالفعل، وتعديله غير متاح. استخدم «نسخة» لعمل مستند جديد.");
    return true;
  };

  const handleSave = useCallback(async (paidBy?: Record<string, number>): Promise<number | null> => {
    if (isStoredDocument()) return null;
    // A branch chosen is its book and its warehouse; the server saves nothing without both, so neither does the screen.
    // (A branch id alone, left from a warehouse or a copy, let an invoice with no book reach the server.)
    if (config.docCategory === "purchase" && !(journalId && (warehouseId || journalWarehouseId))) {
      toast.error("لا يمكن الحفظ بدون اختيار الفرع");
      return null;
    }
    if (!invoiceNumber.trim()) { toast.error("رقم المستند مطلوب"); return null; }
    if (config.requireReference && !basedOnNum.trim()) {
      toast.error("مرجع المستند الأصلي مطلوب"); return null;
    }
    if (config.requireReason && !notes.trim()) {
      toast.error("سبب الإصدار مطلوب"); return null;
    }
    const validLines = lines.filter(l => l.productName.trim() !== "");
    if (validLines.length === 0) { toast.error("يجب إضافة صنف واحد على الأقل"); return null; }
    if (discountsPending) { toast.info("بيحسب الخصومات، احفظ تاني بعد ثانية"); return null; }
    for (const l of validLines) {
      if (l.isFree) continue;
      if (!l.unitPrice || parseFloat(l.unitPrice) === 0) {
        toast.error(`سعر الصنف "${l.productName}" يجب أن يكون أكبر من صفر`); return null;
      }
      if (!l.quantity || parseFloat(l.quantity) === 0) {
        toast.error(`كمية الصنف "${l.productName}" يجب أن تكون أكبر من صفر`); return null;
      }
    }
    const selectedDocType = docTypeId
      ? (docTypesQuery.data ?? []).find((dt: any) => String(dt.id) === docTypeId)
      : null;
    if (selectedDocType) {
      if (selectedDocType.requireNote && !notes.trim()) { toast.error("يجب إدخال ملاحظة للمستند"); return null; }
      if (selectedDocType.requireCustomerCode && !partyId) { toast.error(`يجب اختيار ${config.partyLabel}`); return null; }
      if (selectedDocType.requireEmployeeCode && !salesperson.trim()) { toast.error("يجب إدخال كود الموظف"); return null; }
      if (selectedDocType.noStockDispatch && warehouseId) {
        for (const line of validLines) {
          if (!line.productId) continue;
          const inv = (stockQuery.data ?? []).find((s: any) => s.productId === line.productId);
          const available = Number(inv?.totalQuantity ?? 0);
          const requested = parseFloat(line.quantity) || 0;
          if (requested > available) {
            toast.error(`⛔ لا يوجد رصيد كافٍ للصنف "${line.productName}"\nالمتاح: ${available.toFixed(3)} — المطلوب: ${requested.toFixed(3)}`); return null;
          }
        }
      }
    }
    // Everything is right but how it is paid: the payment screen comes back here with that.
    if (isPaid && !paidBy) { setShowPayment(true); return null; }
    const owed = paidBy?.ACCOUNT ?? 0;
    if (owed > 0.005 && !partyId) { toast.error(`السداد على حساب ${config.partyLabel} (آجل) يتطلب اختيار ${config.partyLabel}`); return null; }
    // The number shown is the book's next one; saving takes it on the server (and shows the one taken).
    const finalInvoiceNumber = invoiceNumber;
    // On account is owed, not paid.
    const isCash = paidBy ? owed <= 0.005 : paymentType === "cash";
    const paid      = paidBy ? fmt(netTotal - owed) : isCash ? fmt(netTotal) : fmt(paidAmount);
    const remaining = paidBy ? fmt(owed) : isCash ? "0.000" : fmt(remainingAmount);
    const payMethod = isCash ? "cash" : "credit";
    const status    = isCash ? "paid" : (!paidBy && remainingAmount <= 0 ? "paid" : "confirmed");
    const itemsPayload = validLines.map((l, idx) => ({
      productId: l.productId, productCode: l.productCode || undefined, productName: l.productName,
      unit: l.unit || undefined, quantity: l.quantity, unitPrice: l.unitPrice,
      discountPercent: l.discountPct, discountAmount: l.discountAmt, ...(l.isFree ? { isFree: true } : {}),
       taxId: l.taxId, taxPercent: l.taxPct, taxAmount: l.taxAmt, total: l.total,
       ...(config.docCategory === "purchase" ? { batchNumber: l.batchNumber || undefined, expiryDate: l.expiryDate || undefined } : {}),
       sortOrder: idx,
    }));
    const common = {
      invoiceNumber: finalInvoiceNumber, invoiceType: config.invoiceType, invoiceDate,
      dueDate: dueDate || (config.docCategory === "purchase" ? invoiceDate : undefined), warehouseId: warehouseId ?? undefined,
      journalId: journalId ?? undefined, currency, exchangeRate,
      subtotal: fmt(subtotal), discountAmount: fmt(totalDiscount),
      taxAmount: fmt(totalTax), total: fmt(netTotal),
      paidAmount: paid, remainingAmount: remaining,
      paymentMethod: payMethod as any, status: status as any,
      ...(paidBy ? { paymentBreakdown: paidBy } : {}),
      notes: notes || undefined,
      basedOnType: basedOnType || undefined,
      basedOnNumber: basedOnNum || undefined,
      ...(config.docCategory === "sales" && sourceDocumentId ? { sourceDocumentId } : {}),
      items: itemsPayload,
    };
    try {
      const saved = config.docCategory === "sales"
        ? await storeDocument({ ...common, customerId: partyId ?? undefined, customerName: partyName || undefined }, String((common as any).status ?? "confirmed"))
        : await storeDocument({
            ...common,
            supplierId: partyId ?? undefined,
            supplierName: partyName || undefined,
            supplierInvoiceNumber: supplierInvoiceNumber || undefined,
          }, String((common as any).status ?? "confirmed"));
      if (paidBy) { setPayments(paidBy); setPaymentType(payMethod); }
      return saved.id ?? null;
    } catch { return null; } // the mutation says why
  }, [
    isPaid,
    invoiceNumber, invoiceDate, dueDate, partyId, partyName, supplierInvoiceNumber,
    warehouseId, currency, exchangeRate, paymentType, paidAmount, remainingAmount,
    notes, lines, subtotal, totalDiscount, totalTax, netTotal, sourceDocumentId,
    salesCreateMutation, purchaseCreateMutation, storeDocument, journalId, nextJournalNumberMutation,
     docTypeId, docTypesQuery.data, salesperson, stockQuery.data, config, branchId,
     savedInvoiceId, documentStatus, discountsPending,
  ]);

  /* ── نسخة مماثلة ── */
  const handleDuplicate = useCallback(() => {
    if (!savedInvoiceId) { toast.warning("لا يوجد مستند محفوظ للنسخ — احفظ أولاً"); return; }
    setSavedInvoiceId(null); setNavInvoiceId(null); setIsPosted(false); setDocumentStatus("draft"); setShowPostingPreview(false);
    setSellerLegalNameSnapshot(""); setSellerTaxNumberSnapshot("");
    setZatcaQrCodeSnapshot(""); setZatcaPhase2(false);
    setErpMode("new");
    setBasedOnType(""); setBasedOnNum(""); setBasedOnTrigger("");
    setPaidAmountOverride(""); setPayments({}); setPaymentType("cash");
    if (journalId) {
      utils.documentJournals.previewNextNumber.fetch({ journalId })
        .then(p => { if (p) setInvoiceNumber(p); })
        .catch(() => setInvoiceNumber(""));
    } else setInvoiceNumber("");
    toast.success("تم إنشاء نسخة مماثلة — راجع البيانات ثم احفظ");
  }, [savedInvoiceId, journalId, utils]);

  const handleNew = useCallback(() => {
    setLines([EMPTY_LINE()]); setSelectedLineIdx(0);
    setPartyId(null); setPartyName(""); setSupplierInvoiceNumber("");
     setWarehouseId(null); setBranchId(null); setPaymentType("cash"); money.choose("", true);
    setBasedOnType(""); setBasedOnNum(""); setBasedOnTrigger("");
    setNotes(""); setDueDate(""); setSalesperson(""); setPaidAmountOverride(""); setPayments({});
    setErpMode("new"); setJournalWarehouseId(null);
    setSavedInvoiceId(null); setNavInvoiceId(null); setIsPosted(false); setDocumentStatus("draft"); setShowPostingPreview(false);
    setSellerLegalNameSnapshot(""); setSellerTaxNumberSnapshot("");
    setZatcaQrCodeSnapshot(""); setZatcaPhase2(false);
    if (journalId) {
      utils.documentJournals.previewNextNumber.fetch({ journalId }).then(p => {
        if (p) setInvoiceNumber(p);
      }).catch(() => setInvoiceNumber(""));
    } else setInvoiceNumber("");
  }, [journalId, utils]);

  // ── التحقق من أن المستند الجديد لا يحتوي على بيانات مُدخلة ───────────────────
  const isDocumentEmpty = useCallback(() => {
    // An empty line has no quantity (""), which counted as typed; and a branch chosen alone is no content.
    const hasLine = lines.some(
      l => l.productId || l.productName.trim() || l.productCode.trim() || (l.quantity.trim() && l.quantity !== "1") || l.unitPrice.trim()
    );
    return !hasLine && !partyName.trim() && !partyId && !notes.trim() && !basedOnType && !basedOnNum;
  }, [lines, partyName, partyId, notes, basedOnType, basedOnNum]);
  // «Unsaved changes» are what was typed: a new document left as it opened leaves without asking, as in the programs before us.
  const hasEdits = erpMode === "edit" || (erpMode === "new" && !isDocumentEmpty());

  // ── حفظ المسودة — يُستخدم من حوار التنقل عند وجود تعديلات غير محفوظة ───────
  const handleSaveDraft = useCallback(async () => {
    if (isStoredDocument()) return false;
    const validLines = lines.filter(l => l.productName.trim() !== "");
    if (validLines.length === 0) { toast.error("يجب إضافة صنف واحد على الأقل"); return false; }
    const itemsPayload = validLines.map((l, idx) => ({
      productId: l.productId, productCode: l.productCode || undefined, productName: l.productName,
      unit: l.unit || undefined, quantity: l.quantity, unitPrice: l.unitPrice,
      discountPercent: l.discountPct, discountAmount: l.discountAmt, ...(l.isFree ? { isFree: true } : {}),
       taxId: l.taxId, taxPercent: l.taxPct, taxAmount: l.taxAmt, total: l.total,
       ...(config.docCategory === "purchase" ? { batchNumber: l.batchNumber || undefined, expiryDate: l.expiryDate || undefined } : {}),
       sortOrder: idx,
    }));
    const common = {
      invoiceNumber: `DRAFT-${Date.now()}`,
      invoiceType: config.invoiceType,
      invoiceDate,
      dueDate: dueDate || (config.docCategory === "purchase" ? invoiceDate : undefined),
      warehouseId: warehouseId ?? undefined,
      journalId: journalId ?? undefined,
      currency,
      exchangeRate,
      subtotal: fmt(subtotal), discountAmount: fmt(totalDiscount),
      taxAmount: fmt(totalTax), total: fmt(netTotal),
      paidAmount: "0.000", remainingAmount: fmt(netTotal),
      paymentMethod: "credit" as any,
      status: "draft" as any,
      notes: notes || undefined,
      basedOnType: basedOnType || undefined,
      basedOnNumber: basedOnNum || undefined,
      ...(config.docCategory === "sales" && sourceDocumentId ? { sourceDocumentId } : {}),
      items: itemsPayload,
    };
    try {
      if (config.docCategory === "sales") {
        await storeDocument({ ...common, customerId: partyId ?? undefined, customerName: partyName || undefined }, "draft");
      } else {
        await storeDocument({
          ...common,
          supplierId: partyId ?? undefined,
          supplierName: partyName || undefined,
          supplierInvoiceNumber: supplierInvoiceNumber || undefined,
        }, "draft");
      }
      return true;
    } catch {
      throw new Error("draft-save-failed");
    }
  }, [
    invoiceDate, dueDate, partyId, partyName, supplierInvoiceNumber, warehouseId,
    currency, exchangeRate, notes, lines, subtotal, totalDiscount, totalTax, netTotal,
    salesCreateMutation, purchaseCreateMutation, storeDocument, journalId, config.docCategory, config.invoiceType, sourceDocumentId,
    savedInvoiceId, documentStatus,
  ]);

  const navigation = useCentralRecordNavigation<any, number>({
    records: listQuery.data ? navOrder(listQuery.data as any) : undefined,
    currentRecordId: navInvoiceId ?? savedInvoiceId,
    setCurrentRecordId: id => setNavInvoiceId(id),
    getRecordId: record => record.id,
    loadRecord: loadInvoiceRecord,
    onRecordLoaded: applyLoadedInvoice,
    isDirty: hasEdits,
    isEmpty: isDocumentEmpty,
    saveCurrentRecord: handleSaveDraft,
    discardCurrentRecord: () => setErpMode("view" as ERPMode),
    onBeforeNavigate: () => setErpMode("view" as ERPMode),
    onLoadError: () => toast.error("تعذر تحميل المستند المطلوب."),
  });
  const {
    handlers: navHandlers,
    hasRecord: navHasRecord,
    hasPrevious: navHasPrevious,
    hasNext: navHasNext,
    showUnsavedDialog: navShowUnsavedDialog,
    unsavedDialogActions: navUnsavedDialogActions,
    isSaving: navIsSavingDraft,
    isLoading: navIsLoading,
  } = navigation;
  const [slowNavLoad, setSlowNavLoad] = useState(false);
  /** The window's title bar has a place for the invoice's state (purchases): found once the page is in it. */
  const pageRootRef = useRef<HTMLDivElement>(null);
  const [titleSlot, setTitleSlot] = useState<HTMLElement | null>(null);
  const [titleCenter, setTitleCenter] = useState<HTMLElement | null>(null);
  /** What the user stands on (a line, the supplier): its stock or balance shows in the middle of the title bar. */
  const [standingOn, setStandingOn] = useState<"line" | "supplier" | null>(null);
  useEffect(() => {
    if (config.docCategory !== "purchase") return;
    let node: HTMLElement | null = pageRootRef.current;
    while (node && !node.querySelector("[data-window-title-slot]")) node = node.parentElement;
    setTitleSlot(node?.querySelector<HTMLElement>("[data-window-title-slot]") ?? null);
    setTitleCenter(node?.querySelector<HTMLElement>("[data-window-title-center]") ?? null);
  }, [config.docCategory]);
  useEffect(() => {
    if (!navIsLoading) { setSlowNavLoad(false); return; }
    const timer = setTimeout(() => setSlowNavLoad(true), 300);
    return () => clearTimeout(timer);
  }, [navIsLoading]);

  // ── Unified Toolbar ──────────────────────────────────────────────────────────
  const _tbRef = useRef<any>({});
  /** «خروج»: asks first when there are unsaved changes. */
  const requestExitRef = useRef(() => {});
  requestExitRef.current = () => { const s = _tbRef.current; const dirty = s.hasEdits; const doExit = () => (onExitRef.current ? onExitRef.current() : toast.info("أغلق التبويب لإغلاق الشاشة")); if (dirty) { s.setPendingNav(() => doExit); s.setShowUnsaved(true); } else doExit(); };
  useEffect(() => { registerExit?.(() => requestExitRef.current()); }, [registerExit]);
  _tbRef.current = {
    hasEdits,
    erpMode, isSaving, savedInvoiceId, isPosted, isPrintEnabled, config, handleSave,
    handleNew, handleDuplicate, setErpMode, setPendingNav, setShowUnsaved,
    setShowPrintModal, setShowPostingPreview,
    canUseSellerIdentityForPrint, sellerSnapshotWarning,
  };
  const toolbarActions = useMemo(() => {
    const canPost = config.canPost !== false;
    const hasSaved = savedInvoiceId !== null;
    const isDirtyMode = erpMode === "new" || erpMode === "edit";
    return ({
      save: { supported: true as const, allowed: true, loading: isSaving, stateEnabled: !isSaving, onClick: () => { if (isDirtyMode) _tbRef.current.handleSave(); else notifyNoChanges(); } },
      new: { supported: true as const, allowed: true, stateEnabled: true, onClick: () => { const s = _tbRef.current; const dirty = s.hasEdits; const doNew = () => { s.handleNew(); s.setErpMode("new"); }; if (dirty) { s.setPendingNav(() => doNew); s.setShowUnsaved(true); } else doNew(); } },
      duplicate: { supported: true as const, allowed: true, stateEnabled: hasSaved, disabledReason: "احفظ المستند أولًا لنسخه", onClick: () => _tbRef.current.handleDuplicate() },
      edit: { supported: true as const, allowed: true, stateEnabled: erpMode === "view", disabledReason: erpMode !== "view" ? "المستند في وضع التعديل بالفعل" : undefined, onClick: () => { _tbRef.current.setErpMode("edit"); toast.info("وضع التعديل"); } },
      delete: { supported: false as const, disabledReason: "حذف المستند غير متاح في هذه الشاشة" },
      draft: { supported: false as const, disabledReason: "المسودة غير مستخدمة" },
      first:    { supported: true as const, stateEnabled: navHasRecord, disabledReason: "لا توجد سجلات", onClick: navHandlers.first },
      previous: { supported: true as const, stateEnabled: navHasPrevious, disabledReason: "لا يوجد سجل سابق", onClick: navHandlers.previous },
      next:     { supported: true as const, stateEnabled: navHasNext, disabledReason: "لا يوجد سجل تالي", onClick: navHandlers.next },
      last:     { supported: true as const, stateEnabled: navHasRecord, disabledReason: "لا توجد سجلات", onClick: navHandlers.last },
      approve: { supported: true as const, allowed: true, stateEnabled: hasSaved, disabledReason: "احفظ المستند أولًا للاعتماد", onClick: () => toast.success("تم الاعتماد") },
      cancel: { supported: false as const, disabledReason: UNPOST_ELSEWHERE },
      preview: { supported: true as const, allowed: true, stateEnabled: hasSaved, disabledReason: "احفظ المستند أولًا للمطالعة", onClick: () => { const s = _tbRef.current; if (s.savedInvoiceId) s.setErpMode("view"); else toast.info("لا يوجد سجل محفوظ للمطالعة"); } },
      tools: { supported: true as const, allowed: true, stateEnabled: hasSaved, disabledReason: "احفظ المستند أولًا" },
      send: { supported: false as const, disabledReason: "الإرسال غير متاح في هذه الشاشة" },
      print: {
        supported: true as const,
        allowed: true,
        stateEnabled: hasSaved,
        disabledReason: "احفظ المستند أولًا للطباعة",
        onClick: () => {
          const s = _tbRef.current;
          if (!s.canUseSellerIdentityForPrint) { toast.error(s.sellerSnapshotWarning); return; }
          s.setShowPrintModal(true);
        },
      },
      exit: { supported: true as const, allowed: true, stateEnabled: true, onClick: () => requestExitRef.current() },
    }) as unknown as ToolbarActionMap;
  }, [erpMode, isSaving, savedInvoiceId, isPosted, isPrintEnabled, config, navHasRecord, navHasPrevious, navHasNext, navHandlers]);
  const { label: holdLabel, ask: askHold, dialog: holdDialog } = usePostingHold(config.canPost !== false && savedInvoiceId !== null && documentStatus !== "draft" ? { table: config.docCategory === "purchase" ? "purchase" : "sale", id: savedInvoiceId, number: invoiceNumber } : null, isPosted);
  // ── «أدوات»: the lines to an Excel file, and a new document's lines from one ──
  const exportLines = useCallback(() => {
    const used = lines.filter(line => line.productId || line.productName.trim());
    if (!used.length) { toast.warning("لا توجد سطور لتصديرها"); return; }
    exportLinesToExcel(`${config.pageTitle} ${invoiceNumber || "جديد"}`, ITEM_COLUMNS, used.map(line => ({
      code: line.productCode, name: line.productName, unit: line.unit, quantity: line.quantity, price: line.unitPrice, discount: line.discountPct,
    })));
  }, [lines, config.pageTitle, invoiceNumber]);
  const importLines = useCallback(async (given?: File) => {
    if (savedInvoiceId !== null) { toast.warning("الاستيراد يملأ مستندًا جديدًا: اضغط «جديد» أولًا"); return; }
    const file = given ?? await pickLinesFile();
    if (!file) return;
    let rows: Array<Record<string, string>>;
    try { rows = await readLinesFile(file, ITEM_COLUMNS); } catch { toast.error("تعذّر قراءة الملف", { description: "استخدم ملف Excel أو CSV" }); return; }
    const found: Array<{ row: Record<string, string>; item: any }> = []; const missing: string[] = [];
    for (const row of rows) {
      const item = findSheetItem(offered as any[], row);
      if (item && !item.stopped) found.push({ row, item }); else missing.push(row.code || row.name || "؟");
    }
    if (!found.length) { toast.error("لم يُعثر في الملف على صنف معروف", { description: "يُعرف الصنف بعمود «كود الصنف» أو «اسم الصنف»" }); return; }
    // Each line as if its item were chosen by hand (unit, tax, price), then the file's quantity, price and discount.
    setLines(found.map(() => EMPTY_LINE()));
    found.forEach(({ row, item }, index) => {
      chooseItem(index, item);
      const quantity = sheetNumber(row.quantity); if (quantity !== null) updateLine(index, "quantity", String(quantity));
      const price = sheetNumber(row.price); if (price !== null) updateLine(index, "unitPrice", String(price));
      const discount = sheetNumber(row.discount); if (discount !== null) updateLine(index, "discountPct", String(discount));
    });
    toast.success(`تم استيراد ${found.length} سطر`, { description: missing.length ? `أصناف غير موجودة: ${missing.slice(0, 8).join("، ")}${missing.length > 8 ? "…" : ""}` : undefined });
  }, [savedInvoiceId, offered, chooseItem, updateLine]);

  // Once the items are in, the file picked from the list fills the lines.
  const importedRef = useRef<File | null>(null);
  useEffect(() => {
    if (!importFile || importedRef.current === importFile || !productsQuery.data) return;
    importedRef.current = importFile;
    void importLines(importFile);
  }, [importFile, productsQuery.data, importLines]);

  const toolbarTools = useMemo(() => {
    const canPost = config.canPost !== false;
    const hasSaved = savedInvoiceId !== null;
    return [
      ...(movesStock ? [{ id: "stock-voucher", label: config.invoiceType === "return" ? "سند صرف مخزني" : "سند توريد مخزني", enabled: stockByVoucher && hasSaved,
        disabledReason: !stockByVoucher ? "دفتر المستند يخصم المخزون عند ترحيل المستند نفسه" : "احفظ المستند أولًا", onClick: () => setVoucherFrom(true) }] : []),
      { id: "post", label: "ترحيل المستند", enabled: canPost && hasSaved && !isPosted, disabledReason: !canPost ? "الترحيل غير متاح لهذا النوع" : !hasSaved ? "احفظ المستند أولًا" : isPosted ? "المستند مرحّل بالفعل" : undefined, onClick: () => { if (!_tbRef.current.savedInvoiceId) { toast.warning("يجب حفظ المستند أولاً"); return; } _tbRef.current.setShowPostingPreview(true); } },
      { id: "suspend", label: holdLabel, enabled: canPost && hasSaved && !isPosted && documentStatus !== "draft", disabledReason: !canPost ? "الترحيل غير متاح لهذا النوع" : !hasSaved ? "احفظ المستند أولًا" : isPosted ? "المستند مرحّل بالفعل" : "المسودة لا تُرحَّل", onClick: askHold },
      { id: "related", label: "مستندات مرتبطة", separatorBefore: true as const, enabled: hasSaved, disabledReason: "احفظ المستند أولًا", badge: savedInvoiceId === null ? undefined : <RelatedCount doc={{ kind: config.docCategory, id: savedInvoiceId }} />, onClick: () => setShowRelated(true) },
      { id: "unpost", label: "فك الترحيل", enabled: canPost && hasSaved && isPosted && !activeUnpost.isPending, disabledReason: !canPost ? "الترحيل غير متاح لهذا النوع" : !isPosted ? "المستند ليس مرحّلًا" : undefined,
        onClick: () => { if (savedInvoiceId !== null && window.confirm("فك ترحيل المستند؟ تُحذف قيوده وحركة مخزونه المرحّلة، ويعود غير مرحّل.")) activeUnpost.mutate({ invoiceId: savedInvoiceId, reason: "من شاشة المستند" }); } },
      { id: "import-lines", label: "استيراد السطور من ملف Excel", separatorBefore: true as const, enabled: savedInvoiceId === null, disabledReason: "الاستيراد يملأ مستندًا جديدًا", onClick: () => { void importLines(); } },
      { id: "export-lines", label: "تصدير السطور إلى ملف Excel", enabled: true, onClick: exportLines },
      { id: "activity", label: "نشاط المستخدمين", separatorBefore: true as const, enabled: false, disabledReason: "قريباً" },
      { id: "attachments", label: "إرفاق المستندات", enabled: false, disabledReason: "قريباً" },
    ];
  }, [config, savedInvoiceId, isPosted, documentStatus, holdLabel, importLines, exportLines, activeUnpost, movesStock, stockByVoucher]);
  useToolbarActions(toolbarActions, toolbarTools);

  // ─── Render ────────────────────────────────────────────────────────────────
  return (
    <div
      ref={pageRootRef}
      className={`${styles.screenContainer} doc-quiet-hints flex flex-col h-full text-[#2d241e] select-none ${modern ? "purchase-invoice-page" : ""}`}
      style={{ fontFamily: "'Cairo', Tahoma, Arial, sans-serif", fontSize: "12px", background: modern ? "var(--tone-F7F2E9)" : "var(--background)" }}
      dir="rtl"
    >
      {titleCenter && standingOn && createPortal((() => {
        const two = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        if (standingOn === "supplier") {
          if (!selectedSupplier) return null;
          if (supplierBalance === null) return null;
          const balance = supplierBalance;
          return <span className="doc-title-info" role="status">رصيد المورد <b>{selectedSupplier.name}</b> حتى اليوم: <b dir="ltr">{two(balance)}</b> {money.name}</span>;
        }
        const line = lines[selectedLineIdx];
        if (!line?.productId) return null;
        const row = (stockQuery.data ?? []).find((s: any) => s.productId === line.productId);
        const quantity = Number(row?.totalQuantity ?? 0);
        return <span className="doc-title-info" role="status"><b>{line.productName}</b> — الكمية بالفرع{warehouseDisplayName ? ` (${warehouseDisplayName})` : ""}: <b dir="ltr">{quantity.toLocaleString("en-US", { maximumFractionDigits: 3 })}</b> {line.unit}</span>;
      })(), titleCenter)}
      {titleSlot && createPortal((() => {
        const [text, tone] = savedInvoiceId === null ? ["جديدة", "new"]
          : documentStatus === "cancelled" ? ["ملغاة", "cancelled"]
          : isPosted ? ["مرحّلة", "posted"]
          : documentStatus === "draft" ? ["مسودة", "draft"]
          // A document that is never posted (an order, a quotation) is saved, not «not posted».
          : config.canPost === false ? ["محفوظ", "saved"]
          : ["غير مرحّلة", "saved"];
        return <span className={`purchase-status purchase-status-${tone}`} role="status" aria-label={`حالة الفاتورة: ${text}`}>{text}</span>;
      })(), titleSlot)}
      {slowNavLoad && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-white/85 backdrop-blur-[1px]">
          <div className="rounded-md border border-slate-200 bg-white px-5 py-3 text-[12px] text-slate-500 shadow-sm">
            جاري تحميل المستند…
          </div>
        </div>
      )}
      <OwnershipBar table={config.docCategory === "purchase" ? "purchase" : "sale"} id={navInvoiceId ?? savedInvoiceId} className="mx-2 mt-1" />
      {/* ── Unsaved Changes Guard ──────────────────────────────────────────────── */}
      <UnsavedChangesDialog
        open={showUnsaved}
        isSaving={isSaving}
        onSave={() => {
          pendingNavRef.current = pendingNav;
          setShowUnsaved(false);
          setPendingNav(null);
          handleSave();
        }}
        onDiscard={() => {
          setShowUnsaved(false);
          pendingNav?.();
          setPendingNav(null);
        }}
        onCancel={() => { setShowUnsaved(false); setPendingNav(null); }}
      />

      {/* ── حوار التنقل عند وجود تعديلات غير محفوظة ── */}
      <UnsavedChangesDialog
        open={navShowUnsavedDialog}
        onSave={navUnsavedDialogActions.onSave}
        onDiscard={navUnsavedDialogActions.onDiscard}
        onCancel={navUnsavedDialogActions.onCancel}
        isSaving={navIsSavingDraft}
      />

      <div className={modern ? "purchase-body" : "contents"}>
      {/* ── Header Form ───────────────────────────────────────────────────── */}
      <div
        className={modern ? "purchase-invoice-header" : "border-b px-3 pt-2 pb-1.5"}
        style={{
          background: modern ? "var(--tone-FBF8F3)" : "#fff",
          borderColor: modern ? "var(--tone-D8C7B5)" : "#b0a89a",
          boxShadow: "0 1px 2px rgba(0,0,0,0.06)",
        }}
      >

        {modern ? (
          <div
            className="purchase-header-columns"
            style={{ direction: "rtl" }}
            data-testid="purchase-invoice-three-column-header"
          >
            {/* العمود الأول من اليمين: بيانات المستند */}
            <div className="purchase-header-column">
              <PurchaseField label="الفرع">
                <div
                  ref={purchaseBranchMenuRef}
                  className="relative w-full"
                  onContextMenu={event => {
                    event.preventDefault();
                    openPurchaseBranchMenu();
                  }}
                >
                  {purchaseBranchEditMode ? (
                    <input
                      ref={purchaseBranchInputRef}
                      value={purchaseBranchEditText}
                      onChange={event => setPurchaseBranchEditText(event.target.value)}
                      onBlur={commitPurchaseBranchEdit}
                      onKeyDown={event => {
                        if (event.key === "Enter") commitPurchaseBranchEdit();
                        if (event.key === "Escape") setPurchaseBranchEditMode(false);
                      }}
                      className="classic-input w-full font-bold"
                      style={{ borderColor: "#c8ad93", color: "#4b3424", background: "var(--tone-FFFDF8)" }}
                    />
                  ) : (
                    <button
                      type="button"
                      className="classic-input w-full cursor-pointer text-right font-bold"
                      style={{ borderColor: "#c8ad93", color: "#4b3424", background: "var(--tone-FFFDF8)" }}
                      onClick={togglePurchaseBranchMenu}
                      onDoubleClick={startPurchaseBranchEdit}
                      onContextMenu={event => {
                        event.preventDefault();
                        openPurchaseBranchMenu();
                      }}
                      aria-haspopup="listbox"
                      aria-expanded={purchaseBranchMenuOpen}
                      title="اضغط لعرض الفروع، انقر مرتين للتعديل"
                    >
                      {selectedPurchaseBranchLabel || (
                        branchesQuery.isLoading || warehousesQuery.isLoading || journalsQuery.isLoading
                          ? "جاري تحميل الفروع..."
                          : branchesQuery.error || warehousesQuery.error || journalsQuery.error
                            ? "تعذّر تحميل الفروع"
                            : <span className="purchase-empty-hint">بدون اختيار</span>
                      )}
                    </button>
                  )}
                  {purchaseBranchMenuOpen && !purchaseBranchEditMode && (
                    <div
                      className="absolute right-0 z-50 mt-0 max-h-52 w-full overflow-y-auto rounded border border-[#c8ad93] bg-[var(--tone-FFFDF8)] shadow-lg"
                      role="listbox"
                    >
                      <button
                        type="button"
                        className="block w-full px-2 py-1 text-right text-sm hover:bg-[var(--tone-EADBC9)]"
                        onClick={() => handlePurchaseBranchSelect("")}
                      >
                        بدون اختيار
                      </button>
                      {purchaseBranchOptions.map(option => (
                        <button
                          key={option.value}
                          type="button"
                          className={`block w-full px-2 py-1 text-right text-sm hover:bg-[var(--tone-EADBC9)] ${
                            option.value === selectedPurchaseBranchValue ? "bg-[#d9e9fa]" : ""
                          }`}
                          onClick={() => handlePurchaseBranchSelect(option.value)}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </PurchaseField>
              <PurchaseField label="رقم المستند">
                <input
                  value={branchId || journalId || savedInvoiceId ? invoiceNumber : ""}
                  readOnly
                  placeholder="يظهر بعد اختيار الفرع"
                  className="classic-input w-full text-center font-bold"
                  style={{ borderColor: "#c8ad93", background: "var(--tone-F8F1E8)", color: "#4b3424" }}
                />
              </PurchaseField>
              <PurchaseField label="المخزن">
                <input
                  value={branchId || journalId || savedInvoiceId ? warehouseDisplayName : ""}
                  readOnly
                  placeholder="يحدد تلقائيًا من الفرع"
                  className="classic-input w-full"
                  style={{ borderColor: "#c8ad93", background: "var(--tone-F8F1E8)", color: "#4b3424" }}
                />
              </PurchaseField>
              <PurchaseField label="تاريخ التحرير">
                <DateSegmentInput value={invoiceDate} onChange={setInvoiceDate} standalone className="classic-input w-full" />
              </PurchaseField>
              <PurchaseField label="تاريخ الاستحقاق">
                <DateSegmentInput value={dueDate || invoiceDate} onChange={setDueDate} standalone className="classic-input w-full" />
              </PurchaseField>
            </div>

            {/* العمود الأوسط: المورد وبياناته */}
            <div className="purchase-header-column">
              <PurchaseField label={config.docCategory === "purchase" ? "اسم المورد" : `اسم ${config.partyLabel}`}>
                <div className="relative flex w-full gap-1" onFocusCapture={() => setStandingOn("supplier")} onMouseDownCapture={() => setStandingOn("supplier")} onBlurCapture={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setStandingOn(null); }}>
                  <div className="relative min-w-0 flex-1">
                    <button
                      type="button"
                      className="classic-input w-full cursor-pointer text-right font-bold"
                      style={{ borderColor: "#c8ad93", color: "#4b3424", background: "var(--tone-FFFDF8)" }}
                      onClick={() => setSupplierPickerOpen(open => !open)}
                      data-focused-entity-type={selectedSupplier ? (config.docCategory === "purchase" ? "supplier" : "customer") : undefined}
                      data-focused-entity-id={selectedSupplier ? String(selectedSupplier.id) : undefined}
                      onContextMenu={event => { event.preventDefault(); setSupplierPickerOpen(true); }}
                      onDoubleClick={() => { setSupplierSearch(selectedSupplier?.name ?? ""); setSupplierPickerOpen(true); }}
                      title="اضغط لعرض الموردين، كليك يمين لفتح القائمة، ودبل كليك للبحث"
                    >
                      {selectedSupplier?.name || partyName || <span className="purchase-empty-hint">بدون اختيار</span>}
                    </button>
                    {supplierPickerOpen && (
                      <div className="absolute right-0 z-50 mt-0 w-full overflow-hidden rounded border border-[#c8ad93] bg-[var(--tone-FFFDF8)] shadow-lg">
                        <div className="border-b border-[var(--tone-DECDBB)] p-1">
                          <input
                            autoFocus
                            value={supplierSearch}
                            onChange={event => setSupplierSearch(event.target.value)}
                            onKeyDown={event => {
                              if (event.key === "Escape") setSupplierPickerOpen(false);
                            }}
                            placeholder="ابحث باسم المورد أو الكود..."
                            className="classic-input w-full text-right text-xs"
                          />
                        </div>
                        <div className="max-h-48 overflow-y-auto">
                          <button type="button" className="block w-full px-2 py-1 text-right text-sm hover:bg-[var(--tone-EADBC9)]" onClick={() => selectSupplier("")}>
                            بدون اختيار
                          </button>
                          {filteredSuppliers.map((supplier: any) => (
                            <button
                              type="button"
                              key={supplier.id}
                              className={`block w-full px-2 py-1 text-right text-sm hover:bg-[var(--tone-EADBC9)] ${supplier.id === partyId ? "bg-[#d9e9fa]" : ""}`}
                              onClick={() => selectSupplier(String(supplier.id))}
                            >
                              <span className="block">{supplier.name}</span>
                              {(supplier.code || supplier.phone) && <span className="block text-[10px] text-gray-500">{supplier.code || supplier.phone}</span>}
                            </button>
                          ))}
                          {filteredSuppliers.length === 0 && <div className="px-2 py-2 text-center text-xs text-gray-500">لا يوجد {config.docCategory === "purchase" ? "مورد" : config.partyLabel.replace(/^ال/, "")} مطابق</div>}
                        </div>
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    className="shrink-0 rounded border border-[#8a5a2b] bg-[#8a5a2b] px-2 text-sm font-bold text-white hover:bg-[#70471f]"
                    onClick={() => { setShowAddSupplier(true); setSupplierPickerOpen(false); }}
                    title="إضافة مورد جديد"
                    hidden={config.docCategory !== "purchase"}
                  >+</button>
                </div>
              </PurchaseField>
              {selectedSupplier && (
                <div className="purchase-supplier-facts">
                  <span>الرقم الضريبي: <b dir="ltr">{(selectedSupplier as any).taxNumber || "—"}</b></span>
                  <span>الرصيد حتى اليوم: <b dir="ltr">{supplierBalance === null ? "…" : supplierBalance.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b></span>
                </div>
              )}
              {config.docCategory === "purchase" && <PurchaseField label="رقم فاتورة المورد">
                <input value={supplierInvoiceNumber} onChange={e => setSupplierInvoiceNumber(e.target.value)} className="classic-input w-full" />
              </PurchaseField>}
              <PurchaseField label="ملاحظة" alignStart>
                <textarea value={notes} onChange={e => setNotes(e.target.value)} className="classic-input w-full resize-none" style={{ height: 62 }} />
              </PurchaseField>
            </div>

            {/* العمود الثالث من اليمين: المرجع والعملة والضريبة */}
            <div className="purchase-header-column">
              {/* «بناءً على»: what the invoice comes from (a purchase order, a quote), and below it that document's number. */}
              {config.docCategory !== "purchase" ? (<>
                <PurchaseField label="بناءً على">
                  <select value={basedOnType} aria-label="بناءً على" disabled={!config.basedOnOptions?.length}
                    onChange={e => { setBasedOnType(e.target.value); setBasedOnNum(""); setBasedOnTrigger(""); }} className="classic-input w-full text-right">
                    <option value="">بدون</option>
                    {(config.basedOnOptions ?? []).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </PurchaseField>
                <PurchaseField label="رقم المستند">
                  <div className="relative w-full">
                    <input value={basedOnNum} aria-label="رقم المستند المبني عليه" onChange={e => setBasedOnNum(e.target.value)}
                      onBlur={() => { if (basedOnType && basedOnNum.trim()) setBasedOnTrigger(basedOnNum.trim()); }}
                      onKeyDown={e => { if (e.key === "Enter" && basedOnType && basedOnNum.trim()) { e.preventDefault(); setBasedOnTrigger(basedOnNum.trim()); } }}
                      placeholder={basedOnType ? "اكتب رقم المستند واضغط Enter" : "اختر النوع أولًا"} disabled={!basedOnType} className="classic-input w-full" />
                    {basedOnQuery.isFetching && <span className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] text-blue-500">⏳</span>}
                    {basedOnTrigger && !basedOnQuery.isFetching && basedOnQuery.data === null && <span className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] text-red-500" title="لا يوجد مستند بهذا الرقم">✗</span>}
                    {basedOnTrigger && !basedOnQuery.isFetching && basedOnQuery.data && <span className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] text-green-600">✓</span>}
                  </div>
                </PurchaseField>
              </>) : (<>
              <PurchaseField label="بناءً على">
                <select value={basedOnType} aria-label="بناءً على" onChange={e => { setBasedOnType(e.target.value); if (!e.target.value) setBasedOnNum(""); }} className={`classic-input w-full text-right ${basedOnType ? "" : "purchase-empty-select"}`}>
                  <option value="">بدون</option>
                  {(config.basedOnOptions?.length ? config.basedOnOptions : [
                    { value: "purchase_order", label: "أمر شراء" }, { value: "purchase_quote", label: "عرض سعر مشتريات" },
                    { value: "purchase_invoice", label: "فاتورة مشتريات" }, { value: "purchase_return", label: "مردود مشتريات" },
                    { value: "sales_invoice", label: "فاتورة مبيعات" }, { value: "sales_order", label: "أمر بيع" }, { value: "sales_return", label: "مردود مبيعات" },
                    { value: "stock_transfer", label: "سند تحويل مخزني" }, { value: "stock_receipt", label: "سند توريد (إضافة)" }, { value: "stock_issue", label: "سند صرف مخزني" },
                    { value: "production_order", label: "أمر تصنيع" }, { value: "other", label: "مستند آخر" },
                  ])
                    .map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </PurchaseField>
              <PurchaseField label="رقم المستند">
                <input value={basedOnNum} list={basedOnKind ? "based-on-docs" : undefined} disabled={!basedOnType} aria-label="رقم المستند المبني عليه"
                  onChange={e => { setBasedOnNum(e.target.value); void fillFromBasedOn(e.target.value); }}
                  onKeyDown={e => { if (e.key === "Enter" && basedOnKind) { e.preventDefault(); basedOnFilled.current = ""; void fillFromBasedOn(basedOnNum, true); } }}
                  className="classic-input w-full" placeholder={basedOnKind ? "اكتب الرقم أو الصقه أو اختر من القائمة" : basedOnType ? "اكتب رقم المستند" : "اختر «بناءً على» أولًا"} />
                {basedOnKind && <datalist id="based-on-docs">
                  {basedOnDocs.slice(0, 300).map(d => <option key={d.id} value={d.invoiceNumber}>{[d.supplierName, Number(d.total ?? 0).toFixed(2)].filter(Boolean).join(" — ")}</option>)}
                </datalist>}
              </PurchaseField>
              </>)}
              <PurchaseField label="العملة">
                <ContextSelectInput
                  value={currency}
                  onChange={code => money.choose(code)}
                  options={money.choices}
                  placeholder="بدون اختيار"
                  className="classic-input w-full text-right"
                />
              </PurchaseField>
              {(docTypesQuery.data ?? []).length > 0 && <PurchaseField label="نوع السند">
                {(() => {
                  const allDocTypes = docTypesQuery.data ?? [];
                  const filteredDocTypes = journalId ? allDocTypes.filter((dt: any) => dt.journal === String(journalId)) : allDocTypes;
                  return (
                    <ContextSelectInput
                      value={docTypeId}
                      onChange={handleDocTypeSelect}
                      options={[
                        { value: "", label: "بدون اختيار" },
                        ...filteredDocTypes.map((dt: any) => ({
                          value: String(dt.id),
                          label: dt.codeAr ? `${dt.codeAr} — ${dt.nameAr}` : dt.nameAr,
                        })),
                      ]}
                      placeholder="بدون اختيار"
                      className="classic-input w-full text-right"
                    />
                  );
                })()}
              </PurchaseField>}
            </div>
          </div>
        ) : (
        <>
        {/* Row 1: رقم المستند + 5-col grid */}
        <div className="flex items-start gap-2 mb-1.5">

          {/* ─ رقم المستند مع منتقي الدفتر ─ */}
          {(() => {
            const journals = journalsQuery.data ?? [];
            const selected = journals.find((j: any) => j.id === journalId);
            const previewNum = (j: any): string => {
              const seq = (j.currentSeq ?? 0) === 0 ? (j.firstNumber ?? 1) : (j.currentSeq ?? 0) + (j.increment ?? 1);
              const padded = String(seq).padStart(j.numDigits ?? 6, "0");
              const year = j.includeYear ? `-${new Date().getFullYear()}` : "";
              return `${j.numberPrefix}${year}-${padded}`;
            };
            return (
              <div className="flex flex-col gap-0.5 flex-shrink-0 relative" style={{ minWidth: 176 }}>
                <div className="flex items-center gap-1">
                  <label className="text-[10px] font-bold text-[#406B93] uppercase tracking-wide">رقم المستند</label>
                  {selected && (
                    <span className="text-[9px] px-1 py-0 rounded font-medium cursor-pointer"
                      style={{ background: "#dbeafe", color: "#1d4ed8", lineHeight: "14px" }}
                      onClick={() => setJournalId(null)} title="إلغاء الدفتر">
                      {selected.name} ✕
                    </span>
                  )}
                </div>
                <div className="flex items-stretch">
                  <input
                     value={invoiceNumber}
                     onChange={e => setInvoiceNumber(e.target.value)}
                    onContextMenu={e => { e.preventDefault(); setJournalOpen(o => !o); }}
                    onKeyDown={e => { if (e.key === "F4" || (e.key === "ArrowDown" && e.altKey)) { e.preventDefault(); setJournalOpen(o => !o); } }}
                    className="classic-input text-center font-bold"
                    style={{
                      width: 148, background: selected ? "#eff6ff" : "#FFFDE7",
                      borderColor: selected ? "#3b82f6" : "#F59E0B",
                      borderRadius: "4px 0 0 4px", borderLeft: "none",
                      color: "#1a1a1a", fontSize: "13px", fontWeight: 700,
                    }} title="كليك يمين أو F4 لاختيار الدفتر" />
                  <button onClick={() => setJournalOpen(o => !o)}
                    className="flex items-center justify-center transition-colors"
                    style={{
                      width: 22, borderRadius: "0 4px 4px 0",
                      background: selected ? "#3b82f6" : "#F59E0B",
                      border: `1px solid ${selected ? "#2563eb" : "#d97706"}`,
                      color: "white", fontSize: "9px",
                    }} title="اختيار الدفتر">▼</button>
                </div>
                {journalOpen && (
                  <>
                    <div className="fixed inset-0 z-[9998]" onClick={() => setJournalOpen(false)} />
                    <div className="absolute top-full right-0 z-[9999] mt-1 bg-white rounded-lg overflow-hidden"
                      style={{ minWidth: 320, boxShadow: "0 8px 32px rgba(0,0,0,0.18), 0 2px 8px rgba(0,0,0,0.10)", border: "1px solid #e2e8f0" }} dir="rtl">
                      <div className="flex items-center justify-between px-3 py-2" style={{ background: "#1e40af" }}>
                        <div className="flex items-center gap-2">
                          <span className="text-white text-[11px] font-bold">{config.journalDropdownTitle}</span>
                          {journals.length > 0 && (
                            <span className="text-[9px] px-1.5 rounded-full font-medium" style={{ background: "rgba(255,255,255,0.2)", color: "white" }}>{journals.length}</span>
                          )}
                        </div>
                        <button onClick={() => setJournalOpen(false)} style={{ color: "rgba(255,255,255,0.7)", fontSize: "11px" }}>✕</button>
                      </div>
                      {journals.length === 0 ? (
                        <div className="px-4 py-5 text-center">
                          <div className="text-[20px] mb-1">📒</div>
                          <div className="text-[11px] text-slate-500 font-medium">لا توجد دفاتر مُعرَّفة</div>
                          <div className="text-[10px] text-slate-400 mt-0.5">أضف دفاتر من إعدادات المستندات</div>
                        </div>
                      ) : (
                        <div className="overflow-y-auto" style={{ maxHeight: 240 }}>
                          {journals.map((j: any, idx: number) => {
                            const isSel = j.id === journalId;
                            return (
                              <button key={j.id} onClick={() => handleJournalSelect(j.id)}
                                className="w-full flex items-center text-right transition-colors"
                                style={{ background: isSel ? "#eff6ff" : idx % 2 === 0 ? "#fafafa" : "white", borderBottom: "1px solid #f1f5f9", padding: "6px 12px" }}>
                                <span style={{ width: 16, color: isSel ? "#3b82f6" : "transparent", fontSize: "11px", flexShrink: 0 }}>✓</span>
                                <div className="flex-1 min-w-0 mx-2">
                                  <div className="text-[12px] font-semibold truncate" style={{ color: isSel ? "#1d4ed8" : "#1e293b" }}>
                                    {config.pageTitle} – {j.name}
                                  </div>
                                  {j.description && <div className="text-[10px] text-slate-400 truncate">{j.description}</div>}
                                </div>
                                <div className="shrink-0">
                                  <div className="font-mono text-[11px] font-bold px-2 py-0.5 rounded"
                                    style={{ background: "#f0fdf4", color: "#16a34a", border: "1px solid #bbf7d0" }}>
                                    {previewNum(j)}
                                  </div>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                      <div className="px-3 py-1.5 flex items-center justify-between" style={{ background: "#f8fafc", borderTop: "1px solid #e2e8f0" }}>
                        <span className="text-[9px] text-slate-400">كليك يمين أو F4 لفتح القائمة</span>
                        {journalId && (
                          <button onClick={() => { setJournalId(null); setJournalOpen(false); }} className="text-[9px] text-red-400 hover:text-red-600">
                            إلغاء اختيار الدفتر
                          </button>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>
            );
          })()}

          {/* ─ 5-col main fields ─ */}
          <div className={`${styles.formGrid5} gap-x-2 gap-y-1`}>
            <HF label={config.partyLabel}>
              <select value={partyId ?? ""} onChange={e => {
                const id = parseInt(e.target.value);
                setPartyId(isNaN(id) ? null : id);
                const p = (parties as any[]).find((x: any) => x.id === id);
                setPartyName(p?.name ?? "");
              }} className="classic-input w-full">
                <option value="">-- اختر {config.partyLabel} --</option>
                {(parties as any[]).map((p: any) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </HF>
            <HF label="تاريخ التحرير">
              <DateSegmentInput value={invoiceDate} onChange={setInvoiceDate} standalone className="classic-input w-full" />
            </HF>
            <HF label="تاريخ الاستحقاق">
              <DateSegmentInput value={dueDate} onChange={setDueDate} standalone className="classic-input w-full" />
            </HF>
            <HF label="المخزن">
              {(() => {
                const lockedWh = journalWarehouseId ?? docTypeWarehouseId;
                const whFromList = warehousesQuery.data?.find(w => w.id === (lockedWh ?? warehouseId));
                const whName = whFromList?.name ?? warehouseDisplayName ?? "";
                return (
                  <select value={warehouseId ?? ""}
                    onChange={e => !lockedWh && setWarehouseId(parseInt(e.target.value) || null)}
                     className="classic-input w-full" disabled={!!lockedWh}
                    title={lockedWh ? `المخزن: ${whName}` : undefined}>
                    <option value="">-- اختر مخزن --</option>
                    {(lockedWh
                      ? warehousesQuery.data?.filter(w => w.id === lockedWh)
                      : warehousesQuery.data
                    )?.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                    {lockedWh && !whFromList && warehouseId && (
                      <option key={warehouseId} value={warehouseId}>{whName}</option>
                    )}
                  </select>
                );
              })()}
            </HF>
            <HF label="البائع / المندوب">
              <input value={salesperson} onChange={e => setSalesperson(e.target.value)} className="classic-input w-full" />
            </HF>
          </div>
        </div>

        {/* Row 2 */}
        <div className={`${styles.formGrid6} gap-x-2 gap-y-1`}>

          {/* نوع السند */}
          <HF label={(docTypesQuery.data ?? []).length || !isPaid ? "نوع السند" : "السداد"}>
            {(() => {
              const allDocTypes = docTypesQuery.data ?? [];
              const filteredDocTypes = journalId ? allDocTypes.filter((dt: any) => dt.journal === String(journalId)) : allDocTypes;
              const selectedDT = docTypeId ? allDocTypes.find((dt: any) => String(dt.id) === docTypeId) : null;
              if (allDocTypes.length > 0) {
                return (
                  <div className="relative w-full">
                    {selectedDT && (
                      <div className="absolute inset-0 flex items-center px-2 pointer-events-none z-10">
                        <span className="font-bold text-blue-800 text-[12px] truncate">{selectedDT.codeAr || selectedDT.nameAr}</span>
                      </div>
                    )}
                    <select value={docTypeId} onChange={e => handleDocTypeSelect(e.target.value)}
                      className="classic-input w-full"
                      style={{ fontWeight: 600, color: selectedDT ? "transparent" : undefined }}>
                      <option value="">— اختر نوع السند —</option>
                      {filteredDocTypes.map((dt: any) => (
                        <option key={dt.id} value={String(dt.id)}>
                          {dt.codeAr ? `${dt.codeAr} — ${dt.nameAr}` : dt.nameAr}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              }
              if (isPaid) return paidHow;
              return (
                <select value={paymentType} onChange={e => { setPaymentType(e.target.value as PaymentType); setPaidAmountOverride(""); }}
                  className="classic-input w-full"
                  style={{ background: paymentType === "cash" ? "#F0FDF4" : "#FFF7ED", borderColor: paymentType === "cash" ? "#16A34A" : "#D97706", fontWeight: 700, color: paymentType === "cash" ? "#15803D" : "#B45309" }}>
                  <option value="cash">نقدًا</option>
                  <option value="credit">آجل</option>
                </select>
              );
            })()}
          </HF>

          <HF label="العملة">
            <select
              value={currency}
              onChange={e => money.choose(e.target.value)}
              className="classic-input w-full"
              disabled={Boolean(sourceInvoice)}
              title={sourceInvoice ? "عملة الإشعار موروثة من الفاتورة الأصلية" : undefined}
            >
              {money.choices.map(c => <option key={c.value} value={c.value}>{c.label} ({c.value})</option>)}
            </select>
          </HF>

          <HF label="سعر الصرف">
            <input value={exchangeRate} disabled={!money.isForeign || Boolean(sourceInvoice)} aria-label="سعر الصرف"
                  title={money.isForeign ? `المعادل: ${fmt(netTotal * money.rate)} ${money.base}` : "العملة الأساسية"}
                  onChange={e => setExchangeRate(e.target.value)} className="classic-input w-full text-center" />
          </HF>

          {/* بناءً على (sales) | رقم فاتورة المورد (purchase) */}
          <HF label="بناءً على">
            {(config.basedOnOptions && config.basedOnOptions.length > 0) ? (
              <div className="flex gap-1 w-full">
                <select value={basedOnType}
                  onChange={e => { setBasedOnType(e.target.value); setBasedOnNum(""); setBasedOnTrigger(""); }}
                  className="classic-input" style={{ minWidth: 100, flex: "0 0 auto" }}>
                  <option value="">-- النوع --</option>
                  {config.basedOnOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
                <div className="relative flex-1">
                  <input value={basedOnNum} onChange={e => setBasedOnNum(e.target.value)}
                    onBlur={() => { if (basedOnType && basedOnNum.trim()) setBasedOnTrigger(basedOnNum.trim()); }}
                    onKeyDown={e => { if (e.key === "Enter" && basedOnType && basedOnNum.trim()) setBasedOnTrigger(basedOnNum.trim()); }}
                    placeholder={basedOnType ? "رقم المستند..." : ""} disabled={!basedOnType}
                    className="classic-input w-full" />
                  {basedOnQuery.isFetching && <span className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] text-blue-500">⏳</span>}
                  {basedOnTrigger && !basedOnQuery.isFetching && basedOnQuery.data === null && <span className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] text-red-500">✗</span>}
                  {basedOnTrigger && !basedOnQuery.isFetching && basedOnQuery.data && <span className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] text-green-600">✓</span>}
                </div>
              </div>
            ) : (
              <input disabled className="classic-input w-full" placeholder="—" />
            )}
          </HF>

          <HF label="ملحوظة">
            <input value={notes} onChange={e => setNotes(e.target.value)} className="classic-input w-full" />
          </HF>

          <div />
        </div>
        {sourceInvoice && (
          <div
            className="mt-2 rounded border border-blue-200 bg-blue-50 px-3 py-2 text-[11px] text-slate-700"
            dir="rtl"
            aria-label="بطاقة الفاتورة الأصلية"
          >
            <div className="mb-1.5 flex items-center justify-between">
              <strong className="text-blue-900">الفاتورة الأصلية — للقراءة فقط</strong>
              <span className="rounded bg-white px-2 py-0.5 font-semibold text-blue-800">
                {sourceInvoiceTypeLabel}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 md:grid-cols-4">
              <span><b>الرقم:</b> {sourceInvoice.number || "—"}</span>
              <span><b>التاريخ:</b> {sourceInvoiceDateLabel}</span>
              <span><b>العميل:</b> {sourceInvoice.customerName || "—"}</span>
              <span><b>العملة:</b> {sourceInvoice.currency || "SAR"}</span>
              <span><b>الحالة:</b> {sourceInvoice.status || "—"}</span>
              <span><b>الإجمالي:</b> {(sourceInvoice as { total?: string | number }).total || "0"}</span>
              <span><b>المخزن/الفرع:</b> {sourceInvoice.warehouseName || "—"}</span>
              <span><b>دفتر الفاتورة:</b> {sourceInvoice.journal?.name || sourceInvoice.journalId || "—"}</span>
              <span>
                <b>وحدة ZATCA:</b>{" "}
                {sourceInvoice.zatcaUnit
                  ? `${sourceInvoice.zatcaUnit.unitCode || ""}${sourceInvoice.zatcaUnit.unitName ? ` — ${sourceInvoice.zatcaUnit.unitName}` : ""}`
                  : "—"}
              </span>
              <span><b>حالة ZATCA:</b> {sourceInvoice.zatcaStatus || "not_submitted"}</span>
              <span className="col-span-2 break-all">
                <b>UUID:</b> {sourceInvoice.zatcaUuid || "غير مُرسل بعد"}
              </span>
            </div>
          </div>
        )}
        {config.docCategory === "sales" && savedInvoiceId && linkedDocuments && (
          <div className="mt-2 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-700" dir="rtl">
            <div className="mb-1.5 flex items-center justify-between">
              <strong className="text-slate-800">سلسلة المستندات المرتبطة</strong>
              <span className={`rounded px-2 py-0.5 font-semibold ${linkedDocuments.current?.isPosted ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>
                {linkedDocuments.current?.isPosted ? "مرحل" : "غير مرحل"}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {linkedDocuments.parent && (
                <button
                  type="button"
                  className="rounded border border-slate-300 bg-white px-2 py-1 hover:bg-slate-100"
                  onClick={() => navigation.requestRecordNavigation(linkedDocuments.parent.id)}
                >
                  الأصل: {linkedDocuments.parent.invoiceNumber}
                </button>
              )}
              {linkedDocuments.parent && <span className="text-slate-400">←</span>}
              <span className="rounded border border-blue-200 bg-blue-50 px-2 py-1 font-semibold">
                الحالي: {linkedDocuments.current?.invoiceNumber}
              </span>
              {(linkedDocuments.children ?? []).map((child: any) => (
                <React.Fragment key={child.id}>
                  <span className="text-slate-400">→</span>
                  <button
                    type="button"
                    className="rounded border border-slate-300 bg-white px-2 py-1 hover:bg-slate-100"
                    onClick={() => navigation.requestRecordNavigation(child.id)}
                  >
                    تابع: {child.invoiceNumber}
                  </button>
                </React.Fragment>
              ))}
            </div>
            <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
              <span><b>قيد المبيعات:</b> {linkedDocuments.accounting?.salesJournal?.entryNumber ?? "غير منشأ"}</span>
              <span><b>سند المخزون:</b> {linkedDocuments.stock?.voucherNumber ?? "غير منشأ"}</span>
              <span><b>قيد COGS:</b> {linkedDocuments.accounting?.cogsJournal?.entryNumber ?? "غير منشأ"}</span>
            </div>
          </div>
        )}
        </>
        )}
      </div>

      {/* The lines and the totals under them, beside the cards (purchases); as they were elsewhere. */}
      <div className={modern ? "purchase-main" : "contents"}>
      {/* ── Lines Table: room for five lines even with one (three on short screens, so the totals stay in view), as the journal entry ─────── */}
      <div className="flex-1 overflow-auto bg-white border-b border-[#b0a89a]" style={{ minHeight: "max(calc(var(--app-table-row-height, 34px) * 2.5 + 40px), min(calc(var(--app-table-row-height, 34px) * 5 + 40px), calc(100vh - 630px)))" }}>
        <table className="w-full border-collapse" style={{ fontSize: modern ? "13px" : "12px" }}>
          {/* Column widths — sourced centrally from INVOICE_TABLE_COLS via InvoiceTableColgroup */}
          <InvoiceTableColgroup hidden={gridCols.hidden} />
          <thead className="sticky top-0 z-10">
            <tr data-ui="grid-head" className={modern ? "purchase-grid-head" : undefined} style={modern
              // Purchases: the cards' own calm shade, as the stock vouchers' grid, not a dark bar.
              ? { background: "var(--tone-EDE7DF, #EDE7DF)", color: "#4b3424" }
              : { background: `linear-gradient(to bottom, ${themeColor}, #365E80)`, color: "#fff" }}>
               <th className="inv-th text-center">#</th>
              <th className="inv-th">الصنف</th>
              <th className="inv-th text-center">الكمية</th>
              {gridCols.shows("unit") && <th className="inv-th text-center">الوحدة</th>}
              {gridCols.shows("price") && <th className="inv-th text-center">السعر</th>}
              {gridCols.shows("disc-pct") && <th data-f="inv_discount" className="inv-th text-center">خصم%</th>}
              {gridCols.shows("disc-amt") && <th data-f="inv_discount" className="inv-th text-center">الخصم ﷼</th>}
              {gridCols.shows("tax-pct") && <th className="inv-th text-center">ض%</th>}
              <th className="inv-th text-center font-bold">الإجمالي</th>
              {config.docCategory === "purchase" && gridCols.shows("batch") && <th className="inv-th text-center">التشغيلة</th>}
              {config.docCategory === "purchase" && gridCols.shows("expiry") && <th className="inv-th text-center">تاريخ الصلاحية</th>}
              <th className="inv-th text-center"><GridColumnChooser layout={gridCols.layout} /></th>
            </tr>
          </thead>
          <tbody data-nav-internal="true" onFocusCapture={() => setStandingOn("line")} onMouseDownCapture={() => setStandingOn("line")} onBlurCapture={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setStandingOn(null); }}>
            {lines.map((line, rowIdx) => (
              <tr key={line.id}
                className={`${line.isFree ? "free-line " : ""}border-b border-[var(--tone-E8E4DC)] ${selectedLineIdx === rowIdx ? "bg-[#EEF4FA]" : rowIdx % 2 === 0 ? "bg-white" : "bg-[#FAFAF8]"}`}
                onClick={() => setSelectedLineIdx(rowIdx)}>
                <td className="inv-td text-center text-[#999] text-[11px]">{rowIdx + 1}</td>
                <td className="inv-td p-0">
                  <ProductLookupCell
                    value={line.productId ? productLabel({ code: line.productCode, name: line.productName }) : line.productCode}
                    placeholder=""
                    products={offered as unknown as ProductLookupOption[]}
                    inputRef={el => { if (el) cellRefs.current.set(`${rowIdx}-0`, el); else cellRefs.current.delete(`${rowIdx}-0`); }}
                    className="inv-cell inv-item-cell"
                    data-focused-entity-type={line.productId ? "product" : undefined}
                    data-focused-entity-id={line.productId ?? undefined}
                    onChange={value => {
                      // Typing searches anew: the line forgets its item until one is chosen.
                      setLines(prev => prev.map((item, index) => index === rowIdx
                        ? { ...item, productCode: value, productName: "", productId: undefined, unit: "", unitPrice: "", taxPct: "0", total: "0" }
                        : item));
                    }}
                    onSelect={product => { chooseItem(rowIdx, product as unknown as (typeof offered)[number]); requestAnimationFrame(() => cellRefs.current.get(`${rowIdx}-2`)?.focus()); }}
                    displayValue={productLabel}
                    onInvalid={() => { toast.error("الصنف غير موجود"); }}
                    onNavigate={event => handleCellKeyDown(event, rowIdx, 0)}
                  />
                </td>
                <td className="inv-td p-0">
                  <FmtNumberInput inputRef={el => { if (el) cellRefs.current.set(`${rowIdx}-2`, el); }} disabled={!line.productId} min={0} max={3}
                    value={line.quantity} onChange={e => updateLine(rowIdx, "quantity", e.target.value)}
                    onFocus={e => { setSelectedLineIdx(rowIdx); e.target.select(); }} onKeyDown={e => handleCellKeyDown(e, rowIdx, 2)}
                    className="inv-cell text-center" />
                </td>
                {gridCols.shows("unit") && (
                <td className="inv-td p-0">
                  <input ref={el => { if (el) cellRefs.current.set(`${rowIdx}-3`, el); else cellRefs.current.delete(`${rowIdx}-3`); }} disabled={!line.productId}
                    value={line.unit} onChange={e => updateLine(rowIdx, "unit", e.target.value)}
                    onFocus={() => setSelectedLineIdx(rowIdx)} onKeyDown={e => handleCellKeyDown(e, rowIdx, 3)}
                    className="inv-cell text-center" />
                </td>
                )}
                {gridCols.shows("price") && (
                <td className="inv-td p-0">
                  <FmtNumberInput inputRef={el => { if (el) cellRefs.current.set(`${rowIdx}-4`, el); else cellRefs.current.delete(`${rowIdx}-4`); }} disabled={!line.productId} min={2} max={4}
                    value={line.unitPrice} onChange={e => updateLine(rowIdx, "unitPrice", e.target.value)}
                    onFocus={e => { setSelectedLineIdx(rowIdx); e.target.select(); }} onKeyDown={e => handleCellKeyDown(e, rowIdx, 4)}
                    className="inv-cell text-center" />
                </td>
                )}
                {gridCols.shows("disc-pct") && (
                <td data-f="inv_discount" className="inv-td p-0">
                  <input ref={el => { if (el && !hides("inv_discount")) cellRefs.current.set(`${rowIdx}-5`, el); else cellRefs.current.delete(`${rowIdx}-5`); }} disabled={!line.productId} type="number"
                    value={line.discountPct} title={line.discountNames?.join(" + ") || undefined} onChange={e => updateLine(rowIdx, "discountPct", e.target.value)}
                    onFocus={e => { setSelectedLineIdx(rowIdx); e.target.select(); }} onKeyDown={e => handleCellKeyDown(e, rowIdx, 5)}
                    className="inv-cell text-center" min="0" max="100" />
                </td>
                )}
                {gridCols.shows("disc-amt") && (
                <td data-f="inv_discount" className="inv-td p-0">
                  <input ref={el => { if (el && !hides("inv_discount")) cellRefs.current.set(`${rowIdx}-6`, el); else cellRefs.current.delete(`${rowIdx}-6`); }} disabled={!line.productId} type="number"
                    value={line.discountAmt} onChange={e => updateLine(rowIdx, "discountAmt", e.target.value)}
                    onFocus={e => { setSelectedLineIdx(rowIdx); e.target.select(); }} onKeyDown={e => handleCellKeyDown(e, rowIdx, 6)}
                    className="inv-cell text-center" min="0" />
                </td>
                )}
                {gridCols.shows("tax-pct") && (
                <td className="inv-td p-0">
                  {/* 15, not 15.0000: the stored figure, centred in a narrow cell, showed only its tail.
                      Read-only: the tax is the item's tax definition's, and the server keeps that one. */}
                  <FmtNumberInput inputRef={el => { if (el) cellRefs.current.set(`${rowIdx}-7`, el); else cellRefs.current.delete(`${rowIdx}-7`); }} disabled={!line.productId} readOnly title="من تعريف ضريبة الصنف" min={0} max={2}
                    value={line.taxPct} onChange={e => updateLine(rowIdx, "taxPct", e.target.value)}
                    onFocus={e => { setSelectedLineIdx(rowIdx); e.target.select(); }} onKeyDown={e => handleCellKeyDown(e, rowIdx, 7)}
                    className="inv-cell text-center" />
                </td>
                )}
                <td className="inv-td text-center font-bold" style={{ color: "#003399", fontSize: "12px" }}>
                  {line.productId ? (parseFloat(line.total) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ""}
                </td>
                {config.docCategory === "purchase" && (
                  <>
                    {gridCols.shows("batch") && (
                    <td className="inv-td p-0">
                      <input
                        ref={el => { if (el) cellRefs.current.set(`${rowIdx}-8`, el); else cellRefs.current.delete(`${rowIdx}-8`); }} disabled={!line.productId}
                        value={line.batchNumber}
                        onChange={e => updateLine(rowIdx, "batchNumber", e.target.value)}
                        onFocus={() => setSelectedLineIdx(rowIdx)}
                        onKeyDown={e => handleCellKeyDown(e, rowIdx, 8)}
                        className="inv-cell text-center"
                      />
                    </td>
                    )}
                    {gridCols.shows("expiry") && (
                    <td className="inv-td p-0">
                      <input
                        ref={el => { if (el) cellRefs.current.set(`${rowIdx}-9`, el); else cellRefs.current.delete(`${rowIdx}-9`); }} disabled={!line.productId}
                        value={line.expiryDate}
                        onChange={e => updateLine(rowIdx, "expiryDate", e.target.value)}
                        onFocus={() => setSelectedLineIdx(rowIdx)}
                        onKeyDown={e => handleCellKeyDown(e, rowIdx, 9)}
                        className="inv-cell text-center"
                        maxLength={10}
                      />
                    </td>
                    )}
                  </>
                )}
                <td className="inv-td text-center">
                  <button onClick={() => deleteLine(rowIdx)} className="text-red-400 hover:text-red-600 transition-colors" title="حذف السطر (Ctrl+Del)">
                    <X className="w-3 h-3" />
                  </button>
                </td>
              </tr>
            ))}
            {/* Purchases: «＋» under the last line's number adds a line, by touch or mouse (Enter on the last line too). */}
            {/* «＋» under the last line's number adds a line in every document (touch or mouse; Enter on the last line too). */}
            {(
              <tr className="doc-add-row">
                <td className="inv-td text-center"><button type="button" onClick={addLine} title="إضافة سطر (أو Enter في آخر سطر)" aria-label="إضافة سطر" className="doc-add-line"><Plus className="h-4 w-4" /></button></td>
                <td className="inv-td" colSpan={30} />
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* ── Totals / payment summary ─────────────────────────────────────── */}
      {modern ? (
        <div className="purchase-sales-like-totals" dir="rtl">
          <div className="purchase-payment-box" aria-label="تفاصيل السداد">
            <div className="purchase-payment-title flex items-center justify-between gap-2">
              <span>تفاصيل السداد</span>
              {canChangePayment && <button type="button" className="purchase-payment-change" onClick={() => { setChangingPayment(true); setShowPayment(true); }}>تعديل السداد</button>}
            </div>
            {/* An order or a quotation is not paid: no method is shown for it (it showed «نقدي», the screen's default). */}
            {!isPaid ? <p className="purchase-payment-hint">{config.invoiceType === "quote" ? "عرض السعر" : "أمر الشراء"} لا يُسدَّد ولا يؤثر في المخزون أو الحسابات.</p>
              : !savedInvoiceId ? <p className="purchase-payment-hint">تُختار طريقة السداد عند الحفظ: نقدًا أو آجلًا أو بنكيًا، أو مقسّمة بينها.</p>
              : !paymentRows.length ? <p className="purchase-payment-hint">لا مبلغ على الفاتورة.</p>
              : <>
                {paymentRows.map(row => <div key={row.name} className="purchase-payment-row"><span>{row.name}</span><b dir="ltr">{row.amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b></div>)}
                <div className="purchase-payment-sum">
                  <span>المدفوع: <b dir="ltr">{paidAmount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b></span>
                  <span>المتبقي: <b dir="ltr" className={remainingAmount > 0 ? "purchase-negative" : undefined}>{remainingAmount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b></span>
                </div>
              </>}
          </div>
          <div className="purchase-total-group">
            {(() => {
              const used = lines.filter(line => line.productId || line.productName.trim());
              const money2 = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
              return <>
                <span>عدد الأصناف</span><strong>{used.length}</strong>
                <span>إجمالي الكمية</span><strong>{used.reduce((sum, line) => sum + (Number(line.quantity) || 0), 0).toLocaleString("en-US", { maximumFractionDigits: 3 })}</strong>
                <span>إجمالي قبل الخصم</span><strong>{money2(subtotal)}</strong>
                <span>إجمالي الخصم</span><strong className="purchase-negative">{money2(totalDiscount)}</strong>
                <span>إجمالي بعد الخصم</span><strong>{money2(subtotal - totalDiscount)}</strong>
                <span>إجمالي الضريبة</span><strong>{money2(totalTax)}</strong>
              </>;
            })()}
          </div>
          <div className="purchase-net-total">
            <span>صافي الفاتورة</span>
            <strong>{netTotal.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
            <small>{money.name}{money.isForeign && ` = ${fmt(netTotal * money.rate)} ${money.base}`}</small>
          </div>
        </div>
      ) : (
        <div style={{ background: "var(--tone-E8E4DC)", borderTop: "1px solid #b0a89a" }}>
          <div className="flex items-center gap-0 px-3 py-1.5">
            <div className="flex items-center gap-3 flex-1">
              <TF label="إجمالي" value={fmt(subtotal)} />
              <span className="text-[#aaa]">−</span>
              <TF label="الخصم" value={fmt(totalDiscount)} color="#C0392B" />
              <span className="text-[#aaa]">+</span>
              <TF label="الضريبة" value={fmt(totalTax)} />
            </div>
            <div style={{ width: 1, height: 28, background: "#b0a89a", margin: "0 12px" }} />
            <div className="flex items-center gap-3">
              <TF label="الصافي" value={fmt(netTotal)} highlight />
              {isPaid && !savedInvoiceId ? null : isPaid || paymentType === "cash" ? (
                <>
                  <TF label={isPaid ? "المدفوع" : "مدفوع نقداً"} value={fmt(paidAmount)} color="#16A34A" />
                  <TF label={isPaid ? "آجل" : "المتبقي"} value={fmt(remainingAmount)} />
                </>
              ) : (
                <>
                  <div className="flex items-center gap-1">
                    <span className="text-[11px] text-[#444] whitespace-nowrap">مدفوع:</span>
                    <input type="number" value={paidAmountOverride} onChange={e => setPaidAmountOverride(e.target.value)}
                      placeholder="0.000" className="classic-input text-center w-24"
                      style={{ background: "#FFF7ED", borderColor: "#D97706" }} min="0" />
                  </div>
                  <TF label="المتبقي" value={fmt(remainingAmount)} color={remainingAmount > 0 ? "#C0392B" : "#16A34A"} />
                </>
              )}
              <div style={{ width: 1, height: 28, background: "#b0a89a", margin: "0 4px" }} />
              <TF label="الإجمالي الكلي" value={fmt(netTotal)} highlight big />
            </div>
          </div>
        </div>
      )}
      </div>
      </div>

      {/* ── Styles ────────────────────────────────────────────────────────── */}
       <style>{`
           .classic-input {
            border: 1px solid #a0a0a0; padding: 5px 9px; height: var(--app-control-height); font-size: var(--app-font-size-field-value);
           font-family: var(--app-font-family); color: var(--app-text-primary); background: #fff; outline: none; border-radius: 1px;
        }
          .classic-input:focus { border: 2px solid ${modern ? "#8a5a2b" : "#406B93"}; background: ${modern ? "#fffdf8" : "#F0F6FF"}; box-shadow: 0 0 0 2px ${config.docCategory === "purchase" ? "rgba(138,90,43,0.2)" : "rgba(64,107,147,0.2)"}; }
         .classic-input::placeholder, .inv-cell::placeholder { color: ${modern ? "#766558" : "#888"}; opacity: 1; }
          .inv-th { border: 1px solid rgba(255,255,255,0.15); border-bottom: 2px solid rgba(0,0,0,0.15); padding: 7px 8px; text-align: right; font-weight: 700; font-size: var(--app-font-size-table-header); line-height: 18px; white-space: nowrap; font-family: var(--app-font-family); }
          .inv-td { border: 1px solid #e8e4dc; padding: 2px 4px; height: var(--app-table-row-height); vertical-align: middle; }
          .inv-cell { border: none; outline: none; padding: 5px 6px; height: var(--app-control-height); font-size: var(--app-font-size-table-cell); font-weight: 400; font-family: var(--app-font-family); color: var(--app-text-primary); background: transparent; width: 100%; }
          .inv-cell:focus { background: ${modern ? "#fffdf8" : "#FFFFF0"}; border: 2px solid ${modern ? "#8a5a2b" : "#406B93"}; box-shadow: inset 0 0 0 1px ${config.docCategory === "purchase" ? "rgba(138,90,43,0.15)" : "rgba(64,107,147,0.15)"}; }
        input[type=number]::-webkit-inner-spin-button, input[type=number]::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
      `}</style>

      {holdDialog}
      {showRelated && savedInvoiceId && <RelatedDocumentsWindow doc={{ kind: config.docCategory, id: savedInvoiceId }} title={invoiceNumber} onClose={() => setShowRelated(false)} />}

      {isPaid && (
        <PaymentModal
          open={showPayment}
          onClose={() => { setShowPayment(false); setChangingPayment(false); }}
          invoiceId={null}
          invoiceNumber={invoiceNumber}
          invoiceTotal={Math.round(netTotal * 100) / 100}
          currency={currency}
          party={config.docCategory === "purchase" ? "supplier" : "customer"}
          partyId={partyId}
          withGift={false}
          journalId={journalId}
          initialBreakdown={changingPayment ? payments : undefined}
          onSaveFirst={changingPayment ? changePayment : handleSave}
          onConfirmed={() => { setShowPayment(false); setChangingPayment(false); }}
        />
      )}

      {/* ── Posting Preview ───────────────────────────────────────────────── */}
      {voucherFrom && savedInvoiceId !== null && <VoucherFromDocumentDialog table="purchase" id={savedInvoiceId} onClose={() => setVoucherFrom(false)} />}
      {showPostingPreview && savedInvoiceId && (
        <PostingPreviewModal
          invoiceId={savedInvoiceId}
          docCategory={config.docCategory}
          onClose={() => setShowPostingPreview(false)}
          onConfirmPost={() => activePostMutation.mutate({ invoiceId: savedInvoiceId! })}
          isPosting={activePostMutation.isPending}
        />
      )}

      {/* ── نافذة إضافة مورد جديد: مثل نافذة العميل في فاتورة المبيعات ── */}
      {/* Drawn over the whole screen, as the customer's: inside the invoice window it was cut by the window's edges
          and took the invoice's own field style (taller, centred). */}
      {config.docCategory === "purchase" && showAddSupplier && createPortal(
        <>
          <div className="fixed inset-0 z-[10000]" style={{ background: "rgba(0,0,0,0.45)" }} onClick={() => setShowAddSupplier(false)} />
          <div role="dialog" aria-modal="true" aria-label="إضافة مورد جديد" dir="rtl" className="doc-quiet-hints fixed z-[10001] overflow-hidden rounded-lg bg-[#FBF9FB]"
            style={{ top: "50%", left: "50%", transform: "translate(-50%,-50%)", width: 380, boxShadow: "0 20px 60px rgba(0,0,0,0.3)", border: "1px solid #d1d5db" }}
            onKeyDown={e => { if (e.key === "Escape") setShowAddSupplier(false); }}>
            <div className="flex items-center justify-between px-4 py-2.5" style={{ background: "#F1F5F9", borderBottom: "1px solid #E2E8F0" }}>
              <span className="text-[13px] font-bold" style={{ color: "#1F2937" }}>إضافة مورد جديد</span>
              <button type="button" aria-label="إغلاق" onClick={() => setShowAddSupplier(false)} style={{ color: "#64748B", fontSize: 16, lineHeight: 1 }}>✕</button>
            </div>
            <div className="flex max-h-[70vh] flex-col gap-3 overflow-y-auto px-4 py-4">
              <div className="flex items-center gap-2 rounded px-3 py-2" style={{ background: "#F8FAFC", border: "1px solid #E2E8F0" }}>
                <span className="text-[11px] font-bold" style={{ color: "var(--primary)" }}>كود المورد:</span>
                <span className="mr-auto text-[10px] text-slate-500">(يُحدَّد تلقائياً من دفتر التكويد عند الحفظ)</span>
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-bold text-gray-600">نوع المورد</label>
                <div className="flex gap-2">
                  <button type="button" onClick={() => { setNewSupplierType("individual"); setNewSupplierOrg(NO_SUPPLIER_ORG); }} className="flex-1 min-h-[32px] rounded py-1.5 text-[12px] font-bold leading-5 transition-colors"
                    style={{ background: newSupplierType === "individual" ? "var(--primary)" : "#F3F4F6", color: newSupplierType === "individual" ? "white" : "#374151", border: `1px solid ${newSupplierType === "individual" ? "var(--primary)" : "#D1D5DB"}` }}>🧾 فرد</button>
                  <button type="button" onClick={() => setNewSupplierType("organization")} className="flex-1 min-h-[32px] rounded py-1.5 text-[12px] font-bold leading-5 transition-colors"
                    style={{ background: newSupplierType === "organization" ? "var(--primary)" : "#F3F4F6", color: newSupplierType === "organization" ? "white" : "#374151", border: `1px solid ${newSupplierType === "organization" ? "var(--primary)" : "#D1D5DB"}` }}>📋 مؤسسة (ضريبية)</button>
                </div>
              </div>
              <div className="flex flex-col gap-1"><label className="text-[11px] font-bold text-gray-600">{newSupplierType === "organization" ? "اسم المؤسسة" : "اسم المورد"} <span className="text-red-500">*</span></label>
                <input autoFocus value={newSupplierName} onChange={e => setNewSupplierName(e.target.value)} onKeyDown={e => { if (e.key === "Enter") void createSupplierFromInvoice(); }}
                  className="classic-input w-full" placeholder={newSupplierType === "organization" ? "اسم الشركة أو المؤسسة..." : "أدخل اسم المورد..."} style={{ height: "28px", fontSize: "13px" }} /></div>
                <div className="flex flex-col gap-1"><label className="text-[11px] font-bold text-gray-600">رقم الجوال</label>
                  <input value={newSupplierPhone} onChange={e => setNewSupplierPhone(e.target.value)} className="classic-input w-full" placeholder="05xxxxxxxx" style={{ height: "28px" }} /></div>
                <div className="flex flex-col gap-1"><label className="text-[11px] font-bold text-gray-600">البريد الإلكتروني</label>
                  <input value={newSupplierEmail} onChange={e => setNewSupplierEmail(e.target.value)} className="classic-input w-full" placeholder="example@domain.com" style={{ height: "28px" }} /></div>
              {newSupplierType === "individual" ? (
                <div className="flex flex-col gap-1"><label className="text-[11px] font-bold text-gray-600">العنوان</label>
                  <input value={newSupplierAddress} onChange={e => setNewSupplierAddress(e.target.value)} className="classic-input w-full" placeholder="العنوان..." style={{ height: "28px" }} /></div>
              ) : (<>
                <div className="flex flex-col gap-1"><label className="text-[11px] font-bold" style={{ color: "#DC2626" }}>الرقم الضريبي <span className="text-red-500">*</span></label>
                  <input value={newSupplierOrg.taxNumber} onChange={e => setNewSupplierOrg(o => ({ ...o, taxNumber: e.target.value }))} className="classic-input w-full" placeholder="3xxxxxxxxxxxxxxxxx"
                    style={{ height: "28px", borderColor: newSupplierOrg.taxNumber.trim() ? "#86EFAC" : "#FCA5A5", background: newSupplierOrg.taxNumber.trim() ? "#F0FDF4" : "#FFF5F5" }} /></div>
                <div className="flex flex-col gap-1"><label className="text-[11px] font-bold text-gray-600">رقم السجل التجاري</label>
                  <input value={newSupplierOrg.registrationNumber} onChange={e => setNewSupplierOrg(o => ({ ...o, registrationNumber: e.target.value }))} className="classic-input w-full" placeholder="1010xxxxxx" style={{ height: "28px" }} /></div>
                <div className="flex gap-2"><div className="flex flex-1 flex-col gap-1"><label className="text-[11px] font-bold text-gray-600">العنوان المختصر</label>
                    <input value={newSupplierOrg.shortAddress} onChange={e => setNewSupplierOrg(o => ({ ...o, shortAddress: e.target.value }))} className="classic-input w-full" placeholder="مثال: ABCD" style={{ height: "28px" }} /></div>
                  <div className="flex flex-1 flex-col gap-1"><label className="text-[11px] font-bold text-gray-600">المدينة</label>
                    <input value={newSupplierOrg.city} onChange={e => setNewSupplierOrg(o => ({ ...o, city: e.target.value }))} className="classic-input w-full" placeholder="الرياض" style={{ height: "28px" }} /></div></div>
                <div className="flex gap-2"><div className="flex flex-1 flex-col gap-1"><label className="text-[11px] font-bold text-gray-600">رقم المبنى</label>
                    <input value={newSupplierOrg.building} onChange={e => setNewSupplierOrg(o => ({ ...o, building: e.target.value }))} className="classic-input w-full" placeholder="1234" style={{ height: "28px" }} /></div>
                  <div className="flex flex-1 flex-col gap-1"><label className="text-[11px] font-bold text-gray-600">الرقم الفرعي</label>
                    <input value={newSupplierOrg.additional} onChange={e => setNewSupplierOrg(o => ({ ...o, additional: e.target.value }))} className="classic-input w-full" placeholder="5678" style={{ height: "28px" }} /></div></div>
                <div className="flex flex-col gap-1"><label className="text-[11px] font-bold text-gray-600">الرمز البريدي</label>
                  <input value={newSupplierOrg.postal} onChange={e => setNewSupplierOrg(o => ({ ...o, postal: e.target.value }))} className="classic-input w-full" placeholder="12345" style={{ height: "28px" }} /></div>
              </>)}
            </div>
            <div className="flex justify-end gap-2 px-4 py-3" style={{ borderTop: "1px solid #e5e7eb", background: "#f9fafb" }}>
              <button type="button" onClick={() => setShowAddSupplier(false)} className="rounded px-4 py-1.5 text-[12px] font-medium" style={{ background: "#e5e7eb", color: "#374151" }}>إلغاء</button>
              <button type="button" onClick={() => void createSupplierFromInvoice()} disabled={!newSupplierName.trim() || createSupplierMutation.isPending}
                className="rounded px-4 py-1.5 text-[12px] font-bold" style={{ background: newSupplierName.trim() ? "var(--primary)" : "#9ca3af", color: "white", opacity: createSupplierMutation.isPending ? 0.7 : 1 }}>
                {createSupplierMutation.isPending ? "جاري الحفظ..." : "✓ حفظ المورد واختياره"}</button>
            </div>
          </div>
        </>,
        document.body,
      )}

      {/* ── Print Modal (Purchase Invoice / Sales Return) ──────────────────── */}
      {showPrintModal && canUseSellerIdentityForPrint && (
        <PrintSaved id={savedInvoiceId} kind={config.docCategory === "purchase" ? "purchase" : "sale"} onClose={() => setShowPrintModal(false)}><InvoicePrintModal
          branchId={warehouseId}
          open={showPrintModal}
          onClose={() => setShowPrintModal(false)}
           docType={printDocType as "sales_invoice" | "sales_return" | "credit_note" | "debit_note" | "purchase_invoice" | "purchase_order" | "purchase_return"}
          templateConfig={(() => {
            try {
              const raw = defaultTemplateQuery.data?.layoutJson;
              if (!raw) return null;
              const parsed = JSON.parse(raw);
              return parsed.type === "config_v1" ? (parsed as DocTemplateConfig) : null;
            } catch { return null; }
          })()}
          qrSettings={qrSettingsQuery.data ? {
            isEnabled: qrSettingsQuery.data.isEnabled,
            countrySystem: qrSettingsQuery.data.countrySystem as any,
            customFormat: qrSettingsQuery.data.customFormat ?? undefined,
            showOnSalesInvoice: qrSettingsQuery.data.showOnSalesInvoice,
            showOnPurchaseInvoice: qrSettingsQuery.data.showOnPurchaseInvoice,
            showOnReceiptVoucher: qrSettingsQuery.data.showOnReceiptVoucher,
            qrSize: 100,
          } : null}
           zatcaQrCode={zatcaQrCodeSnapshot}
           zatcaPhase2={zatcaPhase2}
          data={{
            invoiceNumber: invoiceNumber || "—",
            invoiceDate,
            invoiceTime: new Date().toTimeString().slice(0, 8),
            customerName: partyName || (config.docCategory === "purchase" ? "المورد" : "العميل"),
            paymentType,
            currency,
            notes: notes || undefined,
            lines: lines
              .filter(l => l.productName.trim())
              .map(l => ({
                productCode: l.productCode,
                productName: l.productName,
                quantity: l.quantity,
                unit: l.unit,
                unitPrice: l.unitPrice,
                discountPct: l.discountPct,
                taxPct: l.taxPct,
                taxAmt: l.taxAmt,
                total: l.total,
              })),
            subtotal,
            discountTotal: totalDiscount,
            taxTotal: totalTax,
            grandTotal: netTotal,
            qrRate: money.qrRate,
            paidAmount,
            remainingAmount,
            sellerName: effectiveSellerLegalName,
            sellerNameEn: String(orgQuery.data?.englishName ?? orgQuery.data?.nameEn ?? "") || undefined,
            sellerTaxNumber: effectiveSellerTaxNumber,
            sellerCommercialReg: String(orgQuery.data?.commercialReg ?? "") || undefined,
            sellerAddress: String(orgQuery.data?.address ?? "") || undefined,
            sellerPhone: String(orgQuery.data?.phone ?? "") || undefined,
          }}
        /></PrintSaved>
      )}
    </div>
  );
}
