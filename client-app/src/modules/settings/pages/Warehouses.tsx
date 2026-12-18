import { Badge } from "@/core/ui/badge";
import { Button } from "@/core/ui/button";
import { FoundationPolicyPanel } from "@/shared/components/FoundationPolicyPanel";
import type { RecordPolicy } from "@/shared/components/FoundationPolicyPanel";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { Input } from "@/core/ui/input";
import { Label } from "@/core/ui/label";
import { SelectItem } from "@/core/ui/select";
import RightClickSelect from "@/core/ui/RightClickSelect";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/core/ui/table";
import { trpc } from "@/shared/lib/trpc";
import { useCentralRecordNavigation } from "@/shared/hooks/useCentralRecordNavigation";
import {
  ArrowLeft, Edit, Printer, Plus, Trash2, Warehouse, Search,
  ChevronFirst, ChevronLast, ChevronLeft as CLeft, ChevronRight as CRight,
  Eye, LogOut, Save, SkipForward,
  BookOpen, FileText, ChevronDown,
  RotateCcw, ClipboardList, ArrowLeftRight, Package, BookMarked, Tag,
  Minimize2, Maximize2,
} from "lucide-react";
import { useState, createContext, useContext } from "react";
import { toast } from "sonner";
import { notifyNoChanges } from "@/shared/hooks/useSavedForm";
import { WarehouseWindow } from "./WarehouseWindow";

/* ─────────────────────────── density context ─────────────────────── */
const Density = createContext<"compact" | "comfortable">("comfortable");

/* ─────────────────────────── types & constants ─────────────────────────── */

type JournalData = {
  nameAr: string; nameEn: string; docType: string; fixedPart: string;
  transferOwnership: boolean; userGroup: string; user: string; warehouse: string;
  systemOnly: boolean; autoSerial: boolean; firstNum: string; digits: string;
  lastNum: string; printTemplate: string; printTemplate2: string;
  printOnSave: boolean; status: string; postingMethod: string;
};
const EMPTY_JOURNAL: JournalData = {
  nameAr: "", nameEn: "", docType: "", fixedPart: "",
  transferOwnership: false, userGroup: "", user: "", warehouse: "",
  systemOnly: false, autoSerial: false, firstNum: "1", digits: "7",
  lastNum: "9999999", printTemplate: "", printTemplate2: "",
  printOnSave: false, status: "ready", postingMethod: "normal",
};

type DoctypeData = {
  nameAr: string; nameEn: string; docType: string; codeEn: string; codeAr: string;
  userGroup: string; user: string; warehouse: string; journal: string;
  systemOnly: boolean; entryType: string; entryJournal: string;
  stockDocType: string; stockJournal: string; printTemplate: string; printTemplate2: string;
  trackQty: boolean; noTax: boolean; sellerStats: boolean; itemStats: boolean; customerStats: boolean;
};
const EMPTY_DOCTYPE: DoctypeData = {
  nameAr: "", nameEn: "", docType: "", codeEn: "", codeAr: "",
  userGroup: "", user: "", warehouse: "", journal: "", systemOnly: false,
  entryType: "", entryJournal: "", stockDocType: "", stockJournal: "",
  printTemplate: "", printTemplate2: "", trackQty: false, noTax: false,
  sellerStats: false, itemStats: false, customerStats: false,
};

const EMPTY_FORM = {
  code: "", name: "", name2: "", fullName1: "", fullName2: "",
  branchId: "", description: "", allowedUserGroup: "",
  allowedUserId: "", copyFromWarehouseId: "",
  recordPolicy: "flexible" as RecordPolicy,
  foundationKey: "",
  includeInFoundation: false,
};
type FormState = typeof EMPTY_FORM;

/* ─────────────────────────── small UI atoms ─────────────────────────── */

/**
 * ERP section card — white bg, subtle border, indigo title, thin divider
 */
const Section = ({
  title, children, action,
}: { title: string; children: React.ReactNode; action?: React.ReactNode }) => {
  const c = useContext(Density) === "compact";
  return (
    <div
      className="overflow-hidden"
      style={{
        background: "var(--tone-FDFAF5)",
        border: "1px solid var(--tone-D8D3C8)",
        borderRadius: c ? 5 : 8,
        boxShadow: "0 1px 3px rgba(0,0,0,0.05), 0 1px 2px rgba(0,0,0,0.03)",
      }}
    >
      <div
        className={`flex items-center justify-between ${c ? "px-2.5 py-0.5" : "px-5 py-3"}`}
        style={{
          borderBottom: `1px solid #d8d3c8`,
          background: c ? "var(--tone-E8E3D8)" : "linear-gradient(to left, var(--tone-F0ECE3), var(--tone-E8E3D8))",
        }}
      >
        <span
          className={`font-semibold ${c ? "text-[11px] text-indigo-700" : "text-[13px] text-indigo-800"}`}
        >
          {title}
        </span>
        {action}
      </div>
      <div className={c ? "p-1.5" : "p-5"}>{children}</div>
    </div>
  );
};

