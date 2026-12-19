import { todayISO } from "@/shared/utils/dateUtils";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import OwnershipBar from "@/shared/components/OwnershipBar";
import { trpc } from "@/shared/lib/trpc";
import type { ToolbarActionMap } from "@/components/unified-toolbar/toolbar.types";
import { useToolbarActions } from "@/components/unified-toolbar/ToolbarActionsContext";
import { exportLinesToExcel, findSheetItem, ITEM_COLUMNS, pickLinesFile, readLinesFile, sheetNumber } from "@/shared/lib/documentLinesIO";
import { useFocusedEntityRegistrySafe } from "@/components/unified-toolbar/FocusedEntityRegistry";
import { useUnsavedChangesGuard } from "@/core/hooks/useUnsavedChangesGuard";
import { UnsavedChangesDialog } from "@/shared/components/UnsavedChangesDialog";
import DateSegmentInput from "@/shared/components/DateSegmentInput";
import ProductLookupCell, { productLabel, type ProductLookupOption } from "@/shared/components/ProductLookupCell";
import EditableGridCell, { resolveEditableGridRowShortcut } from "@/shared/components/EditableGridCell";
import {
  appendBlankLine,
  withoutBlankLines,
  insertBlankLine,
  lineHasContent,
  nextSupplyReceiptCell,
} from "./supplyReceiptLineUtils";
import "./SupplyReceiptDialog.css";
import { EMPTY_LINE_REFUSED } from "@/shared/lib/lineGrid";
import { GridColumnChooser, useGridColumns } from "@/shared/components/ColumnChooser";
import { useDocumentToolsMenu } from "@/components/unified-toolbar/DocumentToolsMenu";
import { usePostingHold } from "@/shared/components/PostingHold";
import { RelatedCount, RelatedDocuments } from "@/shared/components/RelatedDocuments";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../../server-app/src/routers/index";

/** A saved, unposted voucher opened again. */
export type EditedVoucher = NonNullable<inferRouterOutputs<AppRouter>["stockVouchers"]["get"]>;
export type StockVoucherType = "receipt" | "issue" | "transfer" | "revaluation";
/** What differs between the three vouchers; the screen is one. */
const KINDS = {
  receipt: { lines: "مواد سند التوريد", from: "المخزن المستلم", person: "مسؤول الاستلام", basedOn: [["purchase_order", "أمر شراء"], ["purchase_invoice", "فاتورة مشتريات"]] },
  issue: { lines: "مواد سند الصرف", from: "المخزن المصروف منه", person: "المستلم", basedOn: [["sales_invoice", "فاتورة مبيعات"], ["purchase_return", "مردود مشتريات"]] },
  transfer: { lines: "مواد سند التحويل", from: "من مخزن", person: "مسؤول التحويل", basedOn: [] },
  revaluation: { lines: "أصناف سند التقييم", from: "المخزن", person: "المسؤول", basedOn: [] },
} as const;

type Product = ProductLookupOption & { itemType?: string | null };
type Warehouse = { id: number; name: string; branchId?: number | null };
type Supplier = { id: number; name: string };
type User = { id: number; name: string; username?: string };
type Line = {
  productId?: number; productCode: string; productName: string; unit: string;
  quantity: string; unitCost: string; batchNumber: string; expiryDate: string;
};
type Props = {
  type?: StockVoucherType;
  edited?: EditedVoucher;
  open: boolean; onClose: () => void; warehouses: Warehouse[];
  suppliers: Supplier[]; products: Product[]; onSaved: (saved: { id: number; journalId?: number | null; voucherNumber: string; isPosted: boolean; postingError?: string; awaitingReceipt?: boolean }) => void;
  registerClose?: (closeRequest: () => void) => void;
  /** Shown as it is, nothing to change: «عرض» from the list. */
  viewOnly?: boolean;
  /** What the toolbar does with a saved voucher, from the list: a posted one or one made by an invoice is not edited or deleted. */
  listTools?: ListTools;
};
/** The list's side of a saved voucher's toolbar. */
export type ListTools = {
  onEdit: () => void; onDelete: () => void; onPrint: () => void; onNew: () => void; onPost: () => void;
  /** The vouchers around it in the list; a missing one greys its button. */
  nav: Partial<Record<"first" | "previous" | "next" | "last", () => void>>;
};

const today = todayISO;
const emptyLine = (): Line => ({ productCode: "", productName: "", unit: "", quantity: "", unitCost: "", batchNumber: "", expiryDate: "" });
const editableColumns = ["code", "name", "unit", "quantity", "unitCost", "batchNumber", "expiryDate"] as const;
type GridColumnKey = typeof editableColumns[number];
/** The columns each voucher's grid may show; the item, its quantity and a receipt's or revaluation's cost always show. */
type ShownColumn = GridColumnKey | "cost" | "value" | "old";
const GRID_COLUMNS: Record<StockVoucherType, Array<{ key: ShownColumn; label: string; required?: boolean }>> = {
  receipt: [{ key: "code", label: "الصنف", required: true }, { key: "unit", label: "الوحدة" }, { key: "quantity", label: "الكمية", required: true }, { key: "unitCost", label: "سعر الوحدة", required: true }, { key: "batchNumber", label: "رقم التشغيلة" }, { key: "expiryDate", label: "تاريخ الانتهاء" }],
  issue: [{ key: "code", label: "الصنف", required: true }, { key: "unit", label: "الوحدة" }, { key: "quantity", label: "الكمية", required: true }, { key: "cost", label: "سعر الوحدة" }, { key: "value", label: "القيمة" }],
  transfer: [{ key: "code", label: "الصنف", required: true }, { key: "unit", label: "الوحدة" }, { key: "quantity", label: "الكمية", required: true }, { key: "cost", label: "سعر الوحدة" }, { key: "value", label: "القيمة" }],
  revaluation: [{ key: "code", label: "الصنف", required: true }, { key: "unit", label: "الوحدة" }, { key: "old", label: "التكلفة القديمة" }, { key: "unitCost", label: "التكلفة الجديدة", required: true }],
};
/** A revaluation's lines: the item, its unit and its new cost; no quantity. */
const revaluationColumns = ["code", "name", "unit", "unitCost"] as const satisfies readonly GridColumnKey[];
type GridCell = { rowId: number; columnKey: GridColumnKey };

