import { useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import type { PosTab } from "@/shared/lib/posSettings";
import { trpc } from "@/shared/lib/trpc";
import { PosCategories } from "./PosCategories";
import { TablesForm } from "./PosKitchen";
import { RegisterWindow } from "./RegisterWindow";
import { CashForm, NotesForm } from "./PosLists";
import { AttributesForm } from "@/shared/components/ProductAttributes";
import { CombosForm } from "@/shared/components/ProductCombos";
import { Table, when } from "./parts";

/** The registers, and everything about how each one sells. */
export type ConfigView = "registers" | "categories" | "tables" | "notes" | "cash" | "attributes" | "combos";
export function PosConfig({ view, onView }: { view: ConfigView; onView: (view: ConfigView) => void }) {
  const utils = trpc.useUtils(); const { data: registers } = trpc.pos.registers.useQuery(); const [opened, setOpened] = useState<{ id: number | null; like?: number } | null>(null); const [tab, setTab] = useState<PosTab>("basic"); const show = (id: number | null, like?: number) => setOpened({ id, like }); const remove = trpc.pos.removeRegister.useMutation({ onSuccess: () => { toast.success("تم الحذف"); void utils.pos.invalidate(); }, onError: e => toast.error(e.message) });
  if (view === "categories") return <PosCategories onClose={() => onView("registers")} />;
  if (view === "tables") return <TablesForm onClose={() => onView("registers")} />;
  if (view === "notes") return <NotesForm onClose={() => onView("registers")} />;
  if (view === "cash") return <CashForm onClose={() => onView("registers")} />;
  if (view === "attributes") return <AttributesForm onClose={() => onView("registers")} />;
  if (view === "combos") return <CombosForm onClose={() => onView("registers")} />;
  const now = opened?.id ? registers?.find(r => r.id === opened.id) : null;
  return <div className="space-y-4"><div className="flex flex-wrap gap-2"><Button type="button" onClick={() => { setTab("basic"); show(null, registers?.[0]?.id); }}><Plus className="ml-1 h-4 w-4" />نقطة بيع جديدة</Button></div>
    <Table empty="أضف أول نقطة بيع" head={["الاسم", "الفرع", "الحالة", "آخر إغلاق تلقائي", "آخر تقرير بالبريد", ""]} rows={(registers ?? []).map(r => [<b>{r.name}</b>, r.warehouse, r.active ? "نشطة" : "متوقفة", r.status.closeAt ? `${when(r.status.closeAt)} ${r.status.closeResult}` : "", r.status.mailAt ? `${when(r.status.mailAt)} ${r.status.mailError || r.status.mailWhy}` : "", <div className="flex gap-1"><Button type="button" size="sm" onClick={() => { setTab("basic"); show(r.id); }}>الإعدادات</Button><Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => { if (window.confirm(`هل تريد حذف «${r.name}»؟`)) remove.mutate({ id: r.id }); }}>حذف</Button></div>])} />
    {opened && (now || !opened.id) && <RegisterWindow key={`${opened.id ?? "new"}-${opened.like ?? 0}`} register={now ?? null} like={registers?.find(r => r.id === opened.like)} list={registers ?? []} tab={tab} onTab={setTab} go={to => (to === "new" ? show(null, registers?.[0]?.id) : to === "copy" ? show(null, opened.id ?? undefined) : show(to))} onClose={() => setOpened(null)} />}</div>;
}
