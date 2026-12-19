import { useMemo, useState } from "react";
import { trpc } from "@/shared/lib/trpc";
import { UNPOSTED_LABEL } from "@/shared/components/ReportFilters";
import { ReportPagesView, BarSelect, BarTick } from "@/shared/reportCenter/ReportPagesView";

type View = "stock" | "vouchers" | "lowstock";
const VIEWS: Array<{ value: View; label: string }> = [
  { value: "stock", label: "تقرير المخزون" },
  { value: "vouchers", label: "تقرير السندات" },
  { value: "lowstock", label: "تنبيهات النقص" },
];

/** The stock reports as printed pages, as every report: the stock, the vouchers and the shortages, the filters over them. */
export default function InventoryReports({ initial = "stock" }: { initial?: View }) {
  const [view, setView] = useState<View>(initial);
  const [warehouseId, setWarehouseId] = useState(0);
  const [withSaved, setWithSaved] = useState(true);
  const postedOnly = !withSaved;
  const { data: warehouses = [] } = trpc.warehouses.list.useQuery();
  const stock = trpc.reports.stockByWarehouse.useQuery({ warehouseId: warehouseId || undefined, postedOnly }, { enabled: view === "stock" });
  const vouchers = trpc.reports.voucherSummary.useQuery({ postedOnly }, { enabled: view === "vouchers" });
  const low = trpc.reports.lowStockAlert.useQuery({ postedOnly }, { enabled: view === "lowstock" });
  const current = view === "stock" ? stock : view === "vouchers" ? vouchers : low;

  const data = useMemo(() => {
    if (!current.data) return null;
    const list = current.data as any[];
    if (view === "stock") return {
      columns: [{ key: "product", label: "الصنف" }, { key: "warehouse", label: "المخزن" }, { key: "qty", label: "الكمية", kind: "qty" }, { key: "cost", label: "سعر التكلفة", kind: "qty" }, { key: "value", label: "القيمة الإجمالية", kind: "money" }],
      rows: list.map((r) => ({ product: r.productName, warehouse: r.warehouseName, qty: Number(r.totalQuantity ?? 0), cost: Number(r.costPrice ?? 0), value: Number(r.totalValue ?? 0) })),
      total: { product: `الإجمالي (${list.length} صنف)`, qty: list.reduce((s, r) => s + Number(r.totalQuantity ?? 0), 0), value: list.reduce((s, r) => s + Number(r.totalValue ?? 0), 0) },
    };
    if (view === "vouchers") return {
      columns: [{ key: "type", label: "النوع" }, { key: "count", label: "العدد", kind: "qty" }, { key: "cost", label: "إجمالي التكلفة", kind: "money" }],
      rows: list.map((r) => ({ type: r.type === "receipt" ? "توريد" : "صرف", count: Number(r.count ?? 0), cost: Number(r.totalCost ?? 0) })),
    };
    return {
      columns: [{ key: "product", label: "الصنف" }, { key: "warehouse", label: "المخزن" }, { key: "qty", label: "الكمية الحالية", kind: "qty" }, { key: "min", label: "الحد الأدنى", kind: "qty" }, { key: "state", label: "الحالة" }],
      rows: list.map((r) => ({ product: r.productName, warehouse: r.warehouseName, qty: Number(r.quantity ?? 0), min: Number(r.minQuantity ?? 0), state: "نقص" })),
    };
  }, [current.data, view]);

  const title = VIEWS.find((v) => v.value === view)!.label;
  const options: Array<[string, string]> = [
    ["التقرير", title],
    ...(view === "stock" ? [["المخزن", warehouseId ? (warehouses as any[]).find((w) => w.id === warehouseId)?.name ?? "" : "كل المخازن"] as [string, string]] : []),
    [UNPOSTED_LABEL, withSaved ? "نعم" : "لا"],
  ];
  return (
    <ReportPagesView
      title={title}
      data={data}
      options={options}
      busy={current.isFetching}
      error={current.error?.message ?? null}
      onRefresh={() => void current.refetch()}
      filters={<>
        <BarSelect label="التقرير" value={view} onChange={setView} options={VIEWS} />
        {view === "stock" && <BarSelect label="المخزن" value={warehouseId} onChange={setWarehouseId} options={[{ value: 0, label: "كل المخازن" }, ...(warehouses as any[]).map((w) => ({ value: w.id as number, label: w.name as string }))]} />}
        <div className="self-center"><BarTick label={UNPOSTED_LABEL} checked={withSaved} onChange={setWithSaved} /></div>
      </>}
    />
  );
}
