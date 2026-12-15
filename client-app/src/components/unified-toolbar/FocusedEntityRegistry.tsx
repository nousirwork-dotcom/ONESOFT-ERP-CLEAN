import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useEffect } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { toast } from "sonner";
import { trpc } from "@/shared/lib/trpc";
import { ProductCard, productToForm, type ProductForm } from "@/modules/inventory/pages/Products";
import { AccountCardBody } from "@/modules/accounting/pages/AccountCard";
import { ToolbarActionsProvider } from "./ToolbarActionsContext";
import { WorkWindowToolbarFooter } from "@/components/work-window/WorkWindowToolbarFooter";
import CustomerFormDialog from "@/shared/components/CustomerFormDialog";
import SupplierFormDialog from "@/shared/components/SupplierFormDialog";
import { useTabManagerSafe } from "@/core/contexts/TabManagerContext";
import { BookOpen, Warehouse } from "lucide-react";

/** What «معاينة» opens a card for: in a dialog here, or in its own screen. */
const CARDS: FocusedEntityType[] = ["product", "account", "customer", "supplier", "documentBook", "warehouse"];
/** The card-bearing field the user stands on now, if any. */
export const cardUnderFocus = () => {
  const marker = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-focused-entity-type]");
  const id = marker?.dataset.focusedEntityId;
  return !!marker && !!id && id !== "0" && CARDS.includes(marker.dataset.focusedEntityType as FocusedEntityType);
};
export const hasCard = (entity: FocusedEntity | null | undefined) =>
  !!entity && entity.entityId !== "" && entity.entityId != null && entity.entityId !== "0" && CARDS.includes(entity.entityType);

export type FocusedEntityType =
  | "product"
  | "warehouse"
  | "customer"
  | "supplier"
  | "account"
  | "user"
  | "documentBook"
  | "salesInvoice"
  | "purchaseInvoice"
  | "journalEntry"
  | "costCenter"
  | "sourceDocument";

export interface FocusedEntity {
  entityType: FocusedEntityType;
  entityId: number | string;
  fieldName: string;
  sourceScreen: string;
  rowId?: string;
  title: string;
  subtitle?: string;
  details?: Array<{ label: string; value: string | number | null | undefined }>;
}

interface FocusedEntityRegistryValue {
  focusedEntity: FocusedEntity | null;
  focusEntity: (entity: FocusedEntity | null) => void;
  /** Opens the card of what the user stands on; with none, does what the screen's own preview does (when given). */
  previewFocusedEntity: (otherwise?: () => void) => void;
}

const FocusedEntityRegistryContext =
  createContext<FocusedEntityRegistryValue | null>(null);

const ENTITY_LABELS: Record<FocusedEntityType, string> = {
  product: "الصنف",
  warehouse: "المخزن",
  customer: "العميل",
  supplier: "المورد",
  account: "الحساب",
  user: "المستخدم",
  documentBook: "دفتر المستند",
  salesInvoice: "فاتورة المبيعات",
  purchaseInvoice: "فاتورة المشتريات",
  journalEntry: "القيد اليومي",
  costCenter: "مركز التكلفة",
  sourceDocument: "المستند المرتبط",
};

function entityTitle(entity: FocusedEntity): string {
  return entity.title || `${ENTITY_LABELS[entity.entityType]} ${entity.entityId}`;
}

