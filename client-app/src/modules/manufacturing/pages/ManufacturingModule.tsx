import { useState } from "react";
import { Factory } from "lucide-react";
import ModuleShell from "@/shared/components/ModuleShell";
import { AccProductionCostTab } from "@/modules/accounting/pages/AccountingModule";
import { menuSections } from "./ManufacturingMenu";
import { BomList, ProductionOrders } from "./Production";

/** Production orders, components cards, and the cost of production statement: the screens that work, nothing promised. */
function ManufacturingContent({ activeId }: { activeId: string }) {
  switch (activeId) {
    case "new-production-order": return <ProductionOrders startNew />;
    case "bom-list":             return <BomList />;
    case "production-cost":      return <AccProductionCostTab />;
    default:                     return <ProductionOrders />;
  }
}

export default function ManufacturingModule() {
  const [activeId, setActiveId] = useState("production-orders-list");
  return (
    <ModuleShell title="التصنيع" icon={Factory} sections={menuSections} activeId={activeId} onSelect={setActiveId} homeId="production-orders-list" openSections={["production"]}>
      <ManufacturingContent activeId={activeId} />
    </ModuleShell>
  );
}

function MfgSubPage({ activeId }: { activeId: string }) {
  return <div className="h-full overflow-auto p-5" dir="rtl"><ManufacturingContent activeId={activeId} /></div>;
}
export function MfgNewOrderTab() { return <MfgSubPage activeId="new-production-order" />; }
export function MfgOrdersTab()   { return <MfgSubPage activeId="production-orders-list" />; }
export function MfgBomTab()      { return <MfgSubPage activeId="bom-list" />; }
