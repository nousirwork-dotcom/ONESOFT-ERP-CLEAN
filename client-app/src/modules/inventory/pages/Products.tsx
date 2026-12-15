import { ProductCombo } from "@/shared/components/ProductCombos";
import { fmtDate } from "@/shared/utils/dateUtils";
import { FoundationPolicyPanel } from "@/shared/components/FoundationPolicyPanel";
import type { RecordPolicy } from "@/shared/components/FoundationPolicyPanel";
import { Badge } from "@/core/ui/badge";
import { Button } from "@/core/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/core/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { createPortal } from "react-dom";
import { Rnd } from "react-rnd";
import { Input } from "@/core/ui/input";
import { Textarea } from "@/core/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select";
import { Switch } from "@/core/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/core/ui/table";
import { trpc } from "@/shared/lib/trpc";
import { useCentralRecordNavigation } from "@/shared/hooks/useCentralRecordNavigation";
import * as XLSX from "xlsx";
import {
  Archive,
  AlertTriangle,
  Download,
  Edit,
  FileUp,
  Layers,
  Maximize2,
  Minimize2,
  Package,
  Plus,
  Search,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { useState, useMemo, useEffect, useRef, useCallback, forwardRef } from "react";
import { hides } from "@/shared/lib/rights";
import { useUnsavedChangesGuard } from "@/core/hooks/useUnsavedChangesGuard";
import { UnsavedChangesDialog } from "@/shared/components/UnsavedChangesDialog";
import { useWorkspaceEl } from "@/core/contexts/WorkspaceContext";
import { useIsTabInFront } from "@/core/contexts/TabManagerContext";
import { useModalAttention } from "@/modules/settings/pages/useModalAttention";
import { UnifiedBottomToolbar } from "@/components/unified-toolbar/UnifiedBottomToolbar";
import type { ToolbarActionMap, ToolbarToolItem } from "@/components/unified-toolbar/toolbar.types";
import BranchPrices from "./BranchPrices";
import { ProductLimitsDialog } from "./ProductLimits";
import { onAskedProduct } from "@/shared/lib/askProduct";
import { PRODUCT_EXTRAS } from "@/shared/lib/productExtras";
import { smallerPicture } from "@/shared/lib/smallerPicture";
import PosFields from "./PosFields";
import { ProductAttributes } from "@/shared/components/ProductAttributes";
import ProductDiscount from "./ProductDiscount";
import { TASKBAR_H } from "@/shared/components/WindowTaskbar";
import { toast } from "sonner";

// =============================================
// نوع نموذج الصنف الكامل (6 تبويبات)
// =============================================
export type ProductForm = {
  // التبويب 1 - النافذة الرئيسية
  name: string;
  name2: string;
  sku: string;
  itemType: string;
  groupId: string;
  categoryId: string;
  parentItem: string;
  // وحدات
  unit: string;
  unit2: string;
  unit3: string;
  conversionFactor: string;
  convFactor2: string;
  convFactor3: string;
  barcode: string;
  barcode2: string;
  barcode3: string;
  // فئات
  category1: string;
  category2: string;
  category3: string;
  // وحدات/فئات إضافية (JSON)
  unitsJson: string;
  catsJson: string;
  // مواصفات
  distinguishNo: string;
  weight: string;
  size: string;
  colorCode: string;
  itemSize: string;
  // ضريبة
  taxType: string;
  taxable: boolean;
  taxId: string;
  vatRate: string;
  // حقول قديمة
  nameEn: string;
  brand: string;
  model: string;
  description: string;
  purchaseUnit: string;
  saleUnit: string;
  minStock: string;
  maxStock: string;
  reorderPoint: string;
  trackBatch: boolean;
  trackSerial: boolean;
  hasBOM: boolean;
  // التبويب 2 - وصف إضافي
  extDesc1: string; extVal1: string;
  extDesc2: string; extVal2: string;
  extDesc3: string; extVal3: string;
  extDesc4: string; extVal4: string;
  extDesc5: string; extVal5: string;
  extDesc6: string; extVal6: string;
  // التبويب 3 - الأسعار
  purchasePrice: string;
  costPrice: string;
  salePrice: string;
  salePrice2: string;
  salePrice3: string;
  salePrice4: string;
  salePrice5: string;
  wholesalePrice: string;
  minSalePrice: string;
  priceIncludesTax: boolean;
  price1Tax: boolean;
  price2Tax: boolean;
  price3Tax: boolean;
  price4Tax: boolean;
  price5Tax: boolean;
  wholesaleTax: boolean;
  pricingPlan: string;
  // التبويب 4 - التكاليف
  stdCost: string;
  defaultSupplier: string;
  lastSupplier1: string;
  lastSupplier2: string;
  defaultOrderQty: string;
  recordPolicy: RecordPolicy;
  foundationKey: string;
  includeInFoundation: boolean;
  posVisible: boolean;
  posCategoryId: string;
  negativeStock: "" | "yes" | "no";
  /** The address of the saved picture, or a new one as data. */
  image: string;
};

const emptyForm: ProductForm = {
  name: "", name2: "", sku: "", itemType: "مخزون",
  groupId: "", categoryId: "", parentItem: "",
  unit: "قطعة", unit2: "", unit3: "",
  conversionFactor: "1", convFactor2: "1", convFactor3: "1",
  barcode: "", barcode2: "", barcode3: "",
  category1: "", category2: "", category3: "",
  unitsJson: "", catsJson: "",
  distinguishNo: "", weight: "", size: "", colorCode: "", itemSize: "",
  taxType: "", taxable: true, taxId: "", vatRate: "15",
  nameEn: "", brand: "", model: "", description: "",
  purchaseUnit: "", saleUnit: "", minStock: "0", maxStock: "0", reorderPoint: "0",
  trackBatch: false, trackSerial: false, hasBOM: false,
  extDesc1: "", extVal1: "", extDesc2: "", extVal2: "",
  extDesc3: "", extVal3: "", extDesc4: "", extVal4: "",
  extDesc5: "", extVal5: "", extDesc6: "", extVal6: "",
  purchasePrice: "0", costPrice: "0", salePrice: "0",
  salePrice2: "0", salePrice3: "0", salePrice4: "0", salePrice5: "0",
  wholesalePrice: "0", minSalePrice: "0",
  priceIncludesTax: false,
  price1Tax: false, price2Tax: false, price3Tax: false, price4Tax: false, price5Tax: false, wholesaleTax: false,
  pricingPlan: "",
  stdCost: "0", defaultSupplier: "", lastSupplier1: "", lastSupplier2: "",
  defaultOrderQty: "0",
  recordPolicy: "flexible", foundationKey: "", includeInFoundation: false,
  posVisible: true, posCategoryId: "", negativeStock: "", image: "",
};

/**
 * The server keeps the fields that have no column of their own as JSON in
 * `notes`, below the description and a "---" line, and every save rewrites all
 * of it, so the form has to load it back first.
 */
function readProductNotes(notes: unknown): Record<string, unknown> {
  const text = typeof notes === "string" ? notes : "";
  const divider = "\n---\n";
  const mark = text.lastIndexOf(divider);
  try {
    const extra = JSON.parse(mark >= 0 ? text.slice(mark + divider.length) : text);
    if (extra && typeof extra === "object" && !Array.isArray(extra)) {
      return { ...extra, description: mark >= 0 ? text.slice(0, mark) : "" };
    }
  } catch { /* plain text */ }
  return { description: text };
}

/** Rows saved by the units and categories tables (only when there are several). */
function readSavedRows<T>(json: string): T[] | null {
  try {
    const rows = JSON.parse(json);
    return Array.isArray(rows) && rows.length > 0 ? rows : null;
  } catch { return null; }
}

export function productToForm(record: any): ProductForm {
  const p = record && { ...record, ...readProductNotes(record.notes) };
  return {
    ...emptyForm,
    name: p?.name ?? "",
    name2: p?.name2 ?? "",
    sku: p?.code ?? p?.sku ?? "",
    itemType: !p?.itemType || p.itemType === "stock" ? "مخزون" : p.itemType === "service" ? "خدمة" : p.itemType,
    groupId: p?.groupId ? String(p.groupId) : "",
    categoryId: p?.categoryId ? String(p.categoryId) : "",
    parentItem: p?.parentItem ? String(p.parentItem) : "",
    unit: p?.unit ?? "قطعة",
    unit2: p?.unit2 ?? "",
    unit3: p?.unit3 ?? "",
    conversionFactor: p?.conversionFactor ?? "1",
    convFactor2: p?.convFactor2 ?? "1",
    convFactor3: p?.convFactor3 ?? "1",
    barcode: p?.barcode ?? "",
    barcode2: p?.barcode2 ?? "",
    barcode3: p?.barcode3 ?? "",
    category1: p?.category1 ?? "",
    category2: p?.category2 ?? "",
    category3: p?.category3 ?? "",
    unitsJson: p?.unitsJson ?? "",
    catsJson: p?.catsJson ?? "",
    distinguishNo: p?.distinguishNo ?? "",
    weight: p?.weight ?? "",
    size: p?.size ?? "",
    colorCode: p?.colorCode ?? "",
    itemSize: p?.itemSize ?? "",
    taxType: p?.taxType ?? "",
    taxable: p?.taxable ?? true,
    taxId: p?.taxId ? String(p.taxId) : "",
    vatRate: p?.vatRate ?? p?.taxRate ?? "15",
    nameEn: p?.nameEn ?? "",
    brand: p?.brand ?? "",
    model: p?.model ?? "",
    description: p?.description ?? "",
    purchaseUnit: p?.purchaseUnit ?? "",
    saleUnit: p?.saleUnit ?? "",
    minStock: String(p?.minStock ?? 0),
    maxStock: String(p?.maxStock ?? 0),
    reorderPoint: String(p?.reorderPoint ?? 0),
    trackBatch: p?.trackBatch ?? false,
    trackSerial: p?.trackSerial ?? false,
    hasBOM: p?.hasBOM ?? false,
    extDesc1: p?.extDesc1 ?? "", extVal1: p?.extVal1 ?? "",
    extDesc2: p?.extDesc2 ?? "", extVal2: p?.extVal2 ?? "",
    extDesc3: p?.extDesc3 ?? "", extVal3: p?.extVal3 ?? "",
    extDesc4: p?.extDesc4 ?? "", extVal4: p?.extVal4 ?? "",
    extDesc5: p?.extDesc5 ?? "", extVal5: p?.extVal5 ?? "",
    extDesc6: p?.extDesc6 ?? "", extVal6: p?.extVal6 ?? "",
    purchasePrice: p?.purchasePrice ?? "0",
    // Both are stored in one column, and the server takes costPrice first.
    costPrice: p?.costPrice ?? p?.purchasePrice ?? "0",
    salePrice: p?.salePrice ?? "0",
    salePrice2: p?.salePrice2 ?? "0",
    salePrice3: p?.salePrice3 ?? "0",
    salePrice4: p?.salePrice4 ?? "0",
    salePrice5: p?.salePrice5 ?? "0",
    wholesalePrice: p?.wholesalePrice ?? "0",
    minSalePrice: p?.minSalePrice ?? "0",
    priceIncludesTax: p?.priceIncludesTax ?? false,
    price1Tax: p?.priceTaxIncluded ?? p?.price1Tax ?? false,
    price2Tax: p?.price2Tax ?? false,
    price3Tax: p?.price3Tax ?? false,
    price4Tax: p?.price4Tax ?? false,
    price5Tax: p?.price5Tax ?? false,
    wholesaleTax: p?.wholesaleTax ?? false,
    pricingPlan: p?.pricingPlan ?? "",
    stdCost: p?.stdCost ?? "0",
    defaultSupplier: p?.defaultSupplier ?? "",
    lastSupplier1: p?.lastSupplier1 ?? "",
    lastSupplier2: p?.lastSupplier2 ?? "",
    defaultOrderQty: p?.defaultOrderQty ?? "0",
    recordPolicy: p?.recordPolicy ?? "flexible",
    foundationKey: p?.foundationKey ?? "",
    includeInFoundation: p?.includeInFoundation ?? false,
    posVisible: p?.posVisible ?? true,
    posCategoryId: p?.posCategoryId ? String(p.posCategoryId) : "",
    image: p?.pictureAt ? `/api/pictures/product/${p.id}?v=${new Date(p.pictureAt).getTime()}` : "",
    negativeStock: p?.negativeStock === true ? "yes" : p?.negativeStock === false ? "no" : "",
  };
}

// =============================================
// حقل نموذج كلاسيكي
// =============================================
function CField({
  label,
  children,
  required,
  className = "",
}: {
  label: string;
  children: React.ReactNode;
  required?: boolean;
  className?: string;
}) {
  return (
    <div className={`product-form-field flex flex-col gap-0.5 ${className}`}>
      <label className="product-field-label text-xs font-medium text-slate-600 dark:text-slate-400">
        {label}{required && <span className="text-red-500 mr-0.5">*</span>}
      </label>
      {children}
    </div>
  );
}

// حقل نص كلاسيكي
const CInput = forwardRef<HTMLInputElement, {
  value: string;
  onChange?: (v: string) => void;
  placeholder?: string;
  type?: string;
  dir?: "rtl" | "ltr";
  readOnly?: boolean;
  className?: string;
  hasError?: boolean;
}>(function CInput({
  value,
  onChange,
  placeholder = "",
  type = "text",
  dir,
  readOnly,
  className = "",
  hasError,
}, ref) {
  return (
    <input
      ref={ref}
      type={type}
      value={value}
      onChange={onChange ? (e) => onChange(e.target.value) : undefined}
      placeholder={placeholder}
      dir={dir}
      readOnly={readOnly}
      className={`h-7 text-sm border rounded px-2 bg-white dark:bg-slate-800 focus:outline-none focus:ring-1 ${hasError ? "border-red-500 focus:border-red-500 focus:ring-red-500" : "border-slate-300 dark:border-slate-600 focus:border-blue-500 focus:ring-blue-500"} ${readOnly ? "bg-slate-50 dark:bg-slate-700 text-slate-500" : ""} ${className}`}
    />
  );
});

// =============================================
// بطاقة الصنف - 6 تبويبات كلاسيكية
// =============================================
export function ProductCard({
  form,
  setForm,
  categories,
  groups,
  activeTaxes = [],
  productId,
  skuRef,
  nameRef,
  fieldErrors,
  readOnly = false,
  onPicture,
}: {
  form: ProductForm;
  setForm: React.Dispatch<React.SetStateAction<ProductForm>>;
  categories: Array<{ id: number; name: string }> | undefined;
  groups: Array<{ id: number; groupCode?: string | null; name: string; groupType?: string | null; parentId?: number | null; autoNumbering?: boolean | null; codeDigits?: number | null }> | undefined;
  activeTaxes?: Array<{ id: number; name: string; code: string; category: string; applicationScope: string; valueType: string; value: string }>;
  productId?: number | null;
  skuRef?: React.RefObject<HTMLInputElement | null>;
  nameRef?: React.RefObject<HTMLInputElement | null>;
  fieldErrors?: { sku?: boolean; name?: boolean };
  readOnly?: boolean;
  /** Keeps the chosen picture of a saved product at once. */
  onPicture?: (image: string) => void;
}) {
  const [activeTab, setActiveTab] = useState<string>("main");
  const imagePreview = form.image || null;
  const setImagePreview = (image: string | null) => setForm(f => ({ ...f, image: image ?? "" }));
  const isEdit = !!productId;
  const supportedTaxes = activeTaxes.filter(
    tax => tax.valueType === "percentage" && tax.category === "tax" && tax.applicationScope === "products_sales",
  );

  // ── Imperative auto-code generation on group select ──────────────────────
  const trpcUtils = trpc.useUtils();
  const [skuLoading, setSkuLoading] = useState(false);

  const handleGroupSelect = async (groupId: string) => {
    if (readOnly) return;
    // Update groupId immediately; only clear sku when creating new product
    setForm(prev => ({ ...prev, groupId, ...(isEdit ? {} : { sku: "" }) }));
    if (!groupId || isEdit) return;
    setSkuLoading(true);
    try {
      // staleTime: 0 forces a fresh server fetch every time (bypass cache)
      const code = await trpcUtils.productGroups.nextCode.fetch(
        { groupId: Number(groupId) },
        { staleTime: 0 }
      );
      console.log("[handleGroupSelect] groupId:", groupId, "→ code:", code);
      if (code) {
        setForm(prev => ({ ...prev, sku: code }));
      } else {
        toast.warning("لم يتمكن النظام من توليد كود تلقائي لهذه المجموعة — أدخل الكود يدوياً");
      }
    } catch (err: any) {
      console.error("[handleGroupSelect] fetch error:", err?.message ?? err);
      toast.error("فشل توليد كود الصنف — " + (err?.message ?? "تحقق من إعدادات المجموعة"));
    } finally {
      setSkuLoading(false);
    }
  };

  // ── Build leaf group list (only groups with no children are selectable) ──
  const leafGroups = useMemo(() => {
    const allGroups = groups ?? [];
    const parentIds = new Set(allGroups.map(g => g.parentId).filter(Boolean));
    return allGroups.filter(g => !parentIds.has(g.id));
  }, [groups]);

  // ── Units list from DB ────────────────────────────────────────────────────
  const { data: unitsList, refetch: refetchUnits } = trpc.units.list.useQuery(undefined, { staleTime: 30000 });
  const createUnitMutation = trpc.units.create.useMutation();

  type UnitRow = { unit: string; conv: string; barcode: string };
  const [unitRows, setUnitRows] = useState<UnitRow[]>(() => {
    const saved = readSavedRows<UnitRow>(form.unitsJson);
    if (saved) return saved;
    const rows: UnitRow[] = [{ unit: form.unit || "", conv: "1", barcode: form.barcode || "" }];
    if (form.unit2) rows.push({ unit: form.unit2, conv: form.convFactor2 || "1", barcode: form.barcode2 || "" });
    if (form.unit3) rows.push({ unit: form.unit3, conv: form.convFactor3 || "1", barcode: form.barcode3 || "" });
    return rows;
  });
  const [addUnitOpen, setAddUnitOpen] = useState(false);
  const [newUnitName, setNewUnitName] = useState("");
  const [addingToRow, setAddingToRow] = useState(0);

  const syncRows = (next: UnitRow[]) => {
    setUnitRows(next);
    setForm(prev => ({
      ...prev,
      unit:         next[0]?.unit    || "",
      barcode:      next[0]?.barcode || "",
      unit2:        next[1]?.unit    || "",
      barcode2:     next[1]?.barcode || "",
      convFactor2:  next[1]?.conv    || "1",
      unit3:        next[2]?.unit    || "",
      barcode3:     next[2]?.barcode || "",
      convFactor3:  next[2]?.conv    || "1",
      unitsJson:    next.length > 1 ? JSON.stringify(next) : "",
    }));
  };
  const updateUnitRow = (idx: number, field: keyof UnitRow, value: string) =>
    syncRows(unitRows.map((r, i) => i === idx ? { ...r, [field]: value } : r));
  const addUnitRow = () => {
    syncRows([...unitRows, { unit: "", conv: "1", barcode: "" }]);
  };
  const removeUnitRow = (idx: number) => {
    if (unitRows.length <= 1) return;
    syncRows(unitRows.filter((_, i) => i !== idx));
  };
  const handleQuickAddUnit = async () => {
    if (!newUnitName.trim()) return;
    try {
      const u = await createUnitMutation.mutateAsync({ name: newUnitName.trim() });
      await refetchUnits();
      updateUnitRow(addingToRow, "unit", u.name);
      setNewUnitName("");
      setAddUnitOpen(false);
    } catch {
      toast.error("فشل إضافة الوحدة");
    }
  };

  // ── Categories dynamic rows ───────────────────────────────────────────────
  const createCatMutation = trpc.categories.create.useMutation();
  const [catRows, setCatRows] = useState<string[]>(() => {
    const saved = readSavedRows<string>(form.catsJson);
    if (saved) return saved;
    const rows: string[] = [form.category1 || ""];
    if (form.category2) rows.push(form.category2);
    if (form.category3) rows.push(form.category3);
    return rows;
  });
  const [addCatOpen, setAddCatOpen] = useState(false);
  const [newCatName, setNewCatName] = useState("");
  const [addingToCatRow, setAddingToCatRow] = useState(0);

  const syncCatRows = (next: string[]) => {
    setCatRows(next);
    setForm(prev => ({
      ...prev,
      category1: next[0] || "",
      category2: next[1] || "",
      category3: next[2] || "",
      catsJson:  next.length > 1 ? JSON.stringify(next) : "",
    }));
  };
  const updateCatRow = (idx: number, value: string) =>
    syncCatRows(catRows.map((r, i) => i === idx ? value : r));
  const addCatRow = () => {
    syncCatRows([...catRows, ""]);
  };
  const removeCatRow = (idx: number) => {
    if (catRows.length <= 1) return;
    syncCatRows(catRows.filter((_, i) => i !== idx));
  };
  const handleQuickAddCat = async () => {
    if (!newCatName.trim()) return;
    try {
      const c = await createCatMutation.mutateAsync({ name: newCatName.trim() });
      await trpcUtils.categories.list.invalidate();
      updateCatRow(addingToCatRow, c.name);
      setNewCatName("");
      setAddCatOpen(false);
    } catch {
      toast.error("فشل إضافة الفئة");
    }
  };

  // ── Extra description dynamic rows ───────────────────────────────────────
  const [extRows, setExtRows] = useState<{ desc: string; val: string }[]>(() => {
    const rows: { desc: string; val: string }[] = [];
    for (let i = 1; i <= 6; i++) {
      const d = (form as any)[`extDesc${i}`] ?? "";
      const v = (form as any)[`extVal${i}`] ?? "";
      if (i === 1 || d || v) rows.push({ desc: d, val: v });
    }
    return rows.length ? rows : [{ desc: "", val: "" }];
  });

  const syncExtRows = (next: { desc: string; val: string }[]) => {
    setExtRows(next);
    const patch: Partial<ProductForm> = {};
    for (let i = 1; i <= 6; i++) {
      (patch as any)[`extDesc${i}`] = next[i - 1]?.desc ?? "";
      (patch as any)[`extVal${i}`] = next[i - 1]?.val ?? "";
    }
    setForm(prev => ({ ...prev, ...patch }));
  };
  const updateExtRow = (idx: number, field: "desc" | "val", value: string) =>
    syncExtRows(extRows.map((r, i) => i === idx ? { ...r, [field]: value } : r));
  const addExtRow = () => syncExtRows([...extRows, { desc: "", val: "" }]);
  const removeExtRow = (idx: number) => {
    if (extRows.length <= 1) return;
    syncExtRows(extRows.filter((_, i) => i !== idx));
  };

  const { data: stockRows = [], isLoading: loadingStock } = trpc.reports.stockByWarehouse.useQuery(
    undefined,
    { enabled: isEdit && activeTab === "qty" }
  );
  const stockData = useMemo(() => {
    const rows = (stockRows as Array<{
      productId: number;
      warehouseId: number | null;
      warehouseName: string;
      totalQuantity: string | number;
      costPrice: string | number;
    }>).filter((row) => row.productId === productId);
    const total = rows.reduce((sum, row) => sum + Number(row.totalQuantity ?? 0), 0);
    const avgCost = total
      ? rows.reduce((sum, row) => sum + Number(row.totalQuantity ?? 0) * Number(row.costPrice ?? 0), 0) / total
      : 0;
    return {
      total,
      avgCost,
      rows: rows.map((row) => ({
        warehouseId: row.warehouseId ?? row.warehouseName,
        warehouseName: row.warehouseName,
        quantity: row.totalQuantity,
      })),
    };
  }, [productId, stockRows]);
  let costsData: {
    lastVoucherDate?: Date | string;
    lastSupplierName?: string;
    lastCost?: string | number;
    prevCost?: string | number;
    avgCost?: string | number;
    lastOrderCost?: string | number;
    standardCost?: string | number;
  } | undefined;
  const loadingCosts = false;
  const set = (key: keyof ProductForm, val: string | boolean) => {
    if (!readOnly) setForm({ ...form, [key]: val });
  };

  const tabs = [
    { id: "main", label: "النافذة الرئيسية" },
    { id: "extra", label: "وصف إضافي" },
    { id: "prices", label: "الأسعار" },
    { id: "costs", label: "التكاليف" },
    { id: "qty", label: "كميات" },
    { id: "attributes", label: "الخصائص والتركيبات" },
    { id: "stats", label: "إحصائيات" },
  ].filter(tab => !hides(({ extra: "prod_extra", prices: "prod_prices", costs: "prod_cost", qty: "prod_qty", stats: "prod_stats" } as Record<string, string>)[tab.id] ?? ""));

  const groupName = groups?.find(g => g.id === Number(form.groupId))?.name;

  return (
    <div className="product-card-classic flex flex-col h-full" dir="rtl">
      {/* شريط التبويبات — نفس ألوان نافذة دفاتر المستندات */}
      <div
        className="product-tabs flex flex-wrap flex-shrink-0 overflow-x-auto"
        style={{ background: "var(--tone-F2F0EC)", borderBottom: "1px solid var(--tone-D8D3C8)", paddingRight: 7 }}
      >
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className="product-tab-button whitespace-nowrap transition-colors"
            style={{
              padding: "6px 12px 5px",
              fontSize: 10,
              fontWeight: activeTab === tab.id ? 700 : 500,
              background: activeTab === tab.id ? "var(--tone-F2F0EC)" : "transparent",
              color: activeTab === tab.id ? "#315f88" : "#62676c",
              border: "none",
              borderLeft: "1px solid var(--tone-D8D3C8)",
              borderBottom: activeTab === tab.id ? "2px solid var(--tone-F2F0EC)" : "2px solid transparent",
              marginBottom: -1,
              cursor: "pointer",
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <fieldset
        disabled={readOnly}
        className="product-card-body flex-1 min-h-0 overflow-auto min-w-0 border-0 p-0 m-0"
      >

      {/* شريط المعلومات الثابت */}
      {(form.name || form.sku) && (
        <div className="flex-shrink-0 bg-slate-50 dark:bg-slate-800/60 border-b border-[#DEDCDA] dark:border-slate-700 px-4 py-1.5 flex items-center gap-3 flex-wrap">
          <div className="flex flex-col leading-tight">
            <span className="font-bold text-sm text-slate-800 dark:text-slate-100">{form.name || "—"}</span>
            {form.nameEn && <span className="text-xs text-slate-500 dark:text-slate-400">{form.nameEn}</span>}
          </div>
          {form.sku && (
            <span className="text-xs bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 px-2 py-0.5 rounded font-mono">{form.sku}</span>
          )}
          {groupName && (
            <span className="text-xs bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 px-2 py-0.5 rounded">{groupName}</span>
          )}
          {form.itemType && (
            <span className="text-xs bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 px-2 py-0.5 rounded">{form.itemType}</span>
          )}
        </div>
      )}

      {/* ── الصف الثابت: مواصفات + نوع (يظهر في كل التبويبات) ── */}
      <div className="flex-shrink-0 border-b border-[#BEBEBE] dark:border-slate-600 text-sm">
        <div className="flex">

          {/* يمين: مواصفات — الكود، اسم 1، اسم 2 */}
          <div className="flex-1 border-l border-[#BEBEBE] dark:border-slate-600">
            <div className="bg-[var(--tone-EDE7DF)] dark:bg-blue-900/20 px-2 py-0.5 border-b border-[#BEBEBE] dark:border-slate-600 text-center">
              <span className="text-xs font-semibold text-blue-800 dark:text-blue-300">مواصفات</span>
            </div>
            {/* الكود */}
            {(() => {
              const selGroup = form.groupId ? leafGroups.find(g => String(g.id) === form.groupId) : null;
              const autoNum = selGroup?.autoNumbering ?? false;
              return (
                <div className="flex border-b border-[#DEDCDA] dark:border-slate-700">
                  <div className="w-24 shrink-0 bg-[var(--tone-F0EDE8)] dark:bg-slate-800 px-2 flex items-center border-l border-[#BEBEBE] dark:border-slate-700">
                    <span className="text-xs text-slate-600 dark:text-slate-400">الكود</span>
                  </div>
                  <div className="flex-1 px-1 py-0.5 relative">
                    {skuLoading && (
                      <div className="absolute inset-0 flex items-center justify-center z-10 bg-white/70 dark:bg-slate-800/70 rounded">
                        <div className="w-3 h-3 border border-blue-500 border-t-transparent rounded-full animate-spin" />
                      </div>
                    )}
                    <CInput
                      ref={skuRef}
                      value={form.sku}
                      onChange={(v) => { if (!autoNum || isEdit) set("sku", v); }}
                      placeholder={autoNum && !isEdit ? "يُولَّد تلقائياً..." : "SKU-001"}
                      className={`w-full ${autoNum && !isEdit ? "bg-slate-100 dark:bg-slate-700 text-blue-700 dark:text-blue-300 font-mono font-semibold cursor-not-allowed" : ""}`}
                      readOnly={autoNum && !isEdit}
                      hasError={fieldErrors?.sku}
                    />
                  </div>
                </div>
              );
            })()}
            {/* اسم 1 */}
            <div className="flex border-b border-[#DEDCDA] dark:border-slate-700">
              <div className="w-24 shrink-0 bg-[var(--tone-F0EDE8)] dark:bg-slate-800 px-2 flex items-center border-l border-[#BEBEBE] dark:border-slate-700">
                <span className="text-xs text-slate-600 dark:text-slate-400">إسم 1</span>
              </div>
              <div className="flex-1 px-1 py-0.5">
                <CInput ref={nameRef} value={form.name} onChange={(v) => set("name", v)} placeholder="اسم الصنف بالعربية" className="w-full" hasError={fieldErrors?.name} />
              </div>
            </div>
            {/* اسم 2 */}
            <div className="flex">
              <div className="w-24 shrink-0 bg-[var(--tone-F0EDE8)] dark:bg-slate-800 px-2 flex items-center border-l border-[#BEBEBE] dark:border-slate-700">
                <span className="text-xs text-slate-600 dark:text-slate-400">إسم 2</span>
              </div>
              <div className="flex-1 px-1 py-0.5">
                <CInput value={form.name2} onChange={(v) => set("name2", v)} placeholder="English Name" dir="ltr" className="w-full" />
              </div>
            </div>
          </div>

          {/* يسار: نوع السجل، رقم المجموعة، الصنف الرئيسي */}
          <div className="w-72 shrink-0">
            <div className="bg-[var(--tone-EDE7DF)] dark:bg-blue-900/20 px-2 py-0.5 border-b border-[#BEBEBE] dark:border-slate-600 text-center">
              <span className="text-xs font-semibold text-blue-800 dark:text-blue-300">نوع</span>
            </div>
            {/* نوع السجل */}
            <div className="flex border-b border-[#DEDCDA] dark:border-slate-700">
              <div className="w-28 shrink-0 bg-[var(--tone-F0EDE8)] dark:bg-slate-800 px-2 flex items-center border-l border-[#BEBEBE] dark:border-slate-700">
                <span className="text-xs text-slate-600 dark:text-slate-400">نوع السجل</span>
              </div>
              <div className="flex-1 px-1 py-0.5">
                <select value={form.itemType} onChange={(e) => set("itemType", e.target.value)}
                  className="h-6 w-full text-sm border border-slate-300 dark:border-slate-600 rounded px-1 bg-white dark:bg-slate-800 focus:outline-none focus:border-blue-500">
                  <option value="مخزون">مخزون</option>
                  <option value="خدمة">خدمة</option>
                  <option value="تجميع">تجميع</option>
                  <option value="صنف مصنوع">صنف مصنوع</option>
                  <option value="تصنيع المخزون">تصنيع المخزون</option>
                  <option value="تصنيع للعميل">تصنيع للعميل</option>
                  <option value="صنف مصنع">صنف مصنع</option>
                </select>
              </div>
            </div>
            {/* رقم المجموعة */}
            <div className="flex border-b border-[#DEDCDA] dark:border-slate-700">
              <div className="w-28 shrink-0 bg-[var(--tone-F0EDE8)] dark:bg-slate-800 px-2 flex items-center border-l border-[#BEBEBE] dark:border-slate-700">
                <span className="text-xs text-slate-600 dark:text-slate-400">رقم المجموعة</span>
              </div>
              <div className="flex-1 px-1 py-0.5">
                <select
                  value={form.groupId || "none"}
                  onChange={(e) => handleGroupSelect(e.target.value === "none" ? "" : e.target.value)}
                  disabled={skuLoading}
                  className="h-6 w-full text-sm border border-slate-300 dark:border-slate-600 rounded px-1 bg-white dark:bg-slate-800 focus:outline-none focus:border-blue-500 disabled:opacity-60"
                >
                  <option value="none">-- بدون --</option>
                  {leafGroups.map(g => (
                    <option key={g.id} value={String(g.id)}>
                      {g.groupCode ? `[${g.groupCode}] ` : ""}{g.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {/* الصنف الرئيسي */}
            <div className="flex">
              <div className="w-28 shrink-0 bg-[var(--tone-F0EDE8)] dark:bg-slate-800 px-2 flex items-center border-l border-[#BEBEBE] dark:border-slate-700">
                <span className="text-xs text-slate-600 dark:text-slate-400">الصنف الرئيسي</span>
              </div>
              <div className="flex-1 px-1 py-0.5">
                <CInput value={form.parentItem} onChange={(v) => set("parentItem", v)} placeholder="" className="w-full" />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* محتوى التبويبات */}
        <div className="product-card-content flex-1 overflow-y-auto p-4">

        {activeTab === "main" && <PosFields visible={form.posVisible} category={form.posCategoryId} negative={form.negativeStock} readOnly={readOnly} onChange={values => setForm(f => ({ ...f, ...values }))} />}
        {activeTab === "attributes" && productId && <ProductCombo productId={productId} readOnly={readOnly} />}
        {activeTab === "attributes" && (productId ? <ProductAttributes productId={productId} readOnly={readOnly} /> : <fieldset className="mb-2 rounded border border-slate-200 p-3 text-xs dark:border-slate-700"><legend className="px-1 font-semibold">الخصائص والمتغيرات</legend><p className="text-muted-foreground">احفظ الصنف أولًا، ثم أضف خصائصه (مثل الإضافات أو المقاس واللون) من هنا.</p></fieldset>)}
        {/* ===== التبويب 1: النافذة الرئيسية ===== */}
        {activeTab === "main" && (
          <div className="space-y-0 border border-[#BEBEBE] dark:border-slate-600 rounded overflow-hidden text-sm">

            {/* ── جدول الوحدات والباركود (ديناميكي) ── */}
            <div className="border-b border-[#BEBEBE] dark:border-slate-600">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-[var(--tone-EDE7DF)] dark:bg-slate-800 border-b border-[#BEBEBE] dark:border-slate-600">
                    <th className="text-center px-2 py-0.5 text-xs font-semibold text-slate-600 dark:text-slate-400 w-8 border-l border-[#BEBEBE] dark:border-slate-600">#</th>
                    <th className="text-right px-2 py-0.5 text-xs font-semibold text-slate-600 dark:text-slate-400 border-l border-[#BEBEBE] dark:border-slate-600">وحدة</th>
                    <th className="text-center px-2 py-0.5 text-xs font-semibold text-slate-600 dark:text-slate-400 w-28 border-l border-[#BEBEBE] dark:border-slate-600">م. تحويل</th>
                    <th className="text-right px-2 py-0.5 text-xs font-semibold text-slate-600 dark:text-slate-400 border-l border-[#BEBEBE] dark:border-slate-600">باركود</th>
                    <th className="w-8 border-l border-[#BEBEBE] dark:border-slate-600"></th>
                  </tr>
                </thead>
                <tbody>
                  {unitRows.map((row, idx) => (
                    <tr key={idx} className="border-b border-[#DEDCDA] dark:border-slate-700">
                      {/* رقم */}
                      <td className="text-center px-2 py-0.5 text-xs font-semibold text-slate-500 bg-[var(--tone-F5F0E8)] dark:bg-slate-800/50 border-l border-[#DEDCDA] dark:border-slate-700">
                        {idx + 1}
                      </td>
                      {/* اختيار الوحدة */}
                      <td className="px-1 py-0.5 border-l border-[#DEDCDA] dark:border-slate-700">
                        <div className="flex items-center gap-1">
                          <select
                            value={row.unit}
                            onChange={(e) => updateUnitRow(idx, "unit", e.target.value)}
                            className="h-6 flex-1 text-sm border border-slate-300 dark:border-slate-600 rounded px-1 bg-white dark:bg-slate-800 focus:outline-none focus:border-blue-500"
                          >
                            <option value="">-- اختر --</option>
                            {row.unit && !unitsList?.some(u => u.name === row.unit) && <option value={row.unit}>{row.unit}</option>}
                            {unitsList?.map(u => (
                              <option key={u.id} value={u.name}>{u.name}</option>
                            ))}
                          </select>
                          <button
                            type="button"
                            title="إضافة وحدة جديدة"
                            onClick={() => { setAddingToRow(idx); setNewUnitName(""); setAddUnitOpen(true); }}
                            className="h-6 w-6 shrink-0 flex items-center justify-center rounded border border-blue-300 dark:border-blue-600 bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-blue-800/40 text-sm font-bold"
                          >+</button>
                        </div>
                      </td>
                      {/* معامل التحويل */}
                      <td className="px-1 py-0.5 border-l border-[#DEDCDA] dark:border-slate-700">
                        {idx === 0
                          ? <CInput value="1.000" readOnly className="w-full text-center bg-slate-50 dark:bg-slate-700 text-slate-500" />
                          : <CInput value={row.conv} onChange={(v) => updateUnitRow(idx, "conv", v)} type="number" className="w-full text-center" />
                        }
                      </td>
                      {/* باركود */}
                      <td className="px-1 py-0.5 border-l border-[#DEDCDA] dark:border-slate-700">
                        <CInput value={row.barcode} onChange={(v) => updateUnitRow(idx, "barcode", v)} placeholder="" dir="ltr" className="w-full" />
                      </td>
                      {/* حذف */}
                      <td className="px-1 py-0.5 text-center border-l border-[#DEDCDA] dark:border-slate-700">
                        {unitRows.length > 1 ? (
                          <button
                            type="button"
                            onClick={() => removeUnitRow(idx)}
                            className="h-6 w-6 flex items-center justify-center rounded text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30 mx-auto"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        ) : <span className="block w-6" />}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {/* زر إضافة وحدة أخرى */}
              <button
                type="button"
                onClick={addUnitRow}
                className="w-full flex items-center justify-center gap-1 py-1.5 text-xs text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-slate-700/50 border-t border-dashed border-[#BEBEBE] dark:border-slate-600 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                إضافة وحدة أخرى
              </button>
            </div>

            {/* ── Dialog إضافة وحدة جديدة ── */}
            <Dialog open={addUnitOpen} onOpenChange={setAddUnitOpen}>
              <DialogContent className="max-w-sm" dir="rtl">
                <DialogHeader>
                  <DialogTitle className="text-right">إضافة وحدة جديدة</DialogTitle>
                </DialogHeader>
                <div className="space-y-3 pt-2">
                  <input
                    type="text"
                    value={newUnitName}
                    onChange={(e) => setNewUnitName(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleQuickAddUnit()}
                    placeholder="اسم الوحدة (مثال: كرتون، لتر، كيلو...)"
                    autoFocus
                    className="w-full h-9 text-sm border border-slate-300 dark:border-slate-600 rounded px-3 bg-white dark:bg-slate-800 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                  />
                  <div className="flex gap-2 justify-end">
                    <Button variant="outline" size="sm" onClick={() => setAddUnitOpen(false)}>إلغاء</Button>
                    <Button
                      size="sm"
                      onClick={handleQuickAddUnit}
                      disabled={!newUnitName.trim() || createUnitMutation.isPending}
                    >
                      {createUnitMutation.isPending ? "جاري الحفظ..." : "حفظ"}
                    </Button>
                  </div>
                </div>
              </DialogContent>
            </Dialog>

            {/* ── الصف السفلي: فئات | مواصفات تفصيلية ── */}
            <div className="flex border-b border-[#BEBEBE] dark:border-slate-600">

              {/* يمين: فئات — نظام ديناميكي مطابق للوحدات */}
              <div className="w-80 shrink-0 border-l border-slate-300 dark:border-slate-600 flex flex-col">
                <div className="bg-[var(--tone-EDE7DF)] dark:bg-blue-900/20 px-2 py-0.5 border-b border-[#BEBEBE] dark:border-slate-600 text-center">
                  <span className="text-xs font-semibold text-blue-800 dark:text-blue-300">فئات</span>
                </div>
                <table className="w-full text-sm">
                  <tbody>
                    {catRows.map((cat, idx) => (
                      <tr key={idx} className="border-b border-[#DEDCDA] dark:border-slate-700">
                        {/* رقم */}
                        <td className="text-center px-2 py-0.5 text-xs font-semibold text-slate-500 bg-[var(--tone-F5F0E8)] dark:bg-slate-800/50 border-l border-[#DEDCDA] dark:border-slate-700 w-8">
                          {idx + 1}
                        </td>
                        {/* اختيار الفئة */}
                        <td className="px-1 py-0.5 border-l border-[#DEDCDA] dark:border-slate-700">
                          <div className="flex items-center gap-1">
                            <select
                              value={cat}
                              onChange={(e) => updateCatRow(idx, e.target.value)}
                              className="h-6 flex-1 text-sm border border-slate-300 dark:border-slate-600 rounded px-1 bg-white dark:bg-slate-800 focus:outline-none focus:border-blue-500"
                            >
                              <option value="">-- اختر --</option>
                              {categories?.map((c) => (
                                <option key={c.id} value={c.name}>{c.name}</option>
                              ))}
                            </select>
                            <button
                              type="button"
                              title="إضافة فئة جديدة"
                              onClick={() => { setAddingToCatRow(idx); setNewCatName(""); setAddCatOpen(true); }}
                              className="h-6 w-6 shrink-0 flex items-center justify-center rounded border border-blue-300 dark:border-blue-600 bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-blue-800/40 text-sm font-bold"
                            >+</button>
                          </div>
                        </td>
                        {/* حذف */}
                        <td className="px-1 py-0.5 text-center w-8">
                          {catRows.length > 1 ? (
                            <button
                              type="button"
                              onClick={() => removeCatRow(idx)}
                              className="h-6 w-6 flex items-center justify-center rounded text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30 mx-auto"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          ) : <span className="block w-6" />}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {/* زر إضافة فئة أخرى */}
                <button
                  type="button"
                  onClick={addCatRow}
                  className="w-full flex items-center justify-center gap-1 py-1.5 text-xs text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-slate-700/50 border-t border-dashed border-[#BEBEBE] dark:border-slate-600 transition-colors mt-auto"
                >
                  <Plus className="w-3.5 h-3.5" />
                  إضافة فئة أخرى
                </button>

                {/* Dialog إضافة فئة جديدة */}
                <Dialog open={addCatOpen} onOpenChange={setAddCatOpen}>
                  <DialogContent className="max-w-sm" dir="rtl">
                    <DialogHeader>
                      <DialogTitle className="text-right">إضافة فئة جديدة</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-3 pt-2">
                      <input
                        type="text"
                        value={newCatName}
                        onChange={(e) => setNewCatName(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && handleQuickAddCat()}
                        placeholder="اسم الفئة (مثال: إلكترونيات، مواد بناء...)"
                        autoFocus
                        className="w-full h-9 text-sm border border-slate-300 dark:border-slate-600 rounded px-3 bg-white dark:bg-slate-800 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                      />
                      <div className="flex gap-2 justify-end">
                        <Button variant="outline" size="sm" onClick={() => setAddCatOpen(false)}>إلغاء</Button>
                        <Button
                          size="sm"
                          onClick={handleQuickAddCat}
                          disabled={!newCatName.trim() || createCatMutation.isPending}
                        >
                          {createCatMutation.isPending ? "جاري الحفظ..." : "حفظ"}
                        </Button>
                      </div>
                    </div>
                  </DialogContent>
                </Dialog>
              </div>

              {/* يسار: مواصفات تفصيلية */}
              <div className="flex-1">
                <div className="bg-[var(--tone-EDE7DF)] dark:bg-blue-900/20 px-2 py-0.5 border-b border-[#BEBEBE] dark:border-slate-600 text-center">
                  <span className="text-xs font-semibold text-blue-800 dark:text-blue-300">مواصفات</span>
                </div>
                {[
                  { label: "الرقم المميز", key: "distinguishNo", type: "text" },
                  { label: "وزن", key: "weight", type: "number" },
                  { label: "مقاس", key: "size", type: "text" },
                  { label: "نوع الكود", key: "colorCode", type: "text" },
                  { label: "لون", key: "colorCode", type: "text" },
                  { label: "حجم", key: "itemSize", type: "text" },
                ].map((r, i) => (
                  <div key={`${r.key}-${i}`} className={`flex ${i < 5 ? "border-b border-[#DEDCDA] dark:border-slate-700" : ""}`}>
                    <div className="w-28 shrink-0 bg-[var(--tone-F0EDE8)] dark:bg-slate-800 px-2 flex items-center border-l border-[#BEBEBE] dark:border-slate-700">
                      <span className="text-xs text-slate-600 dark:text-slate-400">{r.label}</span>
                    </div>
                    <div className="flex-1 px-1 py-0.5">
                      <CInput value={(form as any)[r.key]} onChange={(v) => set(r.key as keyof ProductForm, v)} type={r.type} placeholder="" className="w-full" />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* ── نوع الضريبة ── */}
            <div className="flex">
              <div className="flex-1 border-l border-slate-300 dark:border-slate-600 flex">
                <div className="w-36 shrink-0 bg-[var(--tone-F0EDE8)] dark:bg-slate-800 px-2 flex items-center border-l border-[#BEBEBE] dark:border-slate-700">
                  <span className="text-xs text-slate-600 dark:text-slate-400">نوع الضريبة</span>
                </div>
                <div className="flex-1 px-1 py-0.5">
                  <Select
                    value={form.taxId || "none"}
                    onValueChange={(value) => {
                      const selectedTax = supportedTaxes.find(tax => String(tax.id) === value);
                      setForm(current => ({
                        ...current,
                        taxId: value === "none" ? "" : value,
                        vatRate: selectedTax?.valueType === "percentage"
                          ? String(selectedTax.value)
                          : current.vatRate,
                      }));
                    }}
                  >
                    <SelectTrigger className="h-7 text-xs">
                      <SelectValue placeholder="اختر ضريبة فعّالة" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">بدون ضريبة</SelectItem>
                      {supportedTaxes.map(tax => (
                        <SelectItem key={tax.id} value={String(tax.id)}>
                          {tax.name} ({tax.code}) — {tax.valueType === "percentage" ? `${tax.value}%` : tax.value}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>

          </div>
        )}

        {/* ===== سياسة التأسيس (تظهر في جميع التبويبات) ===== */}
        {activeTab === "main" && (
          <div className="px-3 py-2 border-t border-slate-200 dark:border-slate-700">
            <FoundationPolicyPanel
              recordPolicy={form.recordPolicy}
              foundationKey={form.foundationKey || null}
              includeInFoundation={form.includeInFoundation}
              onChange={(policy, include) => setForm(f => ({ ...f, recordPolicy: policy, includeInFoundation: include }))}
            />
          </div>
        )}

        {/* ===== التبويب 2: وصف إضافي ===== */}
        {activeTab === "extra" && (
          <div className="flex gap-3 h-full">

            {/* العمود الأيسر: وصف + جدول مضغوط */}
            <div className="flex-1 flex flex-col gap-3 min-w-0">
              {/* الوصف */}
              <div className="border border-slate-200 dark:border-slate-700 rounded">
                <div className="bg-slate-100 dark:bg-slate-800 px-3 py-1 border-b border-[#DEDCDA] dark:border-slate-700">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">الوصف</span>
                </div>
                <div className="p-2">
                  <Textarea
                    value={form.description}
                    onChange={(e) => set("description", e.target.value)}
                    rows={2}
                    className="text-sm border border-slate-300 dark:border-slate-600 rounded px-2 py-0.5 bg-white dark:bg-slate-800 focus:outline-none focus:border-blue-500 resize-none w-full"
                    placeholder="وصف الصنف..."
                  />
                </div>
              </div>

              {/* جدول الأوصاف الإضافية — مضغوط */}
              <div className="border border-slate-200 dark:border-slate-700 rounded overflow-hidden">
                <div className="bg-blue-50 dark:bg-blue-900/20 px-3 py-0.5 border-b border-[#DEDCDA] dark:border-slate-700 text-center">
                  <span className="text-xs font-semibold text-blue-700 dark:text-blue-300">وصف إضافي</span>
                </div>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-[var(--tone-F0EDE8)] dark:bg-slate-800/50 border-b border-[#BEBEBE] dark:border-slate-700">
                      <th className="text-center px-1 py-0.5 font-semibold text-slate-500 w-6 border-l border-[#DEDCDA] dark:border-slate-700">#</th>
                      <th className="text-right px-2 py-0.5 font-semibold text-slate-600 dark:text-slate-400 border-l border-[#DEDCDA] dark:border-slate-700">وصف إضافي</th>
                      <th className="w-6"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {extRows.map((row, idx) => (
                      <tr key={idx} className="border-b border-[#DEDCDA] dark:border-slate-700">
                        <td className="text-center px-1 py-0.5 font-semibold text-slate-500 bg-[var(--tone-F5F0E8)] dark:bg-slate-800/50 border-l border-[#DEDCDA] dark:border-slate-700 w-6">
                          {idx + 1}
                        </td>
                        {/* وصف إضافي */}
                        <td className="px-1 py-0.5 border-l border-[#DEDCDA] dark:border-slate-700">
                          <input
                            type="text"
                            value={row.desc}
                            onChange={(e) => updateExtRow(idx, "desc", e.target.value)}
                            placeholder={`وصف إضافي ${idx + 1}`}
                            className="h-6 w-full text-xs border border-slate-300 dark:border-slate-600 rounded px-1 bg-white dark:bg-slate-800 focus:outline-none focus:border-blue-500"
                          />
                        </td>
                        <td className="px-1 py-0.5 text-center w-6">
                          {extRows.length > 1 ? (
                            <button type="button" onClick={() => removeExtRow(idx)}
                              className="h-5 w-5 flex items-center justify-center rounded text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30 mx-auto">
                              <Trash2 className="w-3 h-3" />
                            </button>
                          ) : <span className="block w-5" />}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <button type="button" onClick={addExtRow}
                  className="w-full flex items-center justify-center gap-1 py-1 text-xs text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-slate-700/50 border-t border-dashed border-[#BEBEBE] dark:border-slate-600 transition-colors">
                  <Plus className="w-3 h-3" />
                  إضافة وصف إضافي
                </button>
              </div>
            </div>

            {/* العمود الأيمن: صورة الصنف */}
            <div className="w-72 shrink-0 flex flex-col">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400 block mb-1">صورة الصنف</span>
              {/* مربع الصورة */}
              <div className="relative flex-1 flex flex-col border-2 border-dashed border-slate-300 dark:border-slate-600 rounded-lg bg-slate-50 dark:bg-slate-800 overflow-hidden min-h-[200px]">
                {/* الصورة أو الأيقونة */}
                <div className="flex-1 flex items-center justify-center">
                  {imagePreview ? (
                    <img src={imagePreview} alt="صورة الصنف" className="w-full h-full object-contain absolute inset-0" />
                  ) : (
                    <div className="flex flex-col items-center gap-1 text-slate-300 dark:text-slate-600">
                      <svg xmlns="http://www.w3.org/2000/svg" className="w-14 h-14" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                      </svg>
                      <span className="text-xs">لا توجد صورة</span>
                    </div>
                  )}
                </div>
                {imagePreview?.startsWith("data:") && <p role="status" className="relative z-10 bg-amber-100 px-2 py-1 text-center text-xs font-semibold text-amber-900">الصورة لم تُحفظ بعد. اضغط «حفظ».</p>}
                {/* شريط الأزرار السفلي */}
                <div className="relative z-10 flex items-center justify-center gap-1 p-1.5 bg-white/80 dark:bg-slate-900/80 border-t border-slate-200 dark:border-slate-700 backdrop-blur-sm">
                  {/* رفع */}
                  <label htmlFor="product-image-upload"
                    className="flex items-center gap-1 px-3 py-1 text-xs font-medium rounded cursor-pointer bg-blue-600 hover:bg-blue-700 text-white transition-colors">
                    <svg xmlns="http://www.w3.org/2000/svg" className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                    </svg>
                    رفع
                  </label>
                  {/* حذف */}
                  <button type="button" onClick={() => setImagePreview(null)}
                    disabled={!imagePreview}
                    className="flex items-center gap-1 px-3 py-1 text-xs font-medium rounded bg-red-500 hover:bg-red-600 text-white transition-colors disabled:opacity-30 disabled:cursor-not-allowed">
                    <svg xmlns="http://www.w3.org/2000/svg" className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                    حذف
                  </button>
                  {/* فتح */}
                  <button type="button"
                    disabled={!imagePreview}
                    onClick={() => imagePreview && window.open(imagePreview, "_blank")}
                    className="flex items-center gap-1 px-3 py-1 text-xs font-medium rounded bg-slate-600 hover:bg-slate-700 text-white transition-colors disabled:opacity-30 disabled:cursor-not-allowed">
                    <svg xmlns="http://www.w3.org/2000/svg" className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
                    </svg>
                    فتح
                  </button>
                </div>
              </div>
              <input id="product-image-upload" type="file" accept="image/*" className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  e.target.value = "";
                  smallerPicture(file, 500).then(image => { setImagePreview(image); if (productId) onPicture?.(image); }, () => toast.error("الملف ليس صورة"));
                }} />
            </div>

          </div>
        )}

        {/* ===== التبويب 3: الأسعار ===== */}
        {activeTab === "prices" && (
          <div className="space-y-4">
            {productId && <BranchPrices productId={productId} salePrice={form.salePrice} readOnly={readOnly} />}
            {productId && <ProductDiscount key={productId} productId={productId} readOnly={readOnly} />}
            {/* جدول الأسعار */}
            <div className="border border-slate-200 dark:border-slate-700 rounded">
              <div className="bg-[var(--tone-EBE7DF)] dark:bg-slate-800 px-3 py-1.5 border-b border-[#CFCFCF] dark:border-slate-700">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">جدول الأسعار</span>
              </div>
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-[var(--tone-F0EDE8)] dark:bg-slate-800/50 border-b border-[#BEBEBE] dark:border-slate-700">
                    <th className="text-right px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400">نوع السعر</th>
                    <th className="text-right px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 w-40">السعر</th>
                    <th className="text-center px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 w-24">يشمل ضريبة</th>
                    <th className="text-right px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 w-24">الوحدة</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    { label: "سعر البيع 1 (الأساسي)", field: "salePrice", taxField: "price1Tax" },
                    { label: "سعر البيع 2", field: "salePrice2", taxField: "price2Tax" },
                    { label: "سعر البيع 3", field: "salePrice3", taxField: "price3Tax" },
                    { label: "سعر البيع 4", field: "salePrice4", taxField: "price4Tax" },
                    { label: "سعر البيع 5", field: "salePrice5", taxField: "price5Tax" },
                    { label: "سعر الجملة", field: "wholesalePrice", taxField: "wholesaleTax" },
                  ].map((row) => (
                    <tr key={row.field} className="border-b border-slate-100 dark:border-slate-700/50">
                      <td className="px-3 py-1.5 text-sm text-slate-700 dark:text-slate-300">{row.label}</td>
                      <td className="px-3 py-1.5">
                        <CInput
                          value={(form as any)[row.field]}
                          onChange={(v) => set(row.field as keyof ProductForm, v)}
                          type="number"
                          className="w-full"
                        />
                      </td>
                      <td className="px-3 py-1.5 text-center">
                        <input
                          type="checkbox"
                          checked={(form as any)[row.taxField]}
                          onChange={(e) => set(row.taxField as keyof ProductForm, e.target.checked)}
                          className="w-4 h-4 accent-blue-600 cursor-pointer"
                        />
                      </td>
                      <td className="px-3 py-1.5 text-xs text-slate-500">{form.unit || "قطعة"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* أقل سعر بيع وقواعد التسعير */}
            <div className="border border-slate-200 dark:border-slate-700 rounded">
              <div className="bg-[var(--tone-EBE7DF)] dark:bg-slate-800 px-3 py-1.5 border-b border-[#CFCFCF] dark:border-slate-700">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">قواعد التسعير</span>
              </div>
              <div className="p-3 grid grid-cols-3 gap-3">
                <CField label="أقل سعر بيع (الحد الأدنى)">
                  <CInput value={form.minSalePrice} onChange={(v) => set("minSalePrice", v)} type="number" placeholder="0" />
                </CField>
                <CField label="خطة التسعير">
                  <CInput value={form.pricingPlan} onChange={(v) => set("pricingPlan", v)} placeholder="اختياري" />
                </CField>
                <div className="flex items-end gap-2 pb-0.5">
                  <Switch
                    checked={form.priceIncludesTax}
                    onCheckedChange={(v) => set("priceIncludesTax", v)}
                    id="priceIncludesTax"
                  />
                  <label htmlFor="priceIncludesTax" className="text-sm cursor-pointer">الأسعار تشمل الضريبة (افتراضي)</label>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ===== التبويب 4: التكاليف ===== */}
        {activeTab === "costs" && (
          <div className="space-y-3">
            <div className="flex items-start gap-2 rounded border border-amber-300/60 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-700/50 dark:bg-amber-950/20 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <p>
                سجل تاريخ التكلفة التفصيلي غير متاح حاليًا؛ لا توجد عملية خادم معتمدة لهذا التقرير في هذا الإصدار.
                القيم التالية هي حقول الصنف المحفوظة فقط وليست سجل مشتريات تاريخيًا.
              </p>
            </div>
            {/* رأس: الموردين + آخر مشتريات */}
            <div className="border border-slate-200 dark:border-slate-700 rounded">
              <div className="bg-[var(--tone-EBE7DF)] dark:bg-slate-800 px-3 py-1.5 border-b border-[#CFCFCF] dark:border-slate-700 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">بيانات الموردين</span>
                {isEdit && costsData?.lastVoucherDate && (
                  <span className="text-xs text-slate-500">آخر مشتروات: {fmtDate(costsData.lastVoucherDate)}</span>
                )}
              </div>
              <div className="p-3 grid grid-cols-4 gap-2">
                <CField label="المورد الافتراضي">
                  <CInput value={form.defaultSupplier} onChange={(v) => set("defaultSupplier", v)} placeholder="—" />
                </CField>
                <CField label="آخر مورد 1">
                  {isEdit
                    ? <CInput value={costsData?.lastSupplierName ?? "—"} readOnly />
                    : <CInput value={form.lastSupplier1} onChange={(v) => set("lastSupplier1", v)} placeholder="—" />
                  }
                </CField>
                <CField label="آخر مورد 2">
                  <CInput value={form.lastSupplier2} onChange={(v) => set("lastSupplier2", v)} placeholder="—" />
                </CField>
                <CField label="كمية الطلب الافتراضية">
                  <CInput value={form.defaultOrderQty} onChange={(v) => set("defaultOrderQty", v)} type="number" placeholder="0.000" />
                </CField>
              </div>
            </div>

            {/* جدول التكاليف — قراءة فقط لصنف موجود */}
            <div className="border border-slate-200 dark:border-slate-700 rounded">
              <div className="bg-[var(--tone-EBE7DF)] dark:bg-slate-800 px-3 py-1.5 border-b border-[#CFCFCF] dark:border-slate-700 flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">التكاليف</span>
                {isEdit && (
                  <span className="text-xs text-blue-600 bg-blue-50 dark:bg-blue-900/20 px-1.5 py-0.5 rounded">محسوب آلياً من فواتير المشتريات</span>
                )}
              </div>
              {isEdit ? (
                loadingCosts ? (
                  <div className="p-4 text-center text-slate-400 text-sm">جاري التحميل...</div>
                ) : (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-[var(--tone-F0EDE8)] dark:bg-slate-800/50 border-b border-[#BEBEBE] dark:border-slate-700">
                        <th className="text-right px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 w-8">#</th>
                        <th className="text-right px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400">نوع التكلفة</th>
                        <th className="text-right px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 w-36">وحدة 1</th>
                        <th className="text-right px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 w-20">عملة</th>
                        <th className="text-right px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 w-20">معدل</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[
                        { num: 1, label: "آخر تكلفة", value: costsData?.lastCost ?? "0" },
                        { num: 2, label: "تكلفة سابقة", value: costsData?.prevCost ?? "0" },
                        { num: 3, label: "متوسط التكلفة", value: costsData?.avgCost ?? "0" },
                        { num: 4, label: "آخر طلبية", value: costsData?.lastOrderCost ?? "0" },
                        { num: 5, label: "تكلفة قياسية", value: costsData?.standardCost ?? "0" },
                      ].map(row => (
                        <tr key={row.num} className="border-b border-slate-100 dark:border-slate-700/50 hover:bg-slate-50 dark:hover:bg-slate-800/30">
                          <td className="px-3 py-1.5 text-xs text-slate-500">{row.num}</td>
                          <td className="px-3 py-1.5 text-sm text-slate-700 dark:text-slate-300">{row.label}</td>
                          <td className="px-3 py-1.5">
                            <span className="font-mono text-sm font-semibold text-slate-700 dark:text-slate-200">
                              {Number(row.value).toFixed(4)}
                            </span>
                          </td>
                          <td className="px-3 py-1.5 text-xs text-slate-500">ر.س</td>
                          <td className="px-3 py-1.5 text-xs text-slate-500">1.0000</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )
              ) : (
                <div className="p-4 text-center text-slate-400 text-sm">
                  <p>تُحسب التكاليف تلقائياً من فواتير المشتريات بعد حفظ الصنف.</p>
                  <p className="text-xs mt-1">النظام يستخدم <strong>متوسط سعر الشراء</strong> لتسعير المخزون.</p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ===== التبويب 5: كميات ===== */}
        {activeTab === "qty" && (
          <div className="space-y-3">
            {/* شريط الإجماليات */}
            {isEdit && (
              <div className="border border-slate-200 dark:border-slate-700 rounded">
                <div className="bg-[var(--tone-EBE7DF)] dark:bg-slate-800 px-3 py-1.5 border-b border-[#CFCFCF] dark:border-slate-700 flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">وحدة الكميات</span>
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-400">{form.unit || "قطعة"}</span>
                </div>
                <div className="p-3 grid grid-cols-4 gap-3">
                  {loadingStock ? (
                    Array.from({ length: 4 }).map((_, i) => (
                      <div key={i} className="h-10 bg-slate-100 dark:bg-slate-700 rounded animate-pulse" />
                    ))
                  ) : (
                    <>
                      <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded p-2 text-center">
                        <p className="text-xs text-slate-500 dark:text-slate-400">إجمالي الكميات</p>
                        <p className="text-lg font-bold text-blue-700 dark:text-blue-300 font-mono">{Number(stockData?.total ?? 0).toFixed(3)}</p>
                      </div>
                      <div className="bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 rounded p-2 text-center">
                        <p className="text-xs text-slate-500 dark:text-slate-400">متوسط التكلفة</p>
                        <p className="text-lg font-bold text-emerald-700 dark:text-emerald-300 font-mono">{Number(stockData?.avgCost ?? 0).toFixed(4)}</p>
                      </div>
                      <div className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded p-2 text-center">
                        <p className="text-xs text-slate-500 dark:text-slate-400">محجوز للبيع</p>
                        <p className="text-lg font-bold text-slate-600 dark:text-slate-300 font-mono">0.000</p>
                      </div>
                      <div className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded p-2 text-center">
                        <p className="text-xs text-slate-500 dark:text-slate-400">مشتروات لم تستلم</p>
                        <p className="text-lg font-bold text-slate-600 dark:text-slate-300 font-mono">0.000</p>
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* جدول الكميات حسب المخزن */}
            <div className="border border-slate-200 dark:border-slate-700 rounded">
              <div className="bg-[var(--tone-EBE7DF)] dark:bg-slate-800 px-3 py-1.5 border-b border-[#CFCFCF] dark:border-slate-700">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">الكميات حسب المخزن / الفرع</span>
              </div>
              {isEdit ? (
                loadingStock ? (
                  <div className="p-4 text-center text-slate-400 text-sm">جاري التحميل...</div>
                ) : (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-[var(--tone-F0EDE8)] dark:bg-slate-800/50 border-b border-[#BEBEBE] dark:border-slate-700">
                        <th className="text-right px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 w-8">#</th>
                        <th className="text-right px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400">اسم المخزن</th>
                        <th className="text-right px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 w-32">الكمية الآنية</th>
                        <th className="text-right px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 w-32">الكمية المرحلة</th>
                        <th className="text-right px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 w-28">حد أقصى</th>
                        <th className="text-right px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 w-28">حد الطلب</th>
                        <th className="text-right px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 w-28">كمية الجرد</th>
                      </tr>
                    </thead>
                    <tbody>
                      {/* صف الإجماليات */}
                      <tr className="border-b border-slate-200 dark:border-slate-600 bg-blue-50/50 dark:bg-blue-900/10 font-semibold">
                        <td className="px-3 py-1.5 text-xs text-slate-500">—</td>
                        <td className="px-3 py-1.5 text-sm text-blue-700 dark:text-blue-400">إجماليات</td>
                        <td className="px-3 py-1.5 font-mono text-sm text-blue-700 dark:text-blue-400">{Number(stockData?.total ?? 0).toFixed(3)}</td>
                        <td className="px-3 py-1.5 font-mono text-sm text-blue-700 dark:text-blue-400">{Number(stockData?.total ?? 0).toFixed(3)}</td>
                        <td className="px-3 py-1.5 font-mono text-sm text-slate-500">{Number(form.maxStock || 0).toFixed(3)}</td>
                        <td className="px-3 py-1.5 font-mono text-sm text-slate-500">{Number(form.minStock || 0).toFixed(3)}</td>
                        <td className="px-3 py-1.5 font-mono text-sm text-slate-500">0.000</td>
                      </tr>
                      {stockData?.rows?.length === 0 && (
                        <tr>
                          <td colSpan={7} className="px-3 py-6 text-center text-slate-400 text-sm">لا توجد كميات مسجلة بالمخازن</td>
                        </tr>
                      )}
                      {(stockData?.rows ?? []).map((row: any, i: number) => (
                        <tr key={row.warehouseId} className="border-b border-slate-100 dark:border-slate-700/50 hover:bg-slate-50 dark:hover:bg-slate-800/30">
                          <td className="px-3 py-1.5 text-xs text-slate-500">{i + 1}</td>
                          <td className="px-3 py-1.5 text-sm text-slate-700 dark:text-slate-300">{row.warehouseName}</td>
                          <td className="px-3 py-1.5 font-mono text-sm font-semibold text-slate-700 dark:text-slate-200">{Number(row.quantity).toFixed(3)}</td>
                          <td className="px-3 py-1.5 font-mono text-sm text-slate-600 dark:text-slate-300">{Number(row.quantity).toFixed(3)}</td>
                          <td className="px-3 py-1.5 font-mono text-sm text-slate-500">—</td>
                          <td className="px-3 py-1.5 font-mono text-sm text-slate-500">—</td>
                          <td className="px-3 py-1.5 font-mono text-sm text-slate-500">0.000</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )
              ) : (
                <div className="p-4 text-center text-slate-400 text-sm">
                  <p>تُعرض الكميات بعد حفظ الصنف وربطه بالمخازن عبر سندات التوريد.</p>
                </div>
              )}
            </div>

            {/* حدود المخزون */}
            <div className="border border-slate-200 dark:border-slate-700 rounded">
              <div className="bg-[var(--tone-EBE7DF)] dark:bg-slate-800 px-3 py-1.5 border-b border-[#CFCFCF] dark:border-slate-700">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">حدود المخزون</span>
              </div>
              <div className="p-3 grid grid-cols-3 gap-3">
                <CField label="الحد الأدنى (حد الطلب)">
                  <CInput value={form.minStock} onChange={(v) => set("minStock", v)} type="number" placeholder="0.000" />
                </CField>
                <CField label="الحد الأقصى">
                  <CInput value={form.maxStock} onChange={(v) => set("maxStock", v)} type="number" placeholder="0.000" />
                </CField>
                <CField label="نقطة إعادة الطلب">
                  <CInput value={form.reorderPoint} onChange={(v) => set("reorderPoint", v)} type="number" placeholder="0.000" />
                </CField>
              </div>
            </div>
          </div>
        )}

        {/* ===== التبويب 6: إحصائيات ===== */}
        {activeTab === "stats" && (
          <div className="space-y-4">
            <div className="border border-slate-200 dark:border-slate-700 rounded">
              <div className="bg-[var(--tone-EBE7DF)] dark:bg-slate-800 px-3 py-1.5 border-b border-[#CFCFCF] dark:border-slate-700">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">الإحصائيات الشهرية</span>
              </div>
              <div className="p-4 text-center text-slate-500 dark:text-slate-400 text-sm">
                <p>تُعرض الإحصائيات بعد تسجيل حركات المبيعات والمشتريات.</p>
                <p className="text-xs mt-1">الجدول الشهري: الفترة، مبيعات كميات/قيمة، مشتريات كميات/قيمة، هدف، %.</p>
              </div>
            </div>
            <div className="border border-slate-200 dark:border-slate-700 rounded">
              <div className="bg-[var(--tone-EBE7DF)] dark:bg-slate-800 px-3 py-1.5 border-b border-[#CFCFCF] dark:border-slate-700">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">ملخص الحركة</span>
              </div>
              <div className="p-3 grid grid-cols-3 gap-3">
                <div className="bg-blue-50 dark:bg-blue-900/20 rounded p-3 text-center">
                  <p className="text-xs text-slate-500 dark:text-slate-400">آخر مشتريات</p>
                  <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">—</p>
                </div>
                <div className="bg-green-50 dark:bg-green-900/20 rounded p-3 text-center">
                  <p className="text-xs text-slate-500 dark:text-slate-400">آخر مبيعات</p>
                  <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">—</p>
                </div>
                <div className="bg-amber-50 dark:bg-amber-900/20 rounded p-3 text-center">
                  <p className="text-xs text-slate-500 dark:text-slate-400">الكمية الآنية</p>
                  <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">—</p>
                </div>
              </div>
            </div>
          </div>
        )}

      </div>
      </fieldset>
      </div>
  );
}

// =============================================
// المكوّن الرئيسي
// =============================================
export default function Products() {
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [groupFilter, setGroupFilter] = useState<string>("all");
  const [isOpen, setIsOpen] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  // Remounts the card per loaded record: its unit and category rows start from the
  // form. Saving a new product keeps the card, so the window stays where it was.
  const [loadCount, setLoadCount] = useState(0);
  const [form, setForm] = useState<ProductForm>(emptyForm);
  const [fieldErrors, setFieldErrors] = useState<{ sku?: boolean; name?: boolean }>({});
  const skuRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const productWindowRef = useRef<HTMLDivElement>(null);
  const { contentRef: attentionRef, attractAttention } = useModalAttention({
    message: "يرجى إكمال أو إلغاء نافذة الصنف الحالية أولاً",
  });
  const [isShaking, setIsShaking] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const skipFormRef = useRef(false);
  const [sortField, setSortField] = useState<string>("name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [viewTab, setViewTab] = useState<"products" | "categories">("products");
  const [selectedCatId, setSelectedCatId] = useState<number | null>(null);
  const workspaceEl = useWorkspaceEl();
  const inFront = useIsTabInFront();
  const [isMaximized, setIsMaximized] = useState(false);
  const preMaxRef = useRef<{ x: number; y: number; w: number; h: number } | null>(null);
  const [winPos, setWinPos] = useState<{ x: number; y: number }>(() => {
    try { const s = localStorage.getItem("pdlg-pos"); if (s) return JSON.parse(s); } catch {}
    return { x: 60, y: 30 };
  });
  const [winSize, setWinSize] = useState<{ w: number; h: number }>(() => {
    try { const s = localStorage.getItem("pdlg-size"); if (s) return JSON.parse(s); } catch {}
    return { w: 880, h: 580 };
  });
  const saveWinBounds = (x: number, y: number, w: number, h: number) => {
    try {
      localStorage.setItem("pdlg-pos", JSON.stringify({ x, y }));
      localStorage.setItem("pdlg-size", JSON.stringify({ w, h }));
    } catch {}
  };
  const toggleMaximize = () => {
    if (isMaximized) {
      setIsMaximized(false);
      if (preMaxRef.current) {
        setWinPos({ x: preMaxRef.current.x, y: preMaxRef.current.y });
        setWinSize({ w: preMaxRef.current.w, h: preMaxRef.current.h });
      }
    } else {
      preMaxRef.current = { x: winPos.x, y: winPos.y, w: winSize.w, h: winSize.h };
      const ww = workspaceEl?.offsetWidth ?? 900;
      const wh = Math.max(0, (workspaceEl?.clientHeight ?? 600) - TASKBAR_H);
      setWinPos({ x: 0, y: 0 });
      setWinSize({ w: ww, h: wh });
      setIsMaximized(true);
    }
  };

  // فتح النافذة أعلى اليمين داخل مساحة العمل. Rnd يستخدم x من اليسار،
  // لذلك نحسب موضعًا مكافئًا لـ right: 18px بدل التوسيط.
  const hasPositioned = useRef(false);
  useEffect(() => {
    if (!isOpen) {
      hasPositioned.current = false;
      return;
    }
    if (workspaceEl && !hasPositioned.current) {
      const ww = workspaceEl.offsetWidth;
      const wh = Math.max(0, workspaceEl.clientHeight - TASKBAR_H);
      const boundedW = Math.min(winSize.w, Math.max(640, ww - 36));
      const boundedH = Math.min(winSize.h, Math.max(420, wh - 36));
      const x = Math.max(18, Math.floor(ww - boundedW - 18));
      const y = 18;

      if (boundedW !== winSize.w || boundedH !== winSize.h) {
        setWinSize({ w: boundedW, h: boundedH });
      }
      setWinPos({ x, y });
      hasPositioned.current = true;
    }
  }, [isOpen, workspaceEl, winSize.w, winSize.h]);

  const [toolsOpen, setToolsOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importRows, setImportRows] = useState<any[]>([]);
  const [importLoading, setImportLoading] = useState(false);

  const toggleSort = (field: string) => {
    if (sortField === field) setSortDir(d => d === "asc" ? "desc" : "asc");
    else { setSortField(field); setSortDir("asc"); }
  };

  const utils = trpc.useUtils();

  const { data: products, isLoading } = trpc.products.list.useQuery(
    {
      search: search || undefined,
      categoryId: categoryFilter !== "all" ? Number(categoryFilter) : undefined,
    },
    { staleTime: 10000 }
  );

  const { data: categories } = trpc.categories.list.useQuery(undefined, { staleTime: 60000 });
  const { data: groups } = trpc.productGroups.list.useQuery(undefined, { staleTime: 60000 });
  const { data: activeTaxes = [] } = trpc.taxDefinitions.list.useQuery(
    { activeOnly: true },
    { staleTime: 60000 },
  );
  const supportedTaxes = activeTaxes.filter(
    tax => tax.valueType === "percentage" && tax.category === "tax" && tax.applicationScope === "products_sales",
  );

  const leafGroups = useMemo(() => {
    const all = groups ?? [];
    const parentIds = new Set(all.map(g => g.parentId).filter(Boolean));
    return all.filter(g => !parentIds.has(g.id));
  }, [groups]);
  const { data: catProducts, isLoading: loadingCatProducts } = trpc.products.list.useQuery(
    { categoryId: selectedCatId ?? undefined },
    { staleTime: 10000, enabled: viewTab === "categories" }
  );

  const createProduct = trpc.products.create.useMutation({
    onSuccess: () => {
      utils.products.list.invalidate();
      utils.pos.invalidate();
      toast.success("تم الحفظ");
    },
    onError: (e) => toast.error(e.message),
  });

  const bulkImport = trpc.products.bulkImport.useMutation({
    onSuccess: (res) => {
      utils.products.list.invalidate();
      toast.success(`تم استيراد ${res.count} صنف بنجاح`);
      setImportOpen(false);
      setImportRows([]);
    },
    onError: (e) => toast.error(e.message),
  });

  const downloadTemplate = () => {
    const ws = XLSX.utils.aoa_to_sheet([
      ["اسم الصنف*", "الاسم الإنجليزي", "الكود", "الباركود", "الوحدة", "سعر البيع", "سعر الشراء", "نسبة الضريبة%", "الحد الأدنى", "ملاحظات", "السعر يشمل الضريبة"],
      ["مثال: قميص قطني أبيض", "White Cotton Shirt", "SKU-001", "6281234567890", "قطعة", "150", "90", "15", "5", "", "نعم"],
    ]);
    ws["!cols"] = [22, 20, 12, 15, 8, 10, 10, 12, 10, 20, 16].map(w => ({ wch: w }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "الأصناف");
    XLSX.writeFile(wb, "قالب_استيراد_الأصناف.xlsx");
  };

  const handleImportFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target!.result as ArrayBuffer);
        const wb = XLSX.read(data, { type: "array" });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rows: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1 });
        if (rows.length < 2) { toast.error("الملف فارغ أو لا يحتوي على بيانات"); return; }
        const header = rows[0] as string[];
        const colIdx = (label: string) => header.findIndex(h => String(h ?? "").includes(label));
        const iName = colIdx("اسم الصنف"); const iNameEn = colIdx("الإنجليزي");
        const iSku = colIdx("الكود"); const iBarcode = colIdx("الباركود");
        const iUnit = colIdx("الوحدة"); const iSale = colIdx("البيع");
        const iPurch = colIdx("الشراء");
        // "Includes tax" also names the tax: the rate is the other column.
        const iTax = header.findIndex(h => /الضريبة/.test(String(h ?? "")) && !/يشمل|شامل/.test(String(h ?? "")));
        const iIncluded = header.findIndex(h => /يشمل/.test(String(h ?? "")));
        const iMin = colIdx("الأدنى"); const iNotes = colIdx("ملاحظات");
        if (iName === -1) { toast.error("لم يتم العثور على عمود 'اسم الصنف' في الملف"); return; }
        const parsed = rows.slice(1)
          .map(r => ({
            name: String(r[iName] ?? "").trim(),
            nameEn: iNameEn >= 0 ? String(r[iNameEn] ?? "").trim() : "",
            sku: iSku >= 0 ? String(r[iSku] ?? "").trim() : "",
            barcode: iBarcode >= 0 ? String(r[iBarcode] ?? "").trim() : "",
            unit: iUnit >= 0 ? String(r[iUnit] ?? "").trim() : "",
            salePrice: iSale >= 0 ? String(r[iSale] ?? "").trim() : "",
            purchasePrice: iPurch >= 0 ? String(r[iPurch] ?? "").trim() : "",
            taxRate: iTax >= 0 ? String(r[iTax] ?? "").trim() : "",
            minStock: iMin >= 0 ? String(r[iMin] ?? "").trim() : "",
            notes: iNotes >= 0 ? String(r[iNotes] ?? "").trim() : "",
            taxIncluded: iIncluded >= 0 && /^(نعم|yes|true|1|✓|✔)$/i.test(String(r[iIncluded] ?? "").trim()),
          }))
          .filter(r => r.name);
        if (parsed.length === 0) { toast.error("لا توجد أصناف صالحة في الملف"); return; }
        setImportRows(parsed);
      } catch {
        toast.error("فشل قراءة الملف — تأكد أنه ملف Excel صحيح");
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const confirmImport = async () => {
    if (!importRows.length) return;
    const seen = new Set<string>();
    for (let i = 0; i < importRows.length; i++) {
      const r = importRows[i];
      const code = (r.sku ?? "").trim();
      const name = (r.name ?? "").trim();
      if (!name) { toast.error(`الصف ${i + 1}: يرجى إدخال اسم الصنف بالعربي.`); return; }
      if (!code) { toast.error(`الصف ${i + 1}: يرجى إدخال كود الصنف.`); return; }
      if (seen.has(code)) { toast.error(`الصف ${i + 1}: كود مكرر داخل ملف الاستيراد (${code}).`); return; }
      seen.add(code);
    }
    setImportLoading(true);
    try {
      await bulkImport.mutateAsync({ rows: importRows });
    } finally {
      setImportLoading(false);
    }
  };

  const updateProduct = trpc.products.update.useMutation({
    onSuccess: () => {
      utils.products.list.invalidate();
      utils.pos.invalidate();
      toast.success("تم الحفظ");
    },
    onError: (e) => toast.error(e.message),
  });

  const setPicture = trpc.products.setPicture.useMutation();
  const keepPicture = async (image: string) => {
    if (!editId) return;
    const before = formRef.current;
    try {
      const saved = await setPicture.mutateAsync({ id: editId, image });
      // Only while the card still shows this picture.
      const now = formRef.current;
      if (now.image === image) {
        skipFormRef.current = true;
        if (!isDirty && (Object.keys(before) as Array<keyof ProductForm>).every(key => key === "image" || before[key] === now[key])) setIsDirty(false);
        setForm(f => (f.image === image ? { ...f, image: saved.image } : f));
      }
      utils.products.invalidate();
      utils.pos.invalidate();
      toast.success("تم حفظ الصورة");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const deleteProduct = trpc.products.delete.useMutation({
    onSuccess: () => {
      utils.products.list.invalidate();
      toast.success("تم حذف الصنف");
    },
    onError: (e) => toast.error(e.message),
  });

  const openCreate = useCallback(() => {
    skipFormRef.current = true;
    setIsDirty(false);
    setEditId(null);
    setForm({ ...emptyForm });
    setLoadCount(count => count + 1);
    setFieldErrors({});
    setIsOpen(true);
  }, []);

  const { requestClose, confirmOpen, confirmSave, confirmDiscard, confirmCancel } = useUnsavedChangesGuard({ isDirty });

  const handleProductBackdropMouseDown = useCallback(() => {
    if (isShaking) return;
    setIsShaking(true);
    window.setTimeout(() => setIsShaking(false), 400);
    attractAttention();
    productWindowRef.current?.focus();
  }, [attractAttention, isShaking]);

  // Track dirty when user edits form fields (skip right after load/navigate)
  useEffect(() => {
    if (skipFormRef.current) { skipFormRef.current = false; return; }
    if (isOpen) setIsDirty(true);
  }, [form]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (!isOpen) setIsDirty(false); }, [isOpen]);

  // F1 shortcut for add product
  useEffect(() => {
    if (!inFront) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "F1") { e.preventDefault(); requestClose(openCreate); }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [requestClose, inFront]);

  // ─── التنقل بين الأصناف ──────────────────────────────────────────────────────
  const navigateTo = useCallback((p: any) => {
    if (!p) return;
    skipFormRef.current = true;
    setIsDirty(false);
    setEditId(p.id);
    setForm(productToForm(p));
    setLoadCount(count => count + 1);
    setFieldErrors({});
  }, []);

  const openEdit = useCallback((p: any) => {
    navigateTo(p);
    setIsOpen(true);
  }, [navigateTo]);

  const formRef = useRef(form);
  formRef.current = form;

  const handleSubmit = async () => {
    if (editId && !isDirty) {
      toast.info("لا توجد تعديلات لحفظها");
      return;
    }
    const trimmedSku = form.sku.trim();
    const trimmedName = form.name.trim();
    const errors: { sku?: boolean; name?: boolean } = {};
    if (!trimmedSku) errors.sku = true;
    if (!trimmedName) errors.name = true;
    setFieldErrors(errors);

    if (Object.keys(errors).length > 0) {
      if (!trimmedSku) {
        toast.error("يرجى إدخال كود الصنف.");
        skuRef.current?.focus();
      } else {
        toast.error("يرجى إدخال اسم الصنف بالعربي.");
        nameRef.current?.focus();
      }
      throw new Error("validation");
    }

    const data = {
      name:          form.name.trim(),
      name2:         form.name2.trim() || undefined,
      nameEn:        form.nameEn.trim() || undefined,
      sku:           form.sku.trim(),
      barcode:       form.barcode.trim() || undefined,
      barcode2:      form.barcode2.trim() || undefined,
      barcode3:      form.barcode3.trim() || undefined,
      groupId:       form.groupId ? Number(form.groupId) : undefined,
      categoryId:    form.categoryId ? Number(form.categoryId) : undefined,
      unit:          form.unit || "قطعة",
      unit2:         form.unit2.trim() || undefined,
      unit3:         form.unit3.trim() || undefined,
      unitsJson:     form.unitsJson || undefined,
      catsJson:      form.catsJson  || undefined,
      itemType:      form.itemType || "مخزون",
      brand:         form.brand.trim() || undefined,
      model:         form.model.trim() || undefined,
      description:   form.description.trim() || undefined,
      purchasePrice: form.purchasePrice || "0",
      costPrice:     form.costPrice || "0",
      salePrice:     form.salePrice || "0",
      salePrice2:    form.salePrice2 || undefined,
      salePrice3:    form.salePrice3 || undefined,
      salePrice4:    form.salePrice4 || undefined,
      salePrice5:    form.salePrice5 || undefined,
      wholesalePrice: form.wholesalePrice || undefined,
      vatRate:       form.vatRate || "15",
      taxId:         form.taxId ? Number(form.taxId) : null,
      taxable:       form.taxable,
      taxType:       form.taxType.trim() || undefined,
      minStock:      Number(form.minStock) || 0,
      maxStock:      Number(form.maxStock) || 0,
      reorderPoint:  Number(form.reorderPoint) || 0,
      recordPolicy:       form.recordPolicy,
      includeInFoundation: form.includeInFoundation,
      posVisible:         form.posVisible,
      image:              form.image || null,
      more:               Object.fromEntries(PRODUCT_EXTRAS.map(key => [key, form[key]])),
      negativeStock:      form.negativeStock ? form.negativeStock === "yes" : null,
      posCategoryId:      form.posCategoryId ? Number(form.posCategoryId) : null,
      foundationKey:      form.foundationKey || undefined,
    };

    let id = editId;
    if (editId) {
      await updateProduct.mutateAsync({ id: editId, ...data } as any);
    } else {
      const created = await createProduct.mutateAsync(data as any);
      id = created.id;
      setEditId(created.id);
    }
    // Anything typed while the save was running is still unsaved.
    if (formRef.current !== form) return;
    setIsDirty(false);
    if (form.image.startsWith("data:")) {
      skipFormRef.current = true;
      setForm({ ...form, image: `/api/pictures/product/${id}?v=${Date.now()}` });
    }
  };

  const formatCurrency = (val: string | number | null) =>
    new Intl.NumberFormat("ar-SA", { style: "currency", currency: "SAR" }).format(
      Number(val ?? 0)
    );

  const getCategoryName = (id: number | null) =>
    categories?.find((c) => c.id === id)?.name ?? "—";
  const getGroupName = (id: number | null) => {
    const g = (groups as any[])?.find((g: any) => g.id === id);
    return g ? (g.groupCode ? `[${g.groupCode}] ${g.name}` : g.name) : "—";
  };

  const sortedProducts = useMemo(() => {
    let list = [...(products ?? [])];
    if (groupFilter !== "all") list = list.filter((p: any) => String(p.groupId ?? "") === groupFilter);
    list.sort((a: any, b: any) => {
      let av = a[sortField] ?? "";
      let bv = b[sortField] ?? "";
      if (typeof av === "string") av = av.toLowerCase();
      if (typeof bv === "string") bv = bv.toLowerCase();
      if (av < bv) return sortDir === "asc" ? -1 : 1;
      if (av > bv) return sortDir === "asc" ? 1 : -1;
      return 0;
    });
    return list;
  }, [products, groupFilter, sortField, sortDir]);

  const handleLoadRecord = useCallback(async (id: number) => {
    return sortedProducts.find((p: any) => p.id === id) ?? null;
  }, [sortedProducts]);

  const centralNavigation = useCentralRecordNavigation({
    records: sortedProducts,
    currentRecordId: editId,
    setCurrentRecordId: setEditId,
    getRecordId: (record: any) => record.id,
    loadRecord: handleLoadRecord,
    onRecordLoaded: (record) => navigateTo(record),
    activeTab: viewTab,
    isDirty,
    saveCurrentRecord: async () => {
      try {
        await handleSubmit();
        return true;
      } catch {
        return false;
      }
    },
    discardCurrentRecord: () => {
      setIsDirty(false);
      skipFormRef.current = true;
    },
  });

  // Asked for from another screen, such as the point of sale.
  const openAsked = useRef<(id: number | "new") => void>(() => undefined);
  openAsked.current = id => centralNavigation.requestTransition(() => {
    if (id === "new") openCreate();
    else void utils.products.list.fetch(undefined, { staleTime: 0 }).then(all => { const found = all.find(p => p.id === id); if (found) openEdit(found); });
  });
  useEffect(() => { let off = () => {}; const wait = setTimeout(() => { off = onAskedProduct(id => openAsked.current(id)); }); return () => { clearTimeout(wait); off(); }; }, []);

  const [limiting, setLimiting] = useState(false);
  const { data: limitRows = [] } = trpc.products.limits.useQuery(undefined, { staleTime: 10000 });
  const limitsOf = useMemo(() => new Map(limitRows.map(row => [row.productId, row.limits])), [limitRows]);
  /** «موقوف» or «مخفي» for everyone; "for some" when only on some sellers or branches. */
  const standing = (id: number) => { const limits = limitsOf.get(id); if (!limits) return null; const whole = limits.find(l => l.userId === null && l.warehouseId === null); return whole ? (whole.kind === "hide" ? "مخفي" : "موقوف") : `${limits.some(l => l.kind === "hide") ? "مخفي" : "موقوف"} على البعض`; };
  // From the whole list: the one shown may be narrowed by a search.
  const { data: everyProduct } = trpc.products.list.useQuery(undefined, { staleTime: 10000, enabled: !!editId });
  const edited = everyProduct?.find(p => p.id === editId);
  const toolbarTools = useMemo<ToolbarToolItem[]>(() => [
    { id: "activity", label: "نشاط المستخدمين", onClick: () => { toast.info("نشاط المستخدمين"); } },
    { id: "suspend", label: "توقيف أو إخفاء الصنف", enabled: !!edited, disabledReason: "احفظ الصنف أولًا", onClick: () => setLimiting(true) },
    { id: "permissions", label: "قصر المطالعة على", separatorBefore: true, onClick: () => { toast.info("قصر المطالعة على"); } },
  ], [edited]);

  const toolbarActions = useMemo<ToolbarActionMap>(() => ({
    save: {
      supported: true,
      loading: createProduct.isPending || updateProduct.isPending,
      onClick: () => { void handleSubmit().catch(() => {}); },
    },
    draft: { supported: false, disabledReason: "الأصناف لا تُحفظ كمسودات" },
    new: { supported: true, onClick: () => { requestClose(openCreate); } },
    duplicate: {
      supported: true,
      stateEnabled: !!editId,
      disabledReason: "افتح صنفًا محفوظًا أولًا لعمل نسخة",
      onClick: () => {
        if (!editId) return;
        setEditId(null);
        setForm(current => {
          const units = readSavedRows<{ barcode: string }>(current.unitsJson);
          return {
            ...current, sku: "", barcode: "", barcode2: "", barcode3: "",
            unitsJson: units ? JSON.stringify(units.map(unit => ({ ...unit, barcode: "" }))) : "",
          };
        });
        setLoadCount(count => count + 1);
        setIsDirty(true);
        toast.info("تم إنشاء نسخة — عدّل الرقم واحفظ");
      },
    },
    tools: { supported: true, stateEnabled: true },
    edit: {
      supported: true,
      stateEnabled: !!editId && !isDirty,
      disabledReason: "الصنف مفتوح للتحرير بالفعل",
      onClick: () => { toast.info("الصنف مفتوح للتحرير"); },
    },
    delete: {
      supported: true,
      stateEnabled: !!editId,
      disabledReason: "لا يمكن حذف صنف جديد غير محفوظ",
      onClick: () => {
        if (!editId) return;
        if (confirm("هل أنت متأكد من حذف هذا الصنف؟ لا يمكن التراجع.")) {
          deleteProduct.mutate({ id: editId });
          setIsOpen(false);
        }
      },
    },
    first: { supported: true, stateEnabled: centralNavigation.hasPrevious, onClick: centralNavigation.handlers.first },
    previous: { supported: true, stateEnabled: centralNavigation.hasPrevious, onClick: centralNavigation.handlers.previous },
    next: { supported: true, stateEnabled: centralNavigation.hasNext, onClick: centralNavigation.handlers.next },
    last: { supported: true, stateEnabled: centralNavigation.hasNext, onClick: centralNavigation.handlers.last },
    approve: { supported: false, disabledReason: "اعتماد الأصناف غير مستخدم في هذه الشاشة" },
    cancel: { supported: false, disabledReason: "إلغاء الترحيل غير مستخدم في هذه الشاشة" },
    preview: { supported: false, disabledReason: "معاينة الصنف غير مستخدمة في هذه الشاشة" },
    send: { supported: false, disabledReason: "إرسال الصنف غير مستخدم في هذه الشاشة" },
    print: { supported: false, disabledReason: "طباعة الصنف غير مستخدمة في هذه الشاشة" },
    exit: { supported: true, onClick: () => { centralNavigation.requestTransition(() => setIsOpen(false)); } },
  }), [
    createProduct.isPending,
    updateProduct.isPending,
    editId,
    isDirty,
    sortedProducts.length,
    requestClose,
    centralNavigation,
    openCreate,
    handleSubmit,
    deleteProduct,
  ]);

  return (
    <div className="space-y-4" dir="rtl">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Package className="w-6 h-6 text-primary" />
            دليل الأصناف
          </h1>
          <p className="text-muted-foreground text-sm mt-0.5">
            إدارة وتنظيم أصناف المخزون
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <button
          onClick={() => { setImportRows([]); setImportOpen(true); }}
          title="استيراد من Excel"
          style={{
            display: "flex", alignItems: "center", gap: 6,
            padding: "10px 16px", background: "#fff",
            color: "#406B93", border: "1.5px solid #406B93",
            borderRadius: 6, fontFamily: "'Cairo', Tahoma, sans-serif",
            fontSize: 14, fontWeight: 600, cursor: "pointer",
            transition: "background 0.15s",
          }}
          onMouseEnter={e => (e.currentTarget.style.background = "#EDF3F8")}
          onMouseLeave={e => (e.currentTarget.style.background = "#fff")}
        >
          <FileUp style={{ width: 16, height: 16 }} />
          استيراد Excel
        </button>
        <button
          onClick={openCreate}
          title="إضافة صنف (F1)"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "10px 20px",
            background: "#406B93",
            color: "#fff",
            border: "none",
            borderRadius: 6,
            fontFamily: "'Cairo', Tahoma, sans-serif",
            fontSize: 15,
            fontWeight: 700,
            cursor: "pointer",
            boxShadow: "0 2px 6px rgba(64,107,147,0.35)",
            transition: "background 0.15s",
          }}
          onMouseEnter={e => (e.currentTarget.style.background = "#365E80")}
          onMouseLeave={e => (e.currentTarget.style.background = "#406B93")}
        >
          <Plus style={{ width: 18, height: 18, strokeWidth: 2.5 }} />
          إضافة صنف
          <span style={{
            fontSize: 10,
            background: "rgba(255,255,255,0.2)",
            borderRadius: 3,
            padding: "1px 5px",
            fontFamily: "monospace",
            fontWeight: 400,
          }}>F1</span>
        </button>
        </div>
      </div>

      {/* نافذة استيراد Excel */}
      {importOpen && (
        <div style={{
          position: "fixed", inset: 0, zIndex: 1000,
          background: "rgba(0,0,0,0.45)", display: "flex",
          alignItems: "center", justifyContent: "center",
        }} onClick={(e) => { if (e.target === e.currentTarget) { setImportOpen(false); setImportRows([]); } }}>
          <div dir="rtl" style={{
            background: "#fff", borderRadius: 10, width: "min(820px, 95vw)",
            maxHeight: "85vh", display: "flex", flexDirection: "column",
            boxShadow: "0 20px 60px rgba(0,0,0,0.25)",
            fontFamily: "'Cairo', Tahoma, sans-serif",
          }}>
            {/* رأس النافذة */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "14px 20px", borderBottom: "1px solid #E5E7EB" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <FileUp style={{ width: 20, height: 20, color: "#406B93" }} />
                <span style={{ fontWeight: 700, fontSize: 16, color: "#1E3A5F" }}>استيراد أصناف من Excel</span>
              </div>
              <button onClick={() => { setImportOpen(false); setImportRows([]); }} style={{ background: "none", border: "none", cursor: "pointer", color: "#888" }}>
                <X style={{ width: 20, height: 20 }} />
              </button>
            </div>

            {/* المحتوى */}
            <div style={{ padding: "20px", overflowY: "auto", flex: 1 }}>
              {/* خطوة 1: تنزيل القالب */}
              <div style={{ background: "#F0F7FF", border: "1px solid #BDD7F5", borderRadius: 8, padding: "14px 16px", marginBottom: 16, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div>
                  <p style={{ fontWeight: 700, fontSize: 14, color: "#1E3A5F", margin: 0 }}>الخطوة 1 — نزّل القالب</p>
                  <p style={{ fontSize: 12, color: "#5A7DA0", margin: "4px 0 0" }}>قالب Excel جاهز بالأعمدة المطلوبة. أضف أصنافك ثم ارفعه.</p>
                </div>
                <button onClick={downloadTemplate} style={{
                  display: "flex", alignItems: "center", gap: 6, padding: "8px 14px",
                  background: "#406B93", color: "#fff", border: "none", borderRadius: 6,
                  fontFamily: "'Cairo', Tahoma, sans-serif", fontSize: 13, fontWeight: 600, cursor: "pointer",
                }}>
                  <Download style={{ width: 15, height: 15 }} />
                  تنزيل القالب
                </button>
              </div>

              {/* خطوة 2: رفع الملف */}
              <div style={{ marginBottom: 16 }}>
                <p style={{ fontWeight: 700, fontSize: 14, color: "#1E3A5F", margin: "0 0 8px" }}>الخطوة 2 — ارفع ملف Excel</p>
                <label style={{
                  display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center",
                  border: "2px dashed #B0C4DE", borderRadius: 8, padding: "24px 16px",
                  cursor: "pointer", background: "#F8FAFC", transition: "border-color 0.15s",
                }}
                  onDragOver={(e) => { e.preventDefault(); e.currentTarget.style.borderColor = "#406B93"; }}
                  onDragLeave={(e) => { e.currentTarget.style.borderColor = "#B0C4DE"; }}
                  onDrop={(e) => { e.preventDefault(); e.currentTarget.style.borderColor = "#B0C4DE"; const f = e.dataTransfer.files[0]; if (f) handleImportFile(f); }}
                >
                  <FileUp style={{ width: 32, height: 32, color: "#406B93", marginBottom: 8 }} />
                  <span style={{ fontSize: 13, color: "#406B93", fontWeight: 600 }}>اسحب الملف هنا أو انقر للاختيار</span>
                  <span style={{ fontSize: 11, color: "#888", marginTop: 4 }}>xlsx, xls, csv — حتى 2000 صنف</span>
                  <input type="file" accept=".xlsx,.xls,.csv" style={{ display: "none" }}
                    onChange={(e) => { const f = e.target.files?.[0]; if (f) handleImportFile(f); e.target.value = ""; }} />
                </label>
              </div>

              {/* معاينة الصفوف */}
              {importRows.length > 0 && (
                <div>
                  <p style={{ fontWeight: 700, fontSize: 14, color: "#1E3A5F", margin: "0 0 8px" }}>
                    الخطوة 3 — مراجعة البيانات
                    <span style={{ fontWeight: 400, fontSize: 12, color: "#406B93", marginRight: 8 }}>({importRows.length} صنف)</span>
                  </p>
                  <div style={{ border: "1px solid #E5E7EB", borderRadius: 6, overflow: "hidden", maxHeight: 280, overflowY: "auto" }}>
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12, fontFamily: "'Cairo', Tahoma, sans-serif" }}>
                      <thead>
                        <tr style={{ background: "var(--tone-EDE7DF)", position: "sticky", top: 0 }}>
                          {["#", "اسم الصنف", "الكود", "الوحدة", "سعر البيع", "يشمل الضريبة", "سعر الشراء"].map(h => (
                            <th key={h} style={{ padding: "6px 10px", textAlign: "right", fontWeight: 700, color: "#1E3A5F", borderBottom: "1px solid #BEBEBE" }}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {importRows.slice(0, 100).map((r, i) => (
                          <tr key={i} style={{ borderBottom: "1px solid var(--tone-F0EDE8)", background: i % 2 ? "#FAFAFA" : "#fff" }}>
                            <td style={{ padding: "5px 10px", color: "#888" }}>{i + 1}</td>
                            <td style={{ padding: "5px 10px", fontWeight: 600, color: "#1E3A5F" }}>{r.name}</td>
                            <td style={{ padding: "5px 10px", color: "#555" }}>{r.sku || "—"}</td>
                            <td style={{ padding: "5px 10px", color: "#555" }}>{r.unit || "قطعة"}</td>
                            <td style={{ padding: "5px 10px", color: "#166534" }}>{r.salePrice || "0"}</td>
                            <td style={{ padding: "5px 10px", color: "#555" }}>{r.taxIncluded ? "نعم" : "لا"}</td>
                            <td style={{ padding: "5px 10px", color: "#7C3AED" }}>{r.purchasePrice || "0"}</td>
                          </tr>
                        ))}
                        {importRows.length > 100 && (
                          <tr><td colSpan={7} style={{ padding: "8px 10px", textAlign: "center", color: "#888", fontSize: 11 }}>... و {importRows.length - 100} صنف آخر</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            {/* أزرار التذييل */}
            <div style={{ padding: "14px 20px", borderTop: "1px solid #E5E7EB", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <button onClick={() => { setImportOpen(false); setImportRows([]); }} style={{
                padding: "8px 20px", background: "#F5F5F5", border: "1px solid #DDD",
                borderRadius: 6, cursor: "pointer", fontFamily: "'Cairo', Tahoma, sans-serif", fontSize: 13, color: "#555",
              }}>إلغاء</button>
              <button
                onClick={confirmImport}
                disabled={importRows.length === 0 || importLoading}
                style={{
                  display: "flex", alignItems: "center", gap: 6, padding: "8px 24px",
                  background: importRows.length === 0 || importLoading ? "#A0B8CC" : "#406B93",
                  color: "#fff", border: "none", borderRadius: 6, cursor: importRows.length === 0 ? "not-allowed" : "pointer",
                  fontFamily: "'Cairo', Tahoma, sans-serif", fontSize: 14, fontWeight: 700,
                }}
              >
                {importLoading ? "جاري الاستيراد..." : `استيراد ${importRows.length > 0 ? importRows.length + " صنف" : ""}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* تبويبات العرض */}
      <div className="flex border-b border-border bg-muted/10">
        <button
          onClick={() => setViewTab("products")}
          className={`flex items-center gap-1.5 px-5 py-2.5 text-sm font-medium border-b-2 transition-colors ${
            viewTab === "products" ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          <Layers className="w-4 h-4" />
          حسب الأصناف
          {products && (
            <span className="bg-muted text-muted-foreground rounded-full px-1.5 py-0.5 text-[10px]">
              {products.length}
            </span>
          )}
        </button>
        <button
          onClick={() => setViewTab("categories")}
          className={`flex items-center gap-1.5 px-5 py-2.5 text-sm font-medium border-b-2 transition-colors ${
            viewTab === "categories" ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          <Tag className="w-4 h-4" />
          حسب الفئات
          {categories && (
            <span className="bg-muted text-muted-foreground rounded-full px-1.5 py-0.5 text-[10px]">
              {categories.length}
            </span>
          )}
        </button>
      </div>

      {/* ===== تبويب حسب الأصناف ===== */}
      {viewTab === "products" && (
        <>
      {/* Filters */}
      <Card className="border-0 shadow-sm">
        <CardContent className="p-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="بحث بالاسم أو الباركود أو الكود..."
                className="pr-9"
              />
            </div>
            <Select value={categoryFilter} onValueChange={setCategoryFilter}>
              <SelectTrigger className="w-full sm:w-52">
                <SelectValue placeholder="كل التصنيفات" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">كل التصنيفات</SelectItem>
                {categories?.map((c) => (
                  <SelectItem key={c.id} value={String(c.id)}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={groupFilter} onValueChange={setGroupFilter}>
              <SelectTrigger className="w-full sm:w-52">
                <SelectValue placeholder="كل المجموعات" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">كل المجموعات</SelectItem>
                {(groups as any[])?.map((g: any) => (
                  <SelectItem key={g.id} value={String(g.id)}>
                    {g.groupCode ? `[${g.groupCode}] ` : ""}{g.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      {/* Products Table */}
      <Card className="border-0 shadow-sm">
        <CardHeader className="pb-3 pt-4 px-4">
          <CardTitle className="text-base flex items-center gap-2">
            <Archive className="w-4 h-4 text-primary" />
            قائمة الأصناف
            {products && (
              <Badge variant="secondary" className="mr-auto text-xs">
                {products.length} صنف
              </Badge>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/30">
                <TableHead className="text-right cursor-pointer hover:bg-muted/50" onClick={() => toggleSort("sku")}>
                  <span className="flex items-center gap-1">الكود {sortField === "sku" ? (sortDir === "asc" ? "↑" : "↓") : ""}</span>
                </TableHead>
                <TableHead className="text-right cursor-pointer hover:bg-muted/50" onClick={() => toggleSort("name")}>
                  <span className="flex items-center gap-1">اسم الصنف {sortField === "name" ? (sortDir === "asc" ? "↑" : "↓") : ""}</span>
                </TableHead>
                <TableHead className="text-right cursor-pointer hover:bg-muted/50" onClick={() => toggleSort("groupId")}>
                  <span className="flex items-center gap-1">المجموعة {sortField === "groupId" ? (sortDir === "asc" ? "↑" : "↓") : ""}</span>
                </TableHead>
                <TableHead className="text-right">الوحدة</TableHead>
                <TableHead data-f="prod_cost" className="text-right cursor-pointer hover:bg-muted/50" onClick={() => toggleSort("costPrice")}>
                  <span className="flex items-center gap-1">التكلفة {sortField === "costPrice" ? (sortDir === "asc" ? "↑" : "↓") : ""}</span>
                </TableHead>
                <TableHead className="text-right cursor-pointer hover:bg-muted/50" onClick={() => toggleSort("salePrice")}>
                  <span className="flex items-center gap-1">سعر البيع {sortField === "salePrice" ? (sortDir === "asc" ? "↑" : "↓") : ""}</span>
                </TableHead>
                <TableHead className="text-right">الحالة</TableHead>
                <TableHead className="text-right w-20">إجراءات</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <TableRow key={i}>
                    {Array.from({ length: 9 }).map((_, j) => (
                      <TableCell key={j}>
                        <div className="h-4 bg-muted rounded animate-pulse" />
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              ) : !products?.length ? (
                <TableRow>
                  <TableCell colSpan={10} className="text-center py-12 text-muted-foreground">
                    <Package className="w-10 h-10 mx-auto mb-2 opacity-20" />
                    <p>لا توجد أصناف</p>
                    <p className="text-xs mt-1">اضغط "إضافة صنف جديد" للبدء</p>
                  </TableCell>
                </TableRow>
              ) : (
                sortedProducts.map((p: any) => (
                  <TableRow key={p.id} className="hover:bg-muted/30">
                    <TableCell
                      className="font-mono text-xs text-blue-600 dark:text-blue-400 cursor-pointer hover:underline"
                      onClick={() => centralNavigation.requestTransition(() => openEdit(p))}
                    >
                      {p.code ?? p.sku ?? "—"}
                    </TableCell>
                    <TableCell
                      className="font-medium cursor-pointer hover:text-blue-600 dark:hover:text-blue-400"
                      onClick={() => centralNavigation.requestTransition(() => openEdit(p))}
                    >
                      <div>
                        <p>{p.name}</p>
                        {p.name2 && (
                          <p className="text-xs text-muted-foreground font-normal" dir="ltr">{p.name2}</p>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs">{getGroupName(p.groupId)}</TableCell>
                    <TableCell>{p.unit}</TableCell>
                    <TableCell data-f="prod_cost">{formatCurrency(p.costPrice ?? 0)}</TableCell>
                    <TableCell className="font-semibold text-primary">
                      {formatCurrency(p.salePrice)}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={standing(p.id) ? "destructive" : "default"}
                        className="text-xs"
                      >
                        {standing(p.id) ?? "نشط"}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                           onClick={() => centralNavigation.requestTransition(() => openEdit(p))}
                          title="تعديل"
                        >
                          <Edit className="w-3.5 h-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-destructive hover:text-destructive"
                          onClick={() => {
                            if (confirm("هل تريد حذف هذا الصنف؟")) {
                              deleteProduct.mutate({ id: p.id });
                            }
                          }}
                          title="حذف"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      </>
      )}

      {/* ===== تبويب حسب الفئات ===== */}
      {viewTab === "categories" && (
        <div className="flex gap-4">
          {/* قائمة الفئات */}
          <div className="w-56 shrink-0 border border-border rounded-lg overflow-hidden bg-card">
            <div className="px-3 py-2 border-b border-border bg-muted/30">
              <span className="text-xs font-bold">الفئات</span>
            </div>
            <div className="overflow-y-auto max-h-[60vh]">
              <button
                onClick={() => setSelectedCatId(null)}
                className={`w-full flex items-center gap-2 px-3 py-2 text-sm transition-colors text-right ${
                  selectedCatId === null ? "bg-primary/10 text-primary font-medium" : "text-muted-foreground hover:text-foreground hover:bg-muted/30"
                }`}
              >
                <Package className="w-3.5 h-3.5 shrink-0" />
                الكل
                {products && (
                  <span className="mr-auto text-[10px] bg-muted rounded-full px-1.5">{products.length}</span>
                )}
              </button>
              {categories?.map((cat: any) => (
                <button
                  key={cat.id}
                  onClick={() => setSelectedCatId(cat.id)}
                  className={`w-full flex items-center gap-2 px-3 py-2 text-sm transition-colors text-right ${
                    selectedCatId === cat.id ? "bg-primary/10 text-primary font-medium" : "text-muted-foreground hover:text-foreground hover:bg-muted/30"
                  }`}
                >
                  <Tag className="w-3.5 h-3.5 shrink-0" />
                  <span className="flex-1 truncate">{cat.name}</span>
                </button>
              ))}
            </div>
          </div>
          {/* جدول الأصناف حسب الفئة */}
          <div className="flex-1">
            <Card className="border-0 shadow-sm">
              <CardHeader className="pb-2 pt-3 px-4">
                <CardTitle className="text-sm flex items-center gap-2">
                  <Archive className="w-4 h-4 text-primary" />
                  {selectedCatId === null
                    ? "جميع الأصناف"
                    : categories?.find((c: any) => c.id === selectedCatId)?.name ?? "الفئة المختارة"}
                  <Badge variant="secondary" className="mr-auto text-xs">
                    {(selectedCatId === null ? products : catProducts)?.length ?? 0} صنف
                  </Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow className="bg-muted/30">
                      <TableHead className="text-right">الكود</TableHead>
                      <TableHead className="text-right">اسم الصنف</TableHead>
                      <TableHead className="text-right">الوحدة</TableHead>
                      <TableHead data-f="prod_cost" className="text-right">التكلفة</TableHead>
                      <TableHead className="text-right">سعر البيع</TableHead>
                      <TableHead className="text-right w-20">إجراءات</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {loadingCatProducts ? (
                      Array.from({ length: 3 }).map((_, i) => (
                        <TableRow key={i}>
                          {Array.from({ length: 6 }).map((_, j) => (
                            <TableCell key={j}><div className="h-4 bg-muted rounded animate-pulse" /></TableCell>
                          ))}
                        </TableRow>
                      ))
                    ) : !(selectedCatId === null ? products : catProducts)?.length ? (
                      <TableRow>
                        <TableCell colSpan={6} className="text-center py-8 text-muted-foreground">
                          <Package className="w-8 h-8 mx-auto mb-2 opacity-20" />
                          <p className="text-sm">لا توجد أصناف في هذه الفئة</p>
                        </TableCell>
                      </TableRow>
                    ) : (
                      (selectedCatId === null ? products : catProducts)?.map((p: any) => (
                        <TableRow key={p.id} className="hover:bg-muted/30 cursor-pointer" onClick={() => centralNavigation.requestTransition(() => openEdit(p))}>
                          <TableCell className="font-mono text-xs text-blue-600 dark:text-blue-400">{p.sku ?? "—"}</TableCell>
                          <TableCell className="font-medium">
                            <div>
                              <p>{p.name}</p>
                              {p.name2 && <p className="text-xs text-muted-foreground">{p.name2}</p>}
                            </div>
                          </TableCell>
                          <TableCell>{p.unit}</TableCell>
                          <TableCell data-f="prod_cost">{formatCurrency(p.costPrice ?? 0)}</TableCell>
                          <TableCell className="font-semibold text-primary">{formatCurrency(p.salePrice)}</TableCell>
                          <TableCell>
                            <div className="flex items-center gap-1">
                              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={e => { e.stopPropagation(); openEdit(p); }} title="تعديل">
                                <Edit className="w-3.5 h-3.5" />
                              </Button>
                              <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={e => { e.stopPropagation(); if (confirm("هل تريد حذف هذا الصنف؟")) deleteProduct.mutate({ id: p.id }); }} title="حذف">
                                <Trash2 className="w-3.5 h-3.5" />
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* ===== نافذة الصنف — قابلة للسحب والتكبير (react-rnd) ===== */}
      {isOpen && workspaceEl && createPortal(
        <>
          {/* مساحة النافذة تنتهي قبل شريط النوافذ السفلي؛ لا التظليل ولا النافذة يغطيانه. */}
          <div
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              bottom: TASKBAR_H,
              overflow: "hidden",
              zIndex: 9998,
              // Drawn over the whole workspace, so it must step aside for other screens.
              // display, not visibility: the toolbar's CSS forces itself visible.
              display: inFront ? undefined : "none",
            }}
          >
            {/* طبقة الحجب — النقر خارج النافذة لا يغلقها؛ يلفت الانتباه بنفس نمط دفاتر المستندات */}
            <div
              style={{
                position: "absolute", inset: 0, zIndex: 0,
                background: "rgba(226,217,202,0.84)",
                backdropFilter: "blur(1.5px) saturate(0.5)",
              }}
              onMouseDown={handleProductBackdropMouseDown}
            />

            <Rnd
              position={{ x: winPos.x, y: winPos.y }}
              size={{ width: winSize.w, height: winSize.h }}
              onDragStop={(_, d) => {
                if (!isMaximized) {
                  setWinPos({ x: d.x, y: d.y });
                  saveWinBounds(d.x, d.y, winSize.w, winSize.h);
                }
              }}
              onResizeStop={(_, __, ref, ___, pos) => {
                if (!isMaximized) {
                  const w = ref.offsetWidth;
                  const h = ref.offsetHeight;
                  setWinSize({ w, h });
                  setWinPos({ x: pos.x, y: pos.y });
                  saveWinBounds(pos.x, pos.y, w, h);
                }
              }}
              dragHandleClassName="erp-drag-handle"
              minWidth={640}
              minHeight={420}
              bounds="parent"
              disableDragging={isMaximized}
              enableResizing={isMaximized ? false : {
                top: true, bottom: true, left: true, right: true,
                topLeft: true, topRight: true, bottomLeft: true, bottomRight: true,
              }}
              style={{ zIndex: 1 }}
            >
            {/* الحاوية الداخلية */}
            <div
              ref={(node) => {
                productWindowRef.current = node;
                attentionRef.current = node;
              }}
              dir="rtl"
              tabIndex={-1}
              onMouseDown={e => e.stopPropagation()}
              className={isShaking ? "product-modal-window-shake" : undefined}
              style={{
                display: "flex", flexDirection: "column",
                width: "100%", height: "100%",
                background: "var(--tone-E6DED2)",
                borderRadius: isMaximized ? 5 : 8,
                overflow: "hidden",
                border: "6px solid #BAC6D0",
                outline: "1px solid #6B4A2D",
                outlineOffset: -1,
                boxShadow: "0 12px 30px rgba(0,0,0,0.20), 0 3px 9px rgba(0,0,0,0.10), inset 0 0 0 1px rgba(255,255,255,0.70)",
              }}
            >
              {/* ── رأس النافذة — نفس تنسيق دفاتر المستندات ── */}
              <div
                dir="rtl"
                className="erp-drag-handle"
                onDoubleClick={toggleMaximize}
                style={{
                  flexShrink: 0,
                  display: "flex", flexDirection: "row", alignItems: "center",
                  justifyContent: "space-between",
                  height: 42,
                  background: "#2F5F8F",
                  borderBottom: "1px solid var(--tone-D2C9BC)",
                  padding: "0 12px",
                  userSelect: "none",
                  cursor: isMaximized ? "default" : "move",
                }}
              >
                <span
                  style={{
                    flex: 1,
                    fontSize: 13,
                    fontWeight: 700,
                    fontFamily: "'Cairo', Tahoma, sans-serif",
                    color: "#fff",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {editId ? "تعديل بيانات الصنف" : "إضافة صنف"}
                </span>

                {/* الأوامر انتقلت إلى الشريط الموحد السفلي */}
                <div style={{ display: "none", alignItems: "center", gap: 4, flexShrink: 0 }}>
                  <BotBtn
                    icon={<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>}
                    label="حفظ" variant="primary"
                    disabled={createProduct.isPending || updateProduct.isPending}
                    onClick={() => handleSubmit().catch(() => {})}
                  />
                  <BotDivider />
                  <BotBtn
                    icon={<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>}
                    label="نسخة"
                    disabled={!editId}
                    onClick={() => {
                      if (!editId) { toast.warning("لا يوجد صنف محدد للنسخ"); return; }
                      setEditId(null);
                      setForm({ ...form, sku: "", barcode: "", barcode2: "", barcode3: "" });
                      toast.info("تم إنشاء نسخة — عدّل الرقم واحفظ");
                    }}
                  />
                  <BotBtn
                    icon={<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/></svg>}
                    label="جديد"
                    onClick={() => centralNavigation.requestTransition(openCreate)}
                  />
                  <BotDivider />
                  {/* أدوات */}
                  <div style={{ position: "relative" }}>
                    <BotBtn
                      icon={<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>}
                      label="أدوات ▾"
                      onClick={() => setToolsOpen(o => !o)}
                    />
                    {toolsOpen && (
                      <>
                        <div style={{ position: "fixed", inset: 0, zIndex: 2060 }} onClick={() => setToolsOpen(false)} />
                        <div style={{
                          position: "absolute", top: "calc(100% + 4px)", right: 0, zIndex: 2061,
                          background: "#fff", border: "1px solid #CFCFCF", borderRadius: 4,
                          boxShadow: "0 4px 16px rgba(0,0,0,0.12)", minWidth: 160, overflow: "hidden",
                          fontFamily: "'Cairo', Tahoma, sans-serif", fontSize: 12,
                        }}>
                          {[
                            { label: "نشاط المستخدمين", icon: "👤" },
                            { label: "توقيف الاستخدام",  icon: "🚫" },
                            { label: "قصر المطالعة على", icon: "🔒" },
                          ].map((item, i) => (
                            <button key={i}
                              onClick={() => { setToolsOpen(false); toast.info(item.label); }}
                              style={{
                                display: "flex", alignItems: "center", gap: 8,
                                width: "100%", padding: "7px 12px",
                                background: "none", border: "none", cursor: "pointer",
                                textAlign: "right", color: "#2B2B2B", fontSize: 12,
                                borderBottom: i < 2 ? "1px solid var(--tone-F0EDE8)" : "none",
                              }}
                              onMouseEnter={e => (e.currentTarget.style.background = "var(--tone-F0EDE8)")}
                              onMouseLeave={e => (e.currentTarget.style.background = "none")}
                            >
                              <span>{item.icon}</span>{item.label}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                  <BotDivider />
                  <BotBtn
                    icon={<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/></svg>}
                    label="حذف" variant="danger" disabled={!editId}
                    onClick={() => {
                      if (!editId) return;
                      if (confirm("هل أنت متأكد من حذف هذا الصنف؟ لا يمكن التراجع.")) {
                        deleteProduct.mutate({ id: editId });
                        setIsOpen(false);
                      }
                    }}
                  />
                </div>

                {/* ③ أسهم التنقل */}
                 <div style={{ display: "none", alignItems: "center", gap: 3, flexShrink: 0 }}>
                   <NavBtn title="أول سجل" disabled={!centralNavigation.hasPrevious} onClick={centralNavigation.handlers.first}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                      <polyline points="11 17 6 12 11 7"/><polyline points="18 17 13 12 18 7"/>
                    </svg>
                    <span style={{ fontSize: 11 }}>أول</span>
                  </NavBtn>
                   <NavBtn title="السابق" disabled={!centralNavigation.hasPrevious} onClick={centralNavigation.handlers.previous}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                      <polyline points="15 18 9 12 15 6"/>
                    </svg>
                    <span style={{ fontSize: 11 }}>السابق</span>
                  </NavBtn>
                  <div style={{
                    padding: "0 10px", fontSize: 11, color: "#475569",
                    fontFamily: "'Cairo', Tahoma, sans-serif", minWidth: 46, textAlign: "center",
                    background: "#F8FAFC", border: "1px solid #D6DCE5",
                    borderRadius: 6, height: 28, lineHeight: "28px", flexShrink: 0,
                  }}>
                     {editId && centralNavigation.currentIndex >= 0
                      ? `${centralNavigation.currentIndex + 1} / ${sortedProducts.length}`
                      : editId ? "—" : "جديد"}
                  </div>
                  <NavBtn
                    title="التالي"
                     disabled={!centralNavigation.hasNext}
                     onClick={centralNavigation.handlers.next}
                  >
                    <span style={{ fontSize: 11 }}>التالي</span>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                      <polyline points="9 18 15 12 9 6"/>
                    </svg>
                  </NavBtn>
                  <NavBtn
                    title="آخر سجل"
                     disabled={!centralNavigation.hasNext}
                     onClick={centralNavigation.handlers.last}
                  >
                    <span style={{ fontSize: 11 }}>آخر</span>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                      <polyline points="13 17 18 12 13 7"/><polyline points="6 17 11 12 6 7"/>
                    </svg>
                  </NavBtn>
                </div>

                {/* ④ تكبير + إغلاق */}
                <div data-winctrl style={{ display: "flex", alignItems: "center", gap: 2, flexShrink: 0 }}>
                  <button
                    onMouseDown={e => e.stopPropagation()}
                    onClick={toggleMaximize}
                    title={isMaximized ? "استعادة الحجم" : "تكبير النافذة"}
                    style={{
                      display: "flex", alignItems: "center", justifyContent: "center",
                      width: 40, height: 42,
                      background: "transparent", border: "none",
                      borderRadius: 0, cursor: "pointer", color: "rgba(255,255,255,0.9)",
                      transition: "background 0.1s",
                      flexShrink: 0,
                    }}
                    onMouseEnter={e => {
                      e.currentTarget.style.background = "rgba(255,255,255,0.15)";
                    }}
                    onMouseLeave={e => {
                      e.currentTarget.style.background = "transparent";
                    }}
                  >
                    {isMaximized
                      ? <Minimize2 style={{ width: 13, height: 13, pointerEvents: "none" }} />
                      : <Maximize2 style={{ width: 13, height: 13, pointerEvents: "none" }} />}
                  </button>
                  <button
                    onMouseDown={e => e.stopPropagation()}
                    onClick={() => centralNavigation.requestTransition(() => setIsOpen(false))}
                    title="إغلاق"
                    style={{
                      display: "flex", alignItems: "center", justifyContent: "center",
                      width: 40, height: 42,
                      background: "transparent", border: "none",
                      borderRadius: 0, cursor: "pointer",
                      color: "rgba(255,255,255,0.9)", flexShrink: 0,
                      transition: "background 0.1s",
                    }}
                    onMouseEnter={e => {
                      e.currentTarget.style.background = "#c42b1c";
                    }}
                    onMouseLeave={e => {
                      e.currentTarget.style.background = "transparent";
                    }}
                  >
                    <X style={{ width: 13, height: 13, pointerEvents: "none" }} />
                  </button>
                </div>
              </div>

              {/* شريط الحالة الثابت — نفس تنسيق دفاتر المستندات */}
              <div style={{
                minHeight: 29, padding: "3px 10px", color: "#68727b", fontSize: 10,
                 background: "var(--tone-F2F0EC)", borderBottom: "1px solid #c7c8c8",
                display: "flex", justifyContent: "space-between", alignItems: "center",
              }}>
                <b>{editId ? "تعديل بيانات الصنف" : "إضافة صنف جديد"}{editId && standing(editId) && <span className="mr-2 rounded bg-destructive px-1.5 py-0.5 text-white">{standing(editId)}</span>}</b>
                <span>{editId ? `رقم السجل: ${editId}` : "سجل جديد"} • {isDirty ? "تعديلات غير محفوظة" : "جاهز"}</span>
              </div>

              {/* محتوى الكارت */}
              <div
                className="product-window-content-host"
                style={{
                  flex: "1 1 0%",
                  minHeight: 0,
                  minWidth: 0,
                  overflow: "hidden",
                  background: "var(--tone-F2F0EC)",
                }}
              >
                <ProductCard
                  key={loadCount}
                  form={form}
                  setForm={setForm}
                  categories={categories}
                  groups={groups as any}
                  activeTaxes={supportedTaxes}
                  productId={editId}
                  skuRef={skuRef}
                  nameRef={nameRef}
                  fieldErrors={fieldErrors}
                  onPicture={keepPicture}
                />
              </div>

              <div className="product-window-toolbar-host">
                <UnifiedBottomToolbar
                  actions={toolbarActions}
                  tools={toolbarTools}
                />
              </div>
            </div>
            </Rnd>
          </div>
        </>,
        workspaceEl
      )}

      {limiting && edited && <ProductLimitsDialog products={[edited]} onClose={() => setLimiting(false)} />}

      {/* جديد / F1 / إغلاق الشاشة وفيها تعديلات غير محفوظة */}
      <UnsavedChangesDialog
        open={confirmOpen}
        onSave={() => { void confirmSave(handleSubmit); }}
        onDiscard={confirmDiscard}
        onCancel={confirmCancel}
      />
      <UnsavedChangesDialog
        open={centralNavigation.showUnsavedDialog}
        onSave={centralNavigation.unsavedDialogActions.onSave}
        onDiscard={centralNavigation.unsavedDialogActions.onDiscard}
        onCancel={centralNavigation.unsavedDialogActions.onCancel}
      />
    </div>
  );
}

// ─── BotBtn: زر Toolbar (NamaSoft / SAP Style) ────────────────────────────────
function BotBtn({
  icon, label, onClick, disabled, variant,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  variant?: "primary" | "danger" | "default";
}) {
  const [hovered, setHovered] = useState(false);

  const getStyle = (): React.CSSProperties => {
    const base: React.CSSProperties = {
      display: "flex", alignItems: "center", gap: 6,
      padding: "0 12px", height: 32,
      border: "1px solid",
      borderRadius: 6,
      cursor: disabled ? "not-allowed" : "pointer",
      fontFamily: "'Cairo', Tahoma, sans-serif",
      fontSize: 12, fontWeight: 500,
      whiteSpace: "nowrap", flexShrink: 0,
      transition: "background 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease",
      outline: "none",
    };
    if (variant === "primary") return {
      ...base,
      background: hovered && !disabled ? "#1D4ED8" : "#2563EB",
      borderColor: hovered && !disabled ? "#1D4ED8" : "#2563EB",
      color: "#FFFFFF",
      opacity: disabled ? 0.55 : 1,
      boxShadow: hovered && !disabled ? "0 2px 8px rgba(37,99,235,0.35)" : "0 1px 3px rgba(37,99,235,0.18)",
    };
    if (variant === "danger") return {
      ...base,
      background: hovered && !disabled ? "#B91C1C" : "#DC2626",
      borderColor: hovered && !disabled ? "#B91C1C" : "#DC2626",
      color: "#FFFFFF",
      opacity: disabled ? 0.5 : 1,
      boxShadow: hovered && !disabled ? "0 2px 8px rgba(220,38,38,0.3)" : "none",
    };
    return {
      ...base,
      background: hovered && !disabled ? "#F5F8FC" : "#FFFFFF",
      borderColor: hovered && !disabled ? "#B8C7DA" : "#D6DCE5",
      color: disabled ? "#A8B4C2" : "#374151",
      opacity: disabled ? 0.65 : 1,
    };
  };

  return (
    <button
      onClick={disabled ? undefined : onClick}
      disabled={disabled}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={getStyle()}
    >
      {icon}
      {label}
    </button>
  );
}

// ─── BotDivider ───────────────────────────────────────────────────────────────
function BotDivider() {
  return (
    <div style={{ width: 1, height: 22, background: "#D6DCE5", margin: "0 4px", flexShrink: 0 }} />
  );
}

// ─── NavBtn: زر التنقل (Minimal ERP Style) ────────────────────────────────────
function NavBtn({
  children, onClick, disabled, title,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <button
      title={title}
      onClick={disabled ? undefined : onClick}
      disabled={disabled}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        display: "flex", alignItems: "center", gap: 3,
        padding: "0 8px", height: 28,
        background: hovered && !disabled ? "#F5F8FC" : "#FFFFFF",
        color: disabled ? "#C5CDD8" : "#4B5563",
        border: "1px solid",
        borderColor: hovered && !disabled ? "#B8C7DA" : "#D6DCE5",
        borderRadius: 6, cursor: disabled ? "not-allowed" : "pointer",
        fontFamily: "'Cairo', Tahoma, sans-serif",
        fontSize: 11, fontWeight: 500,
        whiteSpace: "nowrap", flexShrink: 0,
        opacity: disabled ? 0.55 : 1,
        transition: "background 0.15s ease, border-color 0.15s ease",
      }}
    >
      {children}
    </button>
  );
}
