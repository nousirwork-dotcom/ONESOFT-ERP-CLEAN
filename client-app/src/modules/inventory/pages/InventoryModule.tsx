import { menuSections } from "./InventoryMenu";
import { CombosForm } from "@/shared/components/ProductCombos";
import { AttributesForm, VariantsList } from "@/shared/components/ProductAttributes";
import ModuleShell from "@/shared/components/ModuleShell";
import { useState } from "react";
import { useLocation } from "wouter";
import { useTabManager } from "@/core/contexts/TabManagerContext";
import {
  ChevronDown, ChevronRight, FolderTree,    
   Settings, Building2, Warehouse, Package, CheckCircle2
} from "lucide-react";
import { Button } from "@/core/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select";
import { Label } from "@/core/ui/label";
import { trpc } from "@/shared/lib/trpc";
import { toast } from "sonner";
// صفحات المخزون
import CategoryTree from "./CategoryTree";
import Units from "./Units";
import ProductGroups from "./ProductGroups";
import AutoPricing from "./AutoPricing";
import FreeProducts from "./FreeProducts";
import ProductLimits from "./ProductLimits";
import StockVouchers from "./StockVouchers";
import TransferApprovals from "./TransferApprovals";
import InventoryCount from "./InventoryCount";
import InventoryReports from "./InventoryReports";

// استيراد الصفحات الموجودة
import Products from "./Products";



function InventoryContent({ activeId }: { activeId: string }) {
  switch (activeId) {

    case "products-list": return <Products />;
    case "units": return <Units />;
    case "product-groups": return <ProductGroups />;
    case "categories": return <CategoryTree />;
    case "attributes": return <AttributesForm />;
    case "variants": return <VariantsList />;
    case "combos": return <CombosForm />;
    case "auto-pricing": return <AutoPricing />;
    case "free-products": return <FreeProducts />;
    case "stopped-products": return <ProductLimits />;
    case "transfer-voucher": return <StockVouchers initialTab="transfer" />;
    case "transfer-approvals": return <TransferApprovals />;
    case "receipt-voucher": return <StockVouchers initialTab="receipt" />;
    case "issue-voucher": return <StockVouchers initialTab="issue" />;
    case "revaluation-voucher": return <StockVouchers initialTab="revaluation" />;
    case "inventory-count": return <InventoryCount />;
    case "stock-reports":
    case "voucher-reports": return <InventoryReports key={activeId} initial={activeId === "voucher-reports" ? "vouchers" : "stock"} />;
    default:
      return (
        <div className="flex flex-col items-center justify-center h-64 text-muted-foreground gap-3">
          <Package className="w-12 h-12 opacity-20" />
          <p>اختر قسماً من القائمة</p>
        </div>
      );
  }
}

export default function InventoryModule() {
  const [activeId, setActiveId] = useState("products-list");

  return (
    <ModuleShell title="المخزون" icon={Warehouse} sections={menuSections} activeId={activeId} onSelect={setActiveId} openSections={["vouchers-section", "settings-section"]}>
      <InventoryContent activeId={activeId} />
    </ModuleShell>
  );
}

// ─── Tab Sub-Pages ─────────────────────────────────────────────────────────────
function InvSubPage({ activeId }: { activeId: string }) {
  return (
    <div className="flex flex-col overflow-hidden" style={{ height: "100%" }} dir="rtl">
      <div className="flex-1 overflow-auto p-6">
        <InventoryContent activeId={activeId} />
      </div>
    </div>
  );
}
export function InvProductsTab()       { return <InvSubPage activeId="products-list" />; }
export function InvUnitsTab()          { return <InvSubPage activeId="units" />; }
export function InvGroupsTab()         { return <InvSubPage activeId="product-groups" />; }
export function InvCategoriesTab()     { return <InvSubPage activeId="categories" />; }
export function InvAttributesTab()     { return <InvSubPage activeId="attributes" />; }
export function InvVariantsTab()       { return <InvSubPage activeId="variants" />; }
export function InvCombosTab()         { return <InvSubPage activeId="combos" />; }
export function InvPricingTab()        { return <InvSubPage activeId="auto-pricing" />; }
export function InvFreeProductsTab()   { return <InvSubPage activeId="free-products" />; }
export function InvStoppedProductsTab() { return <InvSubPage activeId="stopped-products" />; }
export function InvTransferTab()       { return <InvSubPage activeId="transfer-voucher" />; }
export function InvTransferApprovalsTab() { return <InvSubPage activeId="transfer-approvals" />; }
export function InvReceiptTab()        { return <InvSubPage activeId="receipt-voucher" />; }
export function InvIssueTab()          { return <InvSubPage activeId="issue-voucher" />; }
export function InvRevaluationTab()    { return <InvSubPage activeId="revaluation-voucher" />; }
export function InvCountTab()          { return <InvSubPage activeId="inventory-count" />; }
export function InvStockReportsTab()   { return <InvSubPage activeId="stock-reports" />; }
export function InvVoucherReportsTab() { return <InvSubPage activeId="voucher-reports" />; }