/**
 * A stock voucher: receipt, issue or transfer. An issue and a transfer take no cost:
 * the goods go out at the warehouse's average cost when the voucher is posted.
 */
export default function SupplyReceiptDialog({ type = "receipt", edited, open, onClose, warehouses, suppliers, products, onSaved, registerClose, viewOnly = false, listTools }: Props) {
  const isReceipt = type === "receipt"; const kind = KINDS[type]; const revaluing = type === "revaluation";
  /** The columns a line has: an issue or a transfer ends at the quantity; a revaluation has the new cost instead. */
  const columns: readonly GridColumnKey[] = revaluing ? revaluationColumns : editableColumns;
  const columnCount = isReceipt ? editableColumns.length : 4;
  // Which columns this user shows; a hidden one is not drawn, and moving skips it.
  const gridCols = useGridColumns(`stock-${type}-lines`, GRID_COLUMNS[type]);
  const hiddenColumn = (column: number) => !gridCols.shows(columns[column]);
  /** From a column, the first one shown going one way (+1 or -1); -1 when none. */
  const shownFrom = (column: number, by: 1 | -1) => { let c = column; while (c >= 0 && c < columnCount && hiddenColumn(c)) c += by; return c >= 0 && c < columnCount ? c : -1; };
  const [warehouseId, setWarehouseId] = useState(String(edited?.warehouseId ?? ""));
  const [toWarehouseId, setToWarehouseId] = useState(String(edited?.toWarehouseId ?? ""));
  const [reason, setReason] = useState(edited?.reason ?? "");
  const [supplierId, setSupplierId] = useState(String(edited?.supplierId ?? ""));
  const [receiverUserId, setReceiverUserId] = useState(String(edited?.receiverUserId ?? ""));
  const [issueDate, setIssueDate] = useState(edited ? new Date(edited.voucherDate).toLocaleDateString("en-CA") : today());
  const [basedOn, setBasedOn] = useState(edited?.sourceDocType ?? "");
  const [sourceNumber, setSourceNumber] = useState(edited?.sourceDocNumber ?? "");
  const [supplierDoc, setSupplierDoc] = useState("");
  const [supplierDocDate, setSupplierDocDate] = useState("");
  const [notes, setNotes] = useState(edited?.notes ?? "");
  const [documentNumber, setDocumentNumber] = useState(edited?.voucherNumber ?? "");
  const [journalId, setJournalId] = useState<number | null>(edited?.sourceJournalId ?? null);
  const [lines, setLines] = useState<Line[]>(() => withoutBlankLines([...(edited?.items ?? []).map(item => ({
    productId: item.productId ?? undefined, productCode: item.productCode ?? "", productName: item.productName ?? "", unit: item.unit ?? "", quantity: String(Number(item.quantity)),
    unitCost: String(Number(item.unitCost)), batchNumber: item.batchNumber ?? "", expiryDate: item.expiryDate ? String(item.expiryDate).slice(0, 10) : "",
  }))], emptyLine));
  const [typedChanges, setIsDirty] = useState(false);
  const [reserving, setReserving] = useState(false);
  const [selectedCell, setSelectedCell] = useState<GridCell | null>(null);
  const [editingCell, setEditingCell] = useState<GridCell | null>(null);
  const cellRefs = useRef<Map<string, HTMLInputElement>>(new Map());
  const { previewFocusedEntity } = useFocusedEntityRegistrySafe();
  // «Unsaved changes» are items entered (or a saved voucher edited): a warehouse or a book chosen alone leaves without asking.
  const isDirty = typedChanges && (!!edited || lines.some(line => line.productId));
  const { confirmOpen, requestClose, confirmSave, confirmDiscard, confirmCancel } = useUnsavedChangesGuard({ isDirty });
  const utils = trpc.useUtils();
  const usersQ = trpc.users.listBasic.useQuery(undefined, { enabled: open });

  const create = trpc.stockVouchers.create.useMutation({
    onSuccess: saved => {
      setIsDirty(false);
      onSaved(saved);
    },
    onError: e => toast.error(e.message),
  });
  const warehouse = warehouses.find(w => w.id === Number(warehouseId));
  // «التصنيف» is the book's category: with the warehouse, it names the book the voucher is numbered and posted by.
  const books = trpc.stockVouchers.books.useQuery({ type }, { enabled: open }).data ?? [];
  // The categories of the chosen warehouse's books (before one is chosen, every warehouse's).
  const categories = useMemo(() => [...new Set(books.filter(book => !warehouseId || String(book.warehouseId) === warehouseId).map(book => book.category))], [books, warehouseId]);
  const [chosenCategory, setChosenCategory] = useState("");
  // A category the newly chosen warehouse has not falls back to its first.
  const category = edited ? books.find(book => book.id === edited.sourceJournalId)?.category ?? "" : (categories.includes(chosenCategory) ? chosenCategory : categories[0] || "");
  const bookFor = (warehouse: string, of: string) => books.find(book => String(book.warehouseId) === warehouse && book.category === of);
  const missingBook = !edited && !!warehouseId && categories.length > 0 && !bookFor(warehouseId, category);
  // What an issue or a transfer takes out at: the warehouse's average cost now. Posting fixes it.
  const stock = trpc.reports.stockByWarehouse.useQuery({ warehouseId: Number(warehouseId) }, { enabled: open && !isReceipt && !!warehouseId, staleTime: 30_000, retry: false });
  const averageOf = useMemo(() => new Map((stock.data ?? []).map(row => [row.productId, Number(row.costPrice) || 0])), [stock.data]);
  const costOf = (line: Line) => (isReceipt ? Number(line.unitCost) || 0 : Number(line.unitCost) > 0 ? Number(line.unitCost) : line.productId ? averageOf.get(line.productId) ?? 0 : 0);
  /** A revaluation's old cost: the one it replaced once posted, the warehouse's average now before. */
  const oldCostOf = (productId: number) => {
    const before = edited?.isPosted ? edited.items.find(item => item.productId === productId)?.avgCostBefore : null;
    return before != null ? Number(before) : averageOf.get(productId) ?? 0;
  };
  const users = (usersQ.data ?? []) as User[];
  const completedLines = lines.filter(line =>
    line.productId &&
    line.unit.trim() &&
    Number(line.quantity) > 0
  );
  const totalQty = completedLines.reduce((sum, line) => sum + Math.max(0, Number(line.quantity) || 0), 0);
  const totalValue = completedLines.reduce((sum, line) => sum + Math.max(0, Number(line.quantity) || 0) * Math.max(0, costOf(line)), 0);

  const reset = () => {
    setWarehouseId(""); setToWarehouseId(""); setReason(""); setSupplierId(""); setReceiverUserId(""); setIssueDate(today());
    setBasedOn(""); setSourceNumber(""); setSupplierDoc(""); setSupplierDocDate("");
    setNotes(""); setDocumentNumber(""); setJournalId(null); setLines([emptyLine()]); setChosenCategory("");
    setSelectedCell(null); setEditingCell(null); setIsDirty(false);
  };
  const cellMapKey = (rowId: number, column: number) => `${rowId}-${columns[column]}`;
  const registerCellRef = (rowId: number, column: number, element: HTMLInputElement | null) => {
    if (element) cellRefs.current.set(cellMapKey(rowId, column), element);
  };
  const isCell = (cell: GridCell | null, rowId: number, column: number) =>
    cell?.rowId === rowId && cell.columnKey === columns[column];
  const selectCell = useCallback((rowId: number, column: number) => {
    setSelectedCell({ rowId, columnKey: columns[column] });
    setEditingCell(null);
  }, [columns]);
  const changeEditingCell = useCallback((rowId: number, column: number, editing: boolean) => {
    const next = { rowId, columnKey: columns[column] };
    if (editing) {
      setSelectedCell(next);
      setEditingCell(next);
    } else {
      setEditingCell(current => (
        current?.rowId === rowId && current.columnKey === next.columnKey ? null : current
      ));
    }
  }, [columns]);
  const close = () => requestClose(onClose);
  useEffect(() => {
    registerClose?.(close);
  }, [registerClose, close]);
  useEffect(() => {
    if (!open) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const target = event.target as HTMLElement | null;
      if (!target?.closest(".supply-receipt-window")) return;
      if (editingCell && target.closest(".supply-receipt-grid")) return;
      event.preventDefault();
      requestClose(onClose);
    };
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  }, [editingCell, onClose, open, requestClose]);
  /** A number from the warehouse's book of the category chosen as «التصنيف». */
  const chooseWarehouse = async (value: string, of = category) => {
    setWarehouseId(value); setDocumentNumber(""); setJournalId(null); setIsDirty(true);
    if (!value) return;
    const book = bookFor(value, of)?.id;
    if (!book && categories.length) return;
    setReserving(true);
    try {
      // Shown, not taken: saving takes the book's number, so a voucher left unsaved uses none.
      const preview = await utils.stockVouchers.previewNumber.fetch({ warehouseId: Number(value), type, journalId: book }, { staleTime: 0 });
      if (!preview) throw new Error("لا يوجد دفتر سندات يدوي مرتبط بالمخزن المحدد. أضفه من الإعدادات");
      setDocumentNumber(preview.voucherNumber); setJournalId(preview.journalId);
    } catch (e) { if (isReceipt) toast.error(e instanceof Error ? e.message : "تعذر جلب رقم السند"); }
    finally { setReserving(false); }
  };
  const selectProduct = useCallback((index: number, product: Product) => {
    const unit = product.unit ?? "وحدة";
    setLines(current => {
      const next = current.map((line, i) => i === index ? {
        ...line, productId: product.id, productCode: product.code ?? product.barcode ?? "",
        productName: product.name, unit, quantity: line.quantity || "1",
        // A revaluation starts from the cost the item has in the warehouse now.
        unitCost: revaluing ? String(averageOf.get(product.id) ?? "") : product.purchasePrice ?? product.costPrice ?? "0",
      } : line);
      return withoutBlankLines(next, emptyLine);
    });
    setIsDirty(true);
    const column = shownFrom(revaluing ? 3 : 2, 1);
    selectCell(index, column);
    requestAnimationFrame(() => cellRefs.current.get(cellMapKey(index, column))?.focus());
  }, [selectCell, revaluing, averageOf, gridCols.shows]);
  /** A new line after the last, only when the last is in use («السطور الخالية غير مقبولة»). */
  const addBlankAfter = (index: number) => {
    if (index !== lines.length - 1) return;
    if (!lineHasContent(lines[index])) { toast.error(EMPTY_LINE_REFUSED); return; }
    setLines(current => appendBlankLine(current, emptyLine));
    selectCell(index + 1, 0);
    requestAnimationFrame(() => cellRefs.current.get(cellMapKey(index + 1, 0))?.focus());
  };
  const updateLine = (index: number, key: keyof Line, value: string) => {
    const safe = key === "quantity" || key === "unitCost" ? value.replace(/[^\d.]/g, "") : value;
    setLines(current => current.map((line, i) => i === index ? {
      ...line,
      [key]: safe,
      ...(key === "productCode" || key === "productName"
        ? { productId: undefined }
        : {}),
    } : line));
    setIsDirty(true);
  };
  const deleteLine = (index: number) => {
    setLines(current => withoutBlankLines(current.filter((_, i) => i !== index), emptyLine));
    setIsDirty(true);
    requestAnimationFrame(() => {
      const target = Math.min(Math.max(0, index), Math.max(0, lines.length - 2));
      selectCell(target, 0);
      requestAnimationFrame(() => cellRefs.current.get(cellMapKey(target, 0))?.focus());
    });
  };
  const insertLine = (index: number) => {
    setLines(current => insertBlankLine(current, index, emptyLine));
    setIsDirty(true);
    selectCell(index, 0);
    setEditingCell(null);
    requestAnimationFrame(() => cellRefs.current.get(cellMapKey(index, 0))?.focus());
  };
  const notifyInvalidProduct = useCallback(() => {
    toast.error("كود الصنف غير موجود");
  }, []);
  const moveToCell = useCallback((row: number, column: number) => {
    if (row < 0 || row >= lines.length || column < 0 || column >= columnCount) return;
    selectCell(row, column);
    requestAnimationFrame(() => cellRefs.current.get(cellMapKey(row, column))?.focus());
  }, [columnCount, lines.length, selectCell]);
  const handleCellKeyDown = (event: React.KeyboardEvent<HTMLInputElement>, row: number, column: number) => {
    const lastRow = row === lines.length - 1;
    const lastColumn = column === columnCount - 1;
    if ((event.key === "Enter" || event.key === "Tab") && lastRow && !lineHasContent(lines[row]) && !event.shiftKey) {
      event.preventDefault();
      // Still empty: no line opens after it.
      if (column === columnCount - 1 || shownFrom(column + 1, 1) < 0) toast.error(EMPTY_LINE_REFUSED);
      else { const next = nextSupplyReceiptCell(row, column, lines.length, false, columnCount); if (next) moveToCell(next.row, next.column); }
      return;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      event.preventDefault();
      let next = nextSupplyReceiptCell(row, column, lines.length, event.shiftKey, columnCount);
      while (next && hiddenColumn(next.column)) next = nextSupplyReceiptCell(next.row, next.column, lines.length, event.shiftKey, columnCount);
      if (next) {
        moveToCell(next.row, next.column);
      } else if (!event.shiftKey && lastRow && lastColumn) {
        addBlankAfter(row);
      }
      return;
    }
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      const target = row + (event.key === "ArrowUp" ? -1 : 1);
      if (target >= 0 && target < lines.length) moveToCell(target, column);
      // The arrow down from the last line opens a new one, when the last is in use.
      else if (event.key === "ArrowDown" && target === lines.length) addBlankAfter(row);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      const target = shownFrom(column + (event.key === "ArrowLeft" ? 1 : -1), event.key === "ArrowLeft" ? 1 : -1);
      if (target >= 0) { event.preventDefault(); moveToCell(row, target); }
    }
  };
  useEffect(() => {
    if (!open) return;
    const onGridShortcut = (event: KeyboardEvent) => {
      const shortcut = resolveEditableGridRowShortcut(event);
      if (!shortcut) return;
      const target = event.target as HTMLElement | null;
      const row = target?.closest<HTMLElement>("[data-supply-row]");
      if (!row || !target?.closest(".supply-receipt-grid")) return;
      const index = Number(row.dataset.supplyRow);
      if (!Number.isInteger(index)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!lineHasContent(lines[index])) return;
      if (shortcut === "delete") deleteLine(index);
      else insertLine(index);
    };
    document.addEventListener("keydown", onGridShortcut, true);
    return () => document.removeEventListener("keydown", onGridShortcut, true);
  }, [deleteLine, insertLine, lines.length, open]);
  const save = async () => {
    if (!warehouse) throw new Error(`اختر ${kind.from}`);
    if (type === "transfer" && !toWarehouseId) throw new Error("اختر المخزن المحوَّل إليه");
    if (reserving) throw new Error("انتظر ظهور رقم السند");
    if (missingBook) throw new Error(`لا يوجد دفتر «${category}» لـ${warehouse.name}. أضفه من الإعدادات ← دفاتر المستندات`);
    // A receipt is numbered from its warehouse's book; an issue or a transfer without one, by the program.
    if (isReceipt && (!documentNumber || (!journalId && !edited))) throw new Error("انتظر ظهور رقم السند");
    const partial = lines.findIndex(line => !line.productId && lineHasContent(line));
    if (partial >= 0) throw new Error(`أكمل أو امسح بيانات السطر ${partial + 1}`);
    const savedLines = lines.filter((line): line is Line & { productId: number } => typeof line.productId === "number");
    if (!savedLines.length) throw new Error("أضف صنفًا واحدًا على الأقل");
    if (revaluing) {
      const unpriced = savedLines.findIndex(line => line.unitCost.trim() === "" || !(Number(line.unitCost) >= 0));
      if (unpriced >= 0) throw new Error(`اكتب التكلفة الجديدة في السطر ${unpriced + 1}`);
      const twice = savedLines.findIndex((line, index) => savedLines.findIndex(other => other.productId === line.productId) !== index);
      if (twice >= 0) throw new Error(`الصنف «${savedLines[twice].productName}» مكرر في السطر ${twice + 1}`);
    }
    const bad = savedLines.findIndex(line =>
      !line.unit.trim() ||
      (!revaluing && Number(line.quantity) <= 0) ||
      (isReceipt && Number(line.unitCost) < 0)
    );
    if (bad >= 0) throw new Error(`تحقق من الكمية${isReceipt ? " والسعر" : ""} في السطر ${bad + 1}`);
    await create.mutateAsync({
      type, warehouseId: warehouse.id, toWarehouseId: type === "transfer" ? Number(toWarehouseId) : undefined, reason: reason.trim() || undefined,
      replacedId: edited?.id, voucherNumber: documentNumber || undefined, sourceJournalId: journalId ?? undefined,
      supplierId: isReceipt && supplierId ? Number(supplierId) : undefined,
      receiverUserId: receiverUserId ? Number(receiverUserId) : undefined,
      voucherDate: issueDate, sourceDocType: basedOn || undefined,
      sourceDocNumber: basedOn ? sourceNumber || undefined : undefined, notes: notes || undefined,
        items: savedLines.map(line => ({
        productId: line.productId, productName: line.productName, quantity: revaluing ? "0" : line.quantity,
        unitCost: isReceipt || revaluing ? line.unitCost : "0", totalCost: isReceipt ? (Number(line.quantity) * Number(line.unitCost)).toFixed(4) : "0",
        productCode: line.productCode, unit: line.unit, batchNumber: line.batchNumber || undefined,
        expiryDate: isReceipt ? line.expiryDate || undefined : undefined,
      })),
    });
  };
  // Save and close are new on every render: the toolbar calls them through refs, so its actions change only with its state (a new map each render loops the toolbar).
  // A saved voucher's tools: posting, hold, related documents. One an invoice made goes with that invoice.
  const generated = edited?.sourceDocId != null;
  const posted = !!edited?.isPosted;
  /** Posted, or not; a transfer into a warehouse that receives by approval (0185) waits for it, or was sent back or cancelled. */
  const stateLabel = posted ? "مرحّل" : edited?.receiptStatus === "pending" ? "بانتظار موافقة المخزن المستلم"
    : edited?.receiptStatus === "rejected" ? `رفضه المخزن المستلم: ${edited.receiptReason ?? ""}` : edited?.receiptStatus === "cancelled" ? "ملغى" : "غير مرحّل";
  /** It may still be changed or deleted: saved by hand and not posted. */
  const changeable = !!edited && !posted && !generated;
  const postingHold = usePostingHold(edited && !generated ? { table: "stock", id: edited.id, number: edited.voucherNumber } : null, posted);
  const unavailable = useMemo(() => ({ reverse: "لا يوجد عكس لسندات المخزن", ...(generated ? { post: "يُرحَّل مع فاتورته", suspend: "يُرحَّل مع فاتورته" } : {}) }), [generated]);
  const listRef = useRef(listTools); listRef.current = listTools;
  const postViaList = useCallback(() => listRef.current?.onPost(), []);
  // Made once per voucher: the menu is rebuilt (and the toolbar told again) whenever these change.
  const related = useMemo(() => (edited ? <RelatedDocuments doc={{ kind: "stock", id: edited.id }} /> : undefined), [edited?.id]);
  const relatedCount = useMemo(() => (edited ? <RelatedCount doc={{ kind: "stock", id: edited.id }} /> : undefined), [edited?.id]);
  const documentTools = useDocumentToolsMenu({
    documentType: `stock_${type}`, documentTypeLabel: kind.lines, documentId: edited?.id ?? null, documentNumber: edited?.voucherNumber ?? "",
    documentStatus: stateLabel, isPosted: posted, isSaved: !!edited, isAr: true,
    onPost: listTools ? postViaList : undefined, hold: postingHold, unavailable,
    related, relatedCount,
  });
  const nav = listTools?.nav ?? {};
  /** Through the ref: the buttons change only when a neighbour comes or goes, not with every render of the list. */
  const go = (to: keyof ListTools["nav"]) => () => listRef.current?.nav[to]?.();
  const saveRef = useRef(save); saveRef.current = save;
  const closeRef = useRef(close); closeRef.current = close;
  const actions = useMemo<ToolbarActionMap>(() => ({
    save: { supported: !viewOnly, stateEnabled: !create.isPending && !reserving, loading: create.isPending, onClick: async () => { try { await saveRef.current(); } catch (e) { toast.error(e instanceof Error ? e.message : "تعذر حفظ السند"); } } },
    draft: { supported: false },
    new: viewOnly && listTools ? { supported: true, onClick: () => listRef.current?.onNew() }
      : { supported: !edited, stateEnabled: !create.isPending, onClick: () => { if (isDirty) { toast.info("احفظ السند أو أغلق النافذة أولًا"); return; } reset(); } },
    duplicate: { supported: false }, tools: { supported: true },
    edit: { supported: viewOnly && !!listTools, stateEnabled: changeable, onClick: () => listRef.current?.onEdit() },
    delete: { supported: !!edited && !!listTools, stateEnabled: changeable && !isDirty && !create.isPending, onClick: () => listRef.current?.onDelete() },
    // Moving between vouchers only while viewing: an edit would be lost.
    first: { supported: viewOnly && !!listTools, stateEnabled: !!nav.first, onClick: go("first") },
    previous: { supported: viewOnly && !!listTools, stateEnabled: !!nav.previous, onClick: go("previous") },
    next: { supported: viewOnly && !!listTools, stateEnabled: !!nav.next, onClick: go("next") },
    last: { supported: viewOnly && !!listTools, stateEnabled: !!nav.last, onClick: go("last") },
    approve: { supported: false }, cancel: { supported: false }, preview: { supported: true, onClick: previewFocusedEntity }, send: { supported: false },
    print: { supported: !!edited && !!listTools, onClick: () => listRef.current?.onPrint() }, exit: { supported: true, onClick: () => closeRef.current() },
  }), [create.isPending, isDirty, previewFocusedEntity, reserving, edited, viewOnly, changeable, !!listTools, !!nav.first, !!nav.previous, !!nav.next, !!nav.last]);
  // «أدوات»: the lines to an Excel file, and a new voucher's lines from one (the price column is the cost).
  const linesTools = useMemo(() => [
    ...documentTools.tools,
    { id: "import-lines", label: "استيراد السطور من ملف Excel", enabled: !edited && !viewOnly, disabledReason: "الاستيراد يملأ سندًا جديدًا", onClick: async () => {
      const file = await pickLinesFile(); if (!file) return;
      let rows: Array<Record<string, string>>;
      try { rows = await readLinesFile(file, ITEM_COLUMNS); } catch { toast.error("تعذّر قراءة الملف", { description: "استخدم ملف Excel أو CSV" }); return; }
      const missing: string[] = [];
      const next: Line[] = [];
      for (const row of rows) {
        const product = findSheetItem(products as any[], row) as Product | undefined;
        if (!product) { missing.push(row.code || row.name || "؟"); continue; }
        const quantity = sheetNumber(row.quantity); const cost = sheetNumber(row.price);
        next.push({ ...emptyLine(), productId: product.id, productCode: product.code ?? product.barcode ?? "", productName: product.name, unit: product.unit ?? "وحدة",
          quantity: quantity !== null ? String(quantity) : "1",
          unitCost: cost !== null ? String(cost) : revaluing ? String(averageOf.get(product.id) ?? "") : String(product.purchasePrice ?? product.costPrice ?? "0") });
      }
      if (!next.length) { toast.error("لم يُعثر في الملف على صنف معروف"); return; }
      setLines(withoutBlankLines(next, emptyLine)); setIsDirty(true);
      toast.success(`تم استيراد ${next.length} سطر`, { description: missing.length ? `أصناف غير موجودة: ${missing.slice(0, 8).join("، ")}` : undefined });
    } },
    { id: "export-lines", label: "تصدير السطور إلى ملف Excel", enabled: true, onClick: () => {
      const used = lines.filter(line => line.productId);
      if (!used.length) { toast.warning("لا توجد سطور لتصديرها"); return; }
      exportLinesToExcel(`${kind.lines} ${documentNumber || "جديد"}`, ITEM_COLUMNS, used.map(line => ({ code: line.productCode, name: line.productName, unit: line.unit, quantity: line.quantity, price: line.unitCost })));
    } },
  ], [documentTools.tools, edited, viewOnly, products, revaluing, averageOf, lines, kind.lines, documentNumber]);
  useToolbarActions(actions, linesTools, create.isPending ? "save" : undefined);

  if (!open) return null;
  return (
      <div className="supply-receipt-window doc-quiet-hints" dir="rtl">
        <div className="supply-receipt-subtitle">{viewOnly && edited ? `عرض السند ${edited.voucherNumber}` : edited ? `تعديل السند ${edited.voucherNumber}` : "سند جديد"} <span>{viewOnly ? stateLabel : isDirty ? "تعديلات غير محفوظة" : "جاهز"}</span></div>
        <OwnershipBar table="stock" id={edited?.id} className="mx-2 mt-1" />
        <div className="supply-receipt-scroll">
          {/* Viewing: a disabled fieldset leaves every field as it is, unchangeable. */}
          <fieldset disabled={viewOnly} className="supply-receipt-main-layout" style={{ border: 0, margin: 0 }}>
            <div className="supply-receipt-materials">
              <div className="supply-receipt-materials-title">
                <span>{kind.lines}</span>
              </div>
              <div className="supply-receipt-grid-wrapper">
                <table className={`supply-receipt-grid${isReceipt ? "" : revaluing ? " ev-grid" : " out-grid"}`}>
                  <thead><tr><th>م</th><th className="item-head">الصنف</th>{gridCols.shows("unit") && <th>الوحدة</th>}{revaluing ? <>{gridCols.shows("old") && <th title="متوسط تكلفة الصنف في المخزن الآن">التكلفة القديمة</th>}<th>التكلفة الجديدة</th></> : <th>الكمية</th>}{revaluing ? null : isReceipt ? <><th>سعر الوحدة</th>{gridCols.shows("batchNumber") && <th>رقم التشغيلة</th>}{gridCols.shows("expiryDate") && <th>تاريخ الانتهاء</th>}</> : <>{gridCols.shows("cost") && <th title="متوسط تكلفة المخزن، ويُثبَّت عند الترحيل">سعر الوحدة</th>}{gridCols.shows("value") && <th>القيمة</th>}</>}<th><GridColumnChooser layout={gridCols.layout} /></th></tr></thead>
                   <tbody>{lines.map((line, i) => <tr data-supply-row={i} key={`${i}-${line.productId ?? "empty"}`}><td>{i + 1}</td>
                       <td className="product-code-cell">
                         <EditableGridCell value={line.productCode} onChange={value => updateLine(i, "productCode", value)}
                          onNavigate={event => handleCellKeyDown(event, i, 0)}
                           isSelected={isCell(selectedCell, i, 0)}
                           isEditing={isCell(editingCell, i, 0)}
                           onSelect={() => selectCell(i, 0)}
                           onEditingChange={editing => changeEditingCell(i, 0, editing)}>
                          {cell => <ProductLookupCell value={line.productId ? productLabel({ code: line.productCode, name: line.productName }) : line.productCode} placeholder="" products={products}
                             inputRef={el => registerCellRef(i, 0, el)}
                            className="supply-product-lookup-input" isEditing={cell.isEditing}
                            openOnValueChange={cell.typingToReplace}
                            onMouseDown={cell.handleMouseDown} onKeyDown={cell.handleKeyDown}
                            onOpenChange={cell.setLookupOpen}
                            data-focused-entity-type={line.productId ? "product" : undefined}
                            data-focused-entity-id={line.productId}
                            onChange={value => cell.onChange(value)}
                            onSelect={product => { selectProduct(i, product); cell.commitEditing(); }}
                            displayValue={productLabel}
                             onInvalid={notifyInvalidProduct} selectOnInvalid={false}
                             onNavigate={event => handleCellKeyDown(event, i, 0)} />}
                        </EditableGridCell>
                     </td>
                      {(revaluing ? [
                        ["unit", line.unit, "", false],
                        ["unitCost", line.unitCost, "", true],
                      ] : [
                        ["unit", line.unit, "", false],
                        ["quantity", line.quantity, "", true],
                        ["unitCost", line.unitCost, "", true],
                        ["batchNumber", line.batchNumber, "", false],
                      ].slice(0, columnCount - 2)).map(([key, value, placeholder, numeric], offset) => {
                        const column = offset + 2;
                        if (hiddenColumn(column)) return null;
                        return <React.Fragment key={key as string}>
                        {revaluing && key === "unitCost" && gridCols.shows("old") && <td className="numeric-input ev-old" dir="ltr">{line.productId ? money(oldCostOf(line.productId)) : ""}</td>}
                        <td>
                          <EditableGridCell value={value as string} disabled={!line.productId} onChange={next => updateLine(i, key as keyof Line, next)}
                            onNavigate={event => handleCellKeyDown(event, i, column)}
                            isSelected={isCell(selectedCell, i, column)}
                            isEditing={isCell(editingCell, i, column)}
                            onSelect={() => selectCell(i, column)}
                            onEditingChange={editing => changeEditingCell(i, column, editing)}>
                            {cell => <input ref={element => {
                              cell.inputRef && (typeof cell.inputRef === "function"
                                ? cell.inputRef(element)
                                : "current" in cell.inputRef && (cell.inputRef.current = element));
                              registerCellRef(i, column, element);
                            }} {...cell.inputProps}
                              className={numeric ? "numeric-input" : undefined}
                              type="text" inputMode={numeric ? "decimal" : undefined}
                              placeholder={placeholder as string} />}
                          </EditableGridCell>
                        </td>
                        </React.Fragment>;
                      })}
                      {isReceipt && gridCols.shows("expiryDate") && <td>
                        <EditableGridCell value={line.expiryDate} disabled={!line.productId} onChange={value => updateLine(i, "expiryDate", value)}
                          onNavigate={event => handleCellKeyDown(event, i, 6)}
                          isSelected={isCell(selectedCell, i, 6)}
                          isEditing={isCell(editingCell, i, 6)}
                          onSelect={() => selectCell(i, 6)}
                          onEditingChange={editing => changeEditingCell(i, 6, editing)}>
                          {cell => <DateSegmentInput className="supply-receipt-line-date" standalone hideHints value={line.expiryDate}
                            readOnly={!cell.isEditing} selectOnFocus={false}
                            inputRef={element => {
                              if (typeof cell.inputRef === "function") cell.inputRef(element);
                              else if (cell.inputRef && "current" in cell.inputRef) cell.inputRef.current = element;
                              registerCellRef(i, 6, element);
                            }}
                            onMouseDown={cell.handleMouseDown} onFocus={cell.inputProps.onFocus}
                            onKeyDown={cell.handleKeyDown}
                            onChange={value => cell.onChange(value)}
                            onNavigate={direction => {
                              if (cell.isEditing) return;
                              if (direction === "previous") moveToCell(i, 5);
                              else if (i === lines.length - 1) addBlankAfter(i);
                              else moveToCell(i + 1, 0);
                            }} />}
                        </EditableGridCell>
                      </td>}
                      {!isReceipt && !revaluing && <>{gridCols.shows("cost") && <td className="numeric-input" dir="ltr">{line.productId ? money(costOf(line)) : ""}</td>}{gridCols.shows("value") && <td className="numeric-input" dir="ltr">{line.productId ? money(costOf(line) * (Number(line.quantity) || 0)) : ""}</td>}</>}
                    <td><button className="remove-line" tabIndex={-1} onClick={() => deleteLine(i)}>×</button></td>
                   </tr>)}
                   {/* «＋» under the last line's number adds a line, as in every document (Enter on the last line too). */}
                   <tr className="doc-add-row"><td><button type="button" onClick={() => addBlankAfter(lines.length - 1)} title="إضافة سطر (أو Enter في آخر سطر)" aria-label="إضافة سطر" className="doc-add-line"><Plus className="h-4 w-4" /></button></td><td colSpan={30} /></tr>
                   <tr className="supply-receipt-grid-spacer" aria-hidden="true"><td colSpan={isReceipt ? 9 : revaluing ? 7 : 8} /></tr></tbody>
                </table>
              </div>
              {revaluing ? <div className="supply-receipt-totals"><span>إجمالي عدد الأصناف: {completedLines.length}</span><span />
                <span>الفرق يُحسب عند الترحيل على الكمية المرحلة</span></div>
              : <div className="supply-receipt-totals"><span>إجمالي عدد الأصناف: {completedLines.length}</span><span>إجمالي الكمية: <b dir="ltr">{totalQty.toLocaleString("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 })}</b></span><span>إجمالي القيمة: <b dir="ltr">{money(totalValue)}</b> ريال سعودي</span></div>}
            </div>
            <div className="supply-receipt-header-side">
              <div className="supply-receipt-card">
              <Field label={kind.from} required><select value={warehouseId} disabled={!!edited} data-focused-entity-type="warehouse" data-focused-entity-id={warehouseId || undefined} onChange={e => void chooseWarehouse(e.target.value)}><option value="">اختر المخزن</option>{warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select>{missingBook && <small role="alert" className="supply-receipt-missing-book">لا يوجد دفتر «{category}» لهذا المخزن</small>}</Field>
              <Field label="التصنيف"><select value={category} data-focused-entity-type="documentBook" data-focused-entity-id={journalId ? String(journalId) : undefined} disabled={!!edited || reserving || !categories.length} onChange={e => { setChosenCategory(e.target.value); setIsDirty(true); if (warehouseId) void chooseWarehouse(warehouseId, e.target.value); }} title="تصنيف الدفتر: يحدد مع المخزن دفتر السند وحساباته">
                {!categories.length ? <option value="">{edited ? "—" : (warehouseId ? "لا توجد دفاتر لهذا المخزن" : "اختر المخزن أولًا")}</option> : (edited && !category ? [""] : categories).map(c => <option key={c} value={c}>{c || "—"}</option>)}
              </select></Field>
              {type === "transfer" && <Field label="إلى مخزن" required><select value={toWarehouseId} onChange={e => { setToWarehouseId(e.target.value); setIsDirty(true); }}><option value="">اختر المخزن</option>{warehouses.filter(w => String(w.id) !== warehouseId).map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>}
              <Field label="رقم السند"><input readOnly value={reserving ? "جارٍ جلب الرقم..." : documentNumber || (warehouseId && !isReceipt ? "يُرقَّم عند الحفظ" : "يظهر بعد اختيار المخزن")} /></Field>
              <Field label="تاريخ التحرير" required><DateSegmentInput className="supply-receipt-date-field" standalone value={issueDate} onChange={v => { setIssueDate(v); setIsDirty(true); }} /></Field>
              {kind.basedOn.length > 0 && <><Field label="بناءً على"><select value={basedOn} onChange={e => { setBasedOn(e.target.value); setIsDirty(true); }}><option value="">بدون</option>{kind.basedOn.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
               <Field label="رقم المستند"><input value={sourceNumber} disabled={!basedOn} onChange={e => { setSourceNumber(e.target.value); setIsDirty(true); }} placeholder={basedOn ? "رقم المستند" : "اختر النوع أولًا"} /></Field></>}
              </div>
              <div className="supply-receipt-card supply-receipt-supplier-card">
              {isReceipt ? <Field label="المورد"><select value={supplierId} onChange={e => { setSupplierId(e.target.value); setIsDirty(true); }}><option value="">اختر المورد</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
                : <Field label="السبب"><input maxLength={500} value={reason} onChange={e => { setReason(e.target.value); setIsDirty(true); }} placeholder={type === "transfer" ? "سبب التحويل" : revaluing ? "مثلًا: تصحيح التكلفة" : "مثلًا: تالف، استخدام داخلي"} /></Field>}
              {!revaluing && <Field label={kind.person}><select value={receiverUserId} onChange={e => { setReceiverUserId(e.target.value); setIsDirty(true); }}><option value="">اختر المستخدم</option>{users.map(u => <option key={u.id} value={u.id}>{u.name || u.username}</option>)}</select></Field>}
              {isReceipt && <><Field label="رقم مستند المورد"><input value={supplierDoc} onChange={e => { setSupplierDoc(e.target.value); setIsDirty(true); }} /></Field>
              <Field label="تاريخ مستند المورد"><DateSegmentInput className="supply-receipt-date-field" standalone value={supplierDocDate} onChange={v => { setSupplierDocDate(v); setIsDirty(true); }} /></Field></>}
              <Field label="ملاحظة" alignStart><textarea rows={3} value={notes} onChange={e => { setNotes(e.target.value); setIsDirty(true); }} /></Field>
              </div>
            </div>
          </fieldset>
        </div>
      {documentTools.dialog}
      {postingHold.dialog}
      <UnsavedChangesDialog open={confirmOpen} onSave={() => confirmSave(save)} onDiscard={confirmDiscard} onCancel={confirmCancel} isSaving={create.isPending} />
    </div>
  );
}

const money = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 });

function Field({ label, required, alignStart, children }: { label: string; required?: boolean; alignStart?: boolean; children: React.ReactNode }) {
  return <label className={`supply-receipt-field${alignStart ? " start" : ""}`}><span>{label}{required ? " *" : ""}</span>{children}</label>;
}