/** Label + child stacked (kept for legacy/tabs) */
const Field = ({
  label, children, span = 1,
}: { label: string; children: React.ReactNode; span?: number }) => {
  const c = useContext(Density) === "compact";
  return (
    <div className={span === 4 ? "col-span-4" : span === 3 ? "col-span-3" : span === 2 ? "col-span-2" : ""}>
      <Label className={`block font-medium text-slate-500 ${c ? "text-[10px] mb-0.5" : "text-xs mb-1"}`}>
        {label}
      </Label>
      {children}
    </div>
  );
};

/** Horizontal field — label to the right, input to the left (RTL) */
const HF = ({
  label, children, full = false, lw,
}: { label: string; children: React.ReactNode; full?: boolean; lw?: number }) => {
  const c = useContext(Density) === "compact";
  const w = lw ?? (c ? 46 : 84);
  return (
    <div className={`flex items-center gap-2${full ? (c ? " col-span-3" : " col-span-3") : ""}`}>
      <span
        className={`shrink-0 text-right ${c ? "text-[10px]" : "text-[12px]"} text-slate-500 font-medium`}
        style={{ width: w }}
      >
        {label}
      </span>
      <div className="flex-1 min-w-0">{children}</div>
    </div>
  );
};

/** Input — height adapts to density */
const FI = ({
  value, onChange, placeholder,
}: { value: string; onChange: (v: string) => void; placeholder?: string }) => {
  const c = useContext(Density) === "compact";
  return (
    <Input
      value={value}
      onChange={e => onChange(e.target.value)}
      placeholder={placeholder}
      className={`${c ? "h-5 text-[10px] px-1.5 py-0" : "h-9 text-sm"} border-slate-200 focus:border-indigo-400 focus-visible:ring-0 focus-visible:ring-offset-0 bg-white rounded`}
    />
  );
};

/** Select — right-click to open dropdown, left-click to focus */
const FS = ({
  value, onValueChange, placeholder, children,
}: { value: string; onValueChange: (v: string) => void; placeholder?: string; children: React.ReactNode }) => (
  <RightClickSelect value={value} onValueChange={onValueChange} placeholder={placeholder ?? "— اختر —"} className="w-full">
    {children}
  </RightClickSelect>
);

/** ERP compact section panel — رأس رمادي + محتوى أبيض */
const P = ({ title, children }: { title: string; children: React.ReactNode }) => {
  const c = useContext(Density) === "compact";
  return (
    <div className="overflow-hidden" style={{ border: "1px solid #d1d5db", borderRadius: 4 }}>
      <div className={`${c ? "px-1.5 py-px" : "px-2.5 py-1"}`} style={{ background: "var(--tone-E8E3D8)", borderBottom: "1px solid var(--tone-D8D3C8)" }}>
        <span className={`font-bold text-slate-700 ${c ? "text-[10px]" : "text-[11px]"}`}>{title}</span>
      </div>
      <div className={`${c ? "px-1.5 py-1" : "px-3 py-2"}`} style={{ background: "var(--tone-FDFAF5)" }}>{children}</div>
    </div>
  );
};

/** Inline label-right + input-left row (RTL) */
const R = ({ label, lw = 88, children }: { label: string; lw?: number; children: React.ReactNode }) => {
  const c = useContext(Density) === "compact";
  return (
    <div className="flex items-center gap-1 min-w-0">
      <span className={`${c ? "text-[10px]" : "text-[11px]"} text-slate-600 shrink-0`} style={{ width: c ? 64 : lw }}>{label}</span>
      <div className="flex-1 min-w-0">{children}</div>
    </div>
  );
};

/** Compact checkbox */
const CB = ({ label, checked, onChange }: { label: string; checked?: boolean; onChange?: (v: boolean) => void }) => {
  const c = useContext(Density) === "compact";
  return (
    <label className="flex items-center gap-1 cursor-pointer select-none shrink-0">
      <input type="checkbox" className={`${c ? "w-3 h-3" : "w-3.5 h-3.5"} accent-indigo-600`}
        checked={checked} onChange={onChange ? e => onChange(e.target.checked) : undefined} />
      <span className={`${c ? "text-[10px]" : "text-[11px]"} text-slate-600`}>{label}</span>
    </label>
  );
};