export function FocusedEntityProvider({ children }: { children: ReactNode }) {
  const [focusedEntity, setFocusedEntity] = useState<FocusedEntity | null>(null);
  const [previewEntity, setPreviewEntity] = useState<FocusedEntity | null>(null);
  const previewFocusRef = useRef<HTMLElement | null>(null);
  const lastEntityElementRef = useRef<HTMLElement | null>(null);
  const previewProductId = previewEntity?.entityType === "product"
    ? Number(previewEntity.entityId)
    : 0;
  const { data: previewProduct, isLoading: isProductLoading } =
    trpc.products.getById.useQuery(
      { id: previewProductId },
      { enabled: previewProductId > 0, staleTime: 30000 },
    );
  const { data: categories } = trpc.categories.list.useQuery(undefined, {
    enabled: previewProductId > 0,
    staleTime: 60000,
  });
  const { data: groups } = trpc.productGroups.list.useQuery(undefined, {
    enabled: previewProductId > 0,
    staleTime: 60000,
  });
  const [previewProductForm, setPreviewProductForm] = useState<ProductForm>(productToForm(null));
  const tabs = useTabManagerSafe();
  const previewType = previewEntity?.entityType;
  const previewId = Number(previewEntity?.entityId ?? 0);
  const accountsList = trpc.accounts.list.useQuery(undefined, { enabled: previewType === "account", staleTime: 30000 });
  const customersList = trpc.customers.list.useQuery(undefined, { enabled: previewType === "customer", staleTime: 30000 });
  const suppliersList = trpc.suppliers.list.useQuery(undefined, { enabled: previewType === "supplier", staleTime: 30000 });
  const closePreview = () => { setPreviewEntity(null); requestAnimationFrame(() => previewFocusRef.current?.focus()); };

  useEffect(() => {
    setPreviewProductForm(productToForm(previewProduct));
  }, [previewProduct]);

  useEffect(() => {
    const readMarker = (target: EventTarget | null) => {
      const element = target as HTMLElement | null;
      return element?.closest<HTMLElement>("[data-focused-entity-type]");
    };
    const updateFromMarker = (marker: HTMLElement | null) => {
      if (!marker) return;
      lastEntityElementRef.current = marker;
      const rawId = marker.dataset.focusedEntityId ?? "";
      if (!rawId) {
        setFocusedEntity(null);
        return;
      }
      setFocusedEntity({
        entityType: marker.dataset.focusedEntityType as FocusedEntityType,
        entityId: rawId,
        fieldName: marker.dataset.focusedField ?? "",
        sourceScreen: marker.dataset.focusedSource ?? "",
        rowId: marker.dataset.focusedRow,
        title: marker.dataset.focusedEntityTitle ?? "",
        subtitle: marker.dataset.focusedEntitySubtitle,
      });
    };
    const onFocusIn = (event: FocusEvent) => {
      const marker = readMarker(event.target) ?? null;
      // Another field taken: what was stood on before is left (the toolbar's buttons are no fields).
      if (!marker && (event.target as HTMLElement | null)?.matches?.("input, textarea, select, [role=combobox]")) { setFocusedEntity(null); return; }
      updateFromMarker(marker);
    };
    const onPointerDown = (event: PointerEvent) => {
      updateFromMarker(readMarker(event.target) ?? null);
    };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, []);

  const focusEntity = useCallback((entity: FocusedEntity | null) => {
    setFocusedEntity(entity);
  }, []);

  const previewFocusedEntity = useCallback((otherwise?: () => void) => {
    // The field the user stands on, now (a click on the toolbar takes no focus from it).
    const marker = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-focused-entity-type]");
    const entity: FocusedEntity | null = marker?.dataset.focusedEntityId
      ? { entityType: marker.dataset.focusedEntityType as FocusedEntityType, entityId: marker.dataset.focusedEntityId, fieldName: marker.dataset.focusedField ?? "", sourceScreen: marker.dataset.focusedSource ?? "", title: marker.dataset.focusedEntityTitle ?? "" }
      : focusedEntity;
    if (!hasCard(entity)) {
      if (otherwise) otherwise();
      else toast.error("لا يوجد كارت مرتبط بالحقل الحالي.");
      return;
    }
    previewFocusRef.current = lastEntityElementRef.current;
    if (entity!.entityType === "documentBook") {
      // The book in its own screen, opened on it.
      const intent = { editId: Number(entity!.entityId) };
      sessionStorage.setItem("djp_intent", JSON.stringify(intent));
      window.dispatchEvent(new CustomEvent("djp_navigate", { detail: intent }));
      tabs?.openTab("/cfg/document-journals", "دفاتر المستندات", BookOpen);
      return;
    }
    if (entity!.entityType === "warehouse") { tabs?.openTab("/cfg/warehouses", "المخازن", Warehouse); return; }
    setPreviewEntity(entity);
  }, [focusedEntity, tabs]);

  const value = useMemo(
    () => ({ focusedEntity, focusEntity, previewFocusedEntity }),
    [focusedEntity, focusEntity, previewFocusedEntity],
  );

  return (
    <FocusedEntityRegistryContext.Provider value={value}>
      {children}
      <Dialog
        open={previewType === "product"}
        onOpenChange={(open) => {
          if (open) return;
          setPreviewEntity(null);
          requestAnimationFrame(() => previewFocusRef.current?.focus());
        }}
      >
        <DialogContent className="w-[min(860px,calc(100%-2rem))] max-w-none p-0" dir="rtl">
          {previewEntity?.entityType === "product" && (
            <>
              <DialogHeader className="border-b px-5 py-4 text-right">
                <DialogTitle className="text-base">
                  بطاقة الصنف
                </DialogTitle>
              </DialogHeader>
              <div className="h-[min(560px,calc(100vh-7rem))] min-h-[380px] overflow-hidden">
                {isProductLoading || !previewProduct ? (
                  <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                    جاري تحميل بطاقة الصنف...
                  </div>
                ) : (
                  <ProductCard
                    form={previewProductForm}
                    setForm={setPreviewProductForm}
                    categories={categories}
                    groups={groups as any}
                    productId={previewProductId}
                    readOnly
                  />
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
      {/* A dialog, as the windows it is opened from may be: it stands over them. */}
      <Dialog open={previewType === "account" && !!accountsList.data} onOpenChange={(open) => { if (!open) closePreview(); }}>
        <DialogContent className="w-[min(980px,calc(100%-2rem))] max-w-none p-0" dir="rtl">
          <DialogHeader className="border-b px-5 py-3 text-right"><DialogTitle className="text-base">بطاقة الحساب</DialogTitle></DialogHeader>
          {previewType === "account" && accountsList.data && (
            <div className="flex h-[min(600px,calc(100vh-8rem))] flex-col overflow-hidden">
              <ToolbarActionsProvider>
                <div className="min-h-0 flex-1 overflow-auto">
                  <AccountCardBody start={{ id: previewId }} accounts={accountsList.data} onDelete={() => toast.info("الحذف من دليل الحسابات")} onClose={closePreview} registerClose={() => {}} />
                </div>
                <WorkWindowToolbarFooter />
              </ToolbarActionsProvider>
            </div>
          )}
        </DialogContent>
      </Dialog>
      {previewType === "customer" && customersList.data && (
        <CustomerFormDialog open editData={(customersList.data as any[]).find((c) => c.id === previewId) ?? null} onClose={closePreview} onSaved={closePreview} />
      )}
      {previewType === "supplier" && suppliersList.data && (
        <SupplierFormDialog open editData={(suppliersList.data as any[]).find((s) => s.id === previewId) ?? null} onClose={closePreview} onSaved={closePreview} />
      )}
    </FocusedEntityRegistryContext.Provider>
  );
}

export function useFocusedEntityRegistry(): FocusedEntityRegistryValue {
  const context = useContext(FocusedEntityRegistryContext);
  if (!context) {
    throw new Error("useFocusedEntityRegistry must be used within FocusedEntityProvider");
  }
  return context;
}

export function useFocusedEntityRegistrySafe(): FocusedEntityRegistryValue {
  const context = useContext(FocusedEntityRegistryContext);
  return context ?? {
    focusedEntity: null,
    focusEntity: () => {},
    previewFocusedEntity: () => {
      toast.error("لا يوجد كارت مرتبط بالحقل الحالي.");
    },
  };
}

export function getFocusedEntityLabel(type: FocusedEntityType): string {
  return ENTITY_LABELS[type];
}