/** Compact radio */
const RB = ({ name, label, checked, onChange }: { name: string; label: string; checked?: boolean; onChange?: () => void }) => {
  const c = useContext(Density) === "compact";
  return (
    <label className="flex items-center gap-1 cursor-pointer select-none shrink-0">
      <input type="radio" name={name} className={`${c ? "w-3 h-3" : "w-3.5 h-3.5"} accent-indigo-600`}
        checked={checked} onChange={onChange} />
      <span className={`${c ? "text-[10px]" : "text-[11px]"} text-slate-600`}>{label}</span>
    </label>
  );
};

/* ─────────────────────────── main component ─────────────────────────── */
export default function Warehouses() {
  const [density, setDensity] = useState<"compact" | "comfortable">(() =>
    (localStorage.getItem("onesoft_density") as any) ?? "compact"
  );
  const toggleDensity = () => setDensity(d => {
    const next = d === "comfortable" ? "compact" : "comfortable";
    localStorage.setItem("onesoft_density", next);
    return next;
  });
  const c = density === "compact";

  const [view, setView] = useState<"list" | "form">("list");
  const [editId, setEditId] = useState<number | null>(null);
  const [formTab, setFormTab] = useState<"basic">("basic");
  const [journalItem, setJournalItem] = useState("sales");
  const [doctypeItem, setDoctypeItem] = useState("sales");
  const [journalsOpen, setJournalsOpen] = useState(true);
  const [docTypesOpen, setDocTypesOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);

  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [journalData, setJournalData] = useState<Record<string, JournalData>>({});
  const [doctypeData, setDoctypeData] = useState<Record<string, DoctypeData>>({});
  const [isDirty, setIsDirty] = useState(false);

  const getJournal = (id: string): JournalData => journalData[id] ?? { ...EMPTY_JOURNAL };
  const setJournal = (id: string, patch: Partial<JournalData>) =>
    setJournalData(p => ({ ...p, [id]: { ...(p[id] ?? EMPTY_JOURNAL), ...patch } }));
  const getDoctype = (id: string): DoctypeData => doctypeData[id] ?? { ...EMPTY_DOCTYPE };
  const setDoctype = (id: string, patch: Partial<DoctypeData>) =>
    setDoctypeData(p => ({ ...p, [id]: { ...(p[id] ?? EMPTY_DOCTYPE), ...patch } }));

  const utils = trpc.useUtils();
  const { data: warehouses, isLoading } = trpc.warehouses.list.useQuery();
  const { data: branches } = trpc.branches.list.useQuery();
  const { data: users } = trpc.users.list.useQuery();
  const { data: userGroupsList } = trpc.userGroups.list.useQuery();

  const deleteWarehouse = trpc.warehouses.delete.useMutation({
    onSuccess: () => { utils.warehouses.list.invalidate(); toast.success("تم حذف المخزن"); setDeleteError(null); setEditId(null); setShowDeleteDialog(false); setView("list"); },
    onError: (e) => { setDeleteError(e.message); toast.error(e.message); },
  });
  const create = trpc.warehouses.create.useMutation({ onError: (e) => toast.error(e.message) });
  const update = trpc.warehouses.update.useMutation({ onError: (e) => toast.error(e.message) });

  const set = (k: keyof FormState, v: string) => { setForm(p => ({ ...p, [k]: v })); setIsDirty(true); };
  const f = (v: string) => v || undefined;
  const fNum = (v: string) => (v && v !== "none" ? Number(v) : undefined);

  const openCreate = () => {
    setEditId(null); setForm(EMPTY_FORM);
    setFormTab("basic"); setIsDirty(false); setView("form");
  };
  const openEdit = (w: any) => {
    setEditId(w.id); setFormTab("basic");
    setForm({
      code: w.code ?? "", name: w.name ?? "", name2: w.name2 ?? "",
      fullName1: w.fullName1 ?? "", fullName2: w.fullName2 ?? "",
      branchId: w.branchId ? String(w.branchId) : "",
      description: w.address ?? "",
      allowedUserGroup: w.allowedUserGroup ?? "",
      allowedUserId: w.allowedUserId ? String(w.allowedUserId) : "",
      copyFromWarehouseId: w.copyFromWarehouseId ? String(w.copyFromWarehouseId) : "",
      recordPolicy: (w.recordPolicy as RecordPolicy) ?? "flexible",
      foundationKey: w.foundationKey ?? "",
      includeInFoundation: w.includeInFoundation ?? false,
    });
    setIsDirty(false); setView("form");
  };

  const handleSave = async (): Promise<boolean> => {
    if (editId && !isDirty) { notifyNoChanges(); return true; }
    if (!form.name.trim()) { toast.error("إسم 1 مطلوب"); return false; }
    if (!form.code.trim()) { toast.error("رقم المخزن مطلوب"); return false; }

    const payload = {
      name: form.name, code: f(form.code), name2: f(form.name2),
      fullName1: f(form.fullName1), fullName2: f(form.fullName2),
      branchId: fNum(form.branchId), description: f(form.description),
      allowedUserGroup: f(form.allowedUserGroup),
      allowedUserId: fNum(form.allowedUserId),
      copyFromWarehouseId: fNum(form.copyFromWarehouseId),
      recordPolicy: form.recordPolicy,
      includeInFoundation: form.includeInFoundation,
      foundationKey: f(form.foundationKey),
    };
    try {
      let warehouseId: number;
      if (editId) {
        await update.mutateAsync({ id: editId, ...payload });
        warehouseId = editId;
      } else {
        const w = await create.mutateAsync(payload);
        warehouseId = w.id;
      }
      utils.warehouses.list.invalidate();
      if (!editId) setEditId(warehouseId);
      setIsDirty(false);
      toast.success("تم الحفظ");
      return true;
    } catch {
      return false; // the mutation already showed the error
    }
  };

  const getBranchName = (id: number | null) => branches?.find(b => b.id === id)?.name ?? "—";
  const isSaving = create.isPending || update.isPending;
  const warehouseList = warehouses ?? [];
  const navigation = useCentralRecordNavigation({
    records: warehouseList,
    currentRecordId: editId,
    setCurrentRecordId: setEditId,
    getRecordId: (w: any) => w.id,
    activeTab: formTab,
    isDirty,
    loadRecord: async (id) => warehouseList.find(w => w.id === id) ?? null,
    onRecordLoaded: (w) => {
      setFormTab("basic");
      setForm({
        code: w.code ?? "", name: w.name ?? "", name2: w.name2 ?? "",
        fullName1: w.fullName1 ?? "", fullName2: w.fullName2 ?? "",
        branchId: w.branchId ? String(w.branchId) : "",
        description: w.address ?? "",
        allowedUserGroup: w.allowedUserGroup ?? "",
        allowedUserId: w.allowedUserId ? String(w.allowedUserId) : "",
        copyFromWarehouseId: w.copyFromWarehouseId ? String(w.copyFromWarehouseId) : "",
        recordPolicy: (w.recordPolicy as RecordPolicy) ?? "flexible",
        foundationKey: w.foundationKey ?? "",
        includeInFoundation: w.includeInFoundation ?? false,
      });
      setView("form");
      setIsDirty(false);
    },
    saveCurrentRecord: handleSave,
  });

  /* ══════════════════════════════════════════════════════════════
     FORM VIEW
  ══════════════════════════════════════════════════════════════ */
  // The add/edit window opens over the list (like the tax window): WarehouseWindow.

  /* ══════════════════════════════════════════════════════════════
     LIST VIEW
  ══════════════════════════════════════════════════════════════ */
  return (
    <div className="space-y-5" dir="rtl">

      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center">
            <Warehouse className="w-4.5 h-4.5 text-indigo-600" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-800">المخازن</h1>
            <p className="text-slate-400 text-xs">إدارة مخازن الفروع والمواقع</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            onClick={openCreate}
            className="gap-1.5 bg-indigo-600 hover:bg-indigo-700 h-9 px-4 text-sm rounded-lg shadow-sm"
          >
            <Plus className="w-4 h-4" />
            إضافة مخزن
          </Button>
        </div>
      </div>

      {/* Table card */}
      <div
        className="overflow-hidden"
        style={{ background: "var(--tone-FDFAF5)", border: "1px solid var(--tone-D8D3C8)", borderRadius: 10, boxShadow: "0 1px 4px rgba(0,0,0,0.05)" }}
      >
        <Table>
          <TableHeader>
            <TableRow
              className="hover:bg-transparent"
              style={{ background: "linear-gradient(to left, var(--tone-E8E3D8), var(--tone-E2DDD3))", borderBottom: "1px solid var(--tone-D8D3C8)" }}
            >
              {["رقم", "إسم المخزن", "إسم 2", "الموقع", "ملحوظة", "الحالة", ""].map((h, i) => (
                <TableHead
                  key={i}
                  className={`text-[11px] font-semibold text-slate-500 py-3 ${i === 0 ? "px-5" : ""} ${i === 6 ? "w-12" : ""}`}
                  style={{ textAlign: "right" }}
                >
                  {h}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              Array.from({ length: 4 }).map((_, i) => (
                <TableRow key={i} style={{ borderBottom: "1px solid #f1f5f9" }}>
                  {Array.from({ length: 7 }).map((_, j) => (
                    <TableCell key={j} className="py-3.5 px-4">
                      <div className="h-3.5 bg-slate-100 rounded animate-pulse" />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : !warehouseList.length ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center py-16">
                  <div className="w-12 h-12 mx-auto mb-3 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-center">
                    <Warehouse className="w-6 h-6 text-slate-300" />
                  </div>
                  <p className="text-slate-400 text-sm mb-1.5">لا توجد مخازن مضافة بعد</p>
                  <button onClick={openCreate} className="text-sm text-indigo-600 hover:underline">
                    إضافة أول مخزن
                  </button>
                </TableCell>
              </TableRow>
            ) : warehouseList.map((w, idx) => (
              <TableRow
                key={w.id}
                className="cursor-pointer transition-colors hover:bg-indigo-50/30"
                style={{
                  borderBottom: "1px solid var(--tone-E8E3D8)",
                  background: idx % 2 === 0 ? "var(--tone-FDFAF5)" : "var(--tone-F5F0E8)",
                }}
                onClick={() => openEdit(w)}
              >
                <TableCell className="py-1.5 px-5">
                  <span className="font-mono text-xs text-slate-500">{(w as any).code || "—"}</span>
                </TableCell>
                <TableCell className="py-1.5">
                  <div className="flex items-center gap-2">
                    <div className="w-5 h-5 rounded-md bg-indigo-50 flex items-center justify-center shrink-0">
                      <Warehouse className="w-3 h-3 text-indigo-400" />
                    </div>
                    <span className="font-medium text-sm text-slate-800">{w.name}</span>
                  </div>
                </TableCell>
                <TableCell className="py-1.5 text-slate-500 text-sm">{(w as any).name2 || "—"}</TableCell>
                <TableCell className="py-1.5 text-slate-500 text-sm">{getBranchName(w.branchId ?? null)}</TableCell>
                <TableCell className="py-1.5 text-slate-400 text-sm">{w.address || "—"}</TableCell>
                <TableCell className="py-1.5">
                  <Badge
                    variant={w.isActive ? "default" : "secondary"}
                    className={`text-[11px] rounded-full px-2.5 font-medium ${
                      w.isActive
                        ? "bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-50"
                        : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    {w.isActive ? "نشط" : "غير نشط"}
                  </Badge>
                </TableCell>
                <TableCell className="py-1.5">
                  <div className="flex items-center gap-1">
                    <button
                      onClick={e => { e.stopPropagation(); openEdit(w); }}
                      className="w-6 h-6 rounded-md flex items-center justify-center text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 transition-colors"
                      title="تعديل"
                    >
                      <Edit className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={e => { e.stopPropagation(); setEditId(w.id); setDeleteError(null); setShowDeleteDialog(true); }}
                      className="w-6 h-6 rounded-md flex items-center justify-center text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                      title="حذف"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {/* ══ نافذة تأكيد الحذف (list view) ══ */}
      {view === "form" && (
        <WarehouseWindow
          current={editId ? (warehouseList.find((w: any) => w.id === editId) as any) ?? null : null}
          list={warehouseList as any}
          onOpen={(id) => setEditId(id)}
          onNew={() => setEditId(null)}
          onDelete={(id) => { setEditId(id); setDeleteError(null); setShowDeleteDialog(true); }}
          onClose={() => { setView("list"); setEditId(null); }}
        />
      )}
      <Dialog open={showDeleteDialog} onOpenChange={(open) => { setShowDeleteDialog(open); if (!open) setDeleteError(null); }}>
        <DialogContent className="max-w-sm" dir="rtl">
          <DialogHeader>
            <DialogTitle className="text-right text-base">هل تريد حذف هذا المخزن؟</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-500 text-right">
            سيتم إلغاء تفعيل المخزن وإخفاؤه من القوائم. يمكن استعادته لاحقاً عند الحاجة.
          </p>
          {deleteError && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 text-right">
              {deleteError}
            </div>
          )}
          <DialogFooter className="flex-row-reverse gap-2 sm:flex-row-reverse">
            <Button
              variant="destructive"
              className="flex-1"
              onClick={() => { setDeleteError(null); deleteWarehouse.mutate({ id: editId! }); }}
              disabled={deleteWarehouse.isPending}
            >
              {deleteWarehouse.isPending ? "جارٍ الحذف..." : "حذف"}
            </Button>
            <Button
              variant="outline"
              className="flex-1"
              onClick={() => { setShowDeleteDialog(false); setDeleteError(null); }}
            >
              إلغاء
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
