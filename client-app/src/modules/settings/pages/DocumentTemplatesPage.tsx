import { useState, useCallback, useEffect, useRef } from "react";
import { Input } from "@/core/ui/input";
import { SelectItem } from "@/core/ui/select";
import RightClickSelect from "@/core/ui/RightClickSelect";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { Button } from "@/core/ui/button";
import { trpc } from "@/shared/lib/trpc";
import { useCentralRecordNavigation } from "@/shared/hooks/useCentralRecordNavigation";
import {
  BookOpen, BookMarked, RotateCcw, ClipboardList, ArrowLeftRight, Tag,
  Plus, Save, Trash2, ChevronFirst, ChevronLast,
  ChevronLeft as CLeft, ChevronRight as CRight, FileText, Star,
  Paintbrush, CheckCircle2, Circle, LayoutTemplate, Globe2, Palette, Table2,
} from "lucide-react";
import { toast } from "sonner";
import { notifyNoChanges } from "@/shared/hooks/useSavedForm";
import PrintTemplateDesigner, { type TemplateLayout } from "@/shared/components/PrintTemplateDesigner";

/* ──────────────── config_v1 constants ──────────────── */
const DEFAULT_COLS: TemplateLayout["columns"] = {
  num: true, code: true, name: true, unit: false,
  qty: true, price: true, discount: true,
  taxable: true, taxRate: true, taxAmt: true, total: true,
};
const DEFAULT_SECS: TemplateLayout["sections"] = {
  sellerInfo: true, customerInfo: true,
  amountInWords: true, pageNumber: true, signatures: false,
};
const COL_LIST: { key: keyof TemplateLayout["columns"]; ar: string }[] = [
  { key: "num",      ar: "م"                        },
  { key: "code",     ar: "رقم الصنف"                },
  { key: "name",     ar: "اسم الصنف / الخدمة"       },
  { key: "unit",     ar: "وحدة"                     },
  { key: "qty",      ar: "الكمية"                    },
  { key: "price",    ar: "سعر الوحدة"               },
  { key: "discount", ar: "الخصومات"                 },
  { key: "taxable",  ar: "المبلغ الخاضع للضريبة"    },
  { key: "taxRate",  ar: "نسبة الضريبة"             },
  { key: "taxAmt",   ar: "مبلغ الضريبة"             },
  { key: "total",    ar: "المجموع (شامل ضريبة)"     },
];
const SEC_LIST: { key: keyof TemplateLayout["sections"]; ar: string }[] = [
  { key: "sellerInfo",    ar: "بيانات البائع / المورد" },
  { key: "customerInfo",  ar: "بيانات العميل"          },
  { key: "amountInWords", ar: "المبلغ كتابةً"          },
  { key: "pageNumber",    ar: "رقم الصفحة"             },
  { key: "signatures",    ar: "خانات التوقيع"          },
];
const PRESET_COLORS = [
  "#406B93","#1D4ED8","#7C3AED","#059669","#DC2626","#D97706","#0891B2","#374151",
];

/* ──────────────── types ──────────────── */
type TplForm = {
  code: string; nameAr: string; nameEn: string;
  paperSize: string; orientation: string;
  isDefault: boolean; isActive: boolean;
  notes: string; layoutJson: string | null;
};
type Tpl = {
  id: number; docType: string; sortOrder: number;
  isActive: boolean; layoutJson?: string | null;
} & TplForm;

const EMPTY: TplForm = {
  code: "", nameAr: "", nameEn: "",
  paperSize: "A4", orientation: "portrait",
  isDefault: false, isActive: true,
  notes: "", layoutJson: null,
};

/* ──────────────── document categories ──────────────── */
const DOC_TYPES = [
  { id: "sales_invoice",    label: "فاتورة مبيعات",    icon: <BookOpen className="w-3.5 h-3.5" /> },
  { id: "pos_receipt",      label: "إيصال نقاط البيع", icon: <LayoutTemplate className="w-3.5 h-3.5" /> },
  { id: "sales_return",     label: "مردود مبيعات",     icon: <RotateCcw className="w-3.5 h-3.5" /> },
  { id: "purchase_invoice", label: "فاتورة مشتريات",   icon: <BookMarked className="w-3.5 h-3.5" /> },
  { id: "purchase_return",  label: "مردود مشتريات",    icon: <RotateCcw className="w-3.5 h-3.5" /> },
  { id: "stock_receipt",    label: "إذن استلام مخزني", icon: <ClipboardList className="w-3.5 h-3.5" /> },
  { id: "stock_issue",      label: "إذن صرف مخزني",    icon: <ClipboardList className="w-3.5 h-3.5" /> },
  { id: "stock_transfer",   label: "تحويل مخزني",      icon: <ArrowLeftRight className="w-3.5 h-3.5" /> },
  { id: "receipt_voucher",  label: "سند قبض",           icon: <Tag className="w-3.5 h-3.5" /> },
  { id: "payment_voucher",  label: "سند صرف",           icon: <Tag className="w-3.5 h-3.5" /> },
];

/* ──────────────── small atoms ──────────────── */
const FI = ({ value, onChange, placeholder, disabled }: { value: string; onChange: (v: string) => void; placeholder?: string; disabled?: boolean }) => (
  <Input value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} disabled={disabled}
    className="h-7 text-[11px] px-2 border-slate-200 focus:border-indigo-400 focus-visible:ring-0 focus-visible:ring-offset-0 bg-white rounded disabled:bg-slate-50 disabled:text-slate-400" />
);
const FS = ({ value, onValueChange, children }: { value: string; onValueChange: (v: string) => void; children: React.ReactNode }) => (
  <RightClickSelect value={value} onValueChange={onValueChange} placeholder="— اختر —" className="w-full">
    {children}
  </RightClickSelect>
);
const P = ({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) => (
  <div className="overflow-hidden" style={{ border: "1px solid #e8edf3", borderRadius: 6, boxShadow: "0 1px 2px rgba(0,0,0,0.04)" }}>
    <div className="px-3 py-1.5 flex items-center justify-between" style={{ background: "linear-gradient(to left, #f0ece3, #e8e3d8)", borderBottom: "1px solid #d8d3c8" }}>
      <span className="font-semibold text-indigo-800 text-[12px]">{title}</span>
      {action}
    </div>
    <div className="px-3 py-2.5" style={{ background: "#FDFAF5" }}>{children}</div>
  </div>
);
const R = ({ label, lw = 110, children }: { label: string; lw?: number; children: React.ReactNode }) => (
  <div className="flex items-center gap-2 min-w-0">
    <span className="text-[11px] text-slate-500 font-medium shrink-0" style={{ width: lw }}>{label}</span>
    <div className="flex-1 min-w-0">{children}</div>
  </div>
);
const CB = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) => (
  <label className="flex items-center gap-1.5 cursor-pointer select-none">
    <input type="checkbox" className="w-3.5 h-3.5 accent-indigo-600" checked={checked} onChange={e => onChange(e.target.checked)} />
    <span className="text-[11px] text-slate-600">{label}</span>
  </label>
);

/* ──────────────── main component ──────────────── */
export default function DocumentTemplatesPage() {
  const [selectedType, setSelectedType] = useState("sales_invoice");
  const [view, setView]                 = useState<"list" | "form" | "designer">("list");
  const [editId, setEditId]             = useState<number | null>(null);
  const [form, setForm]                 = useState<TplForm>({ ...EMPTY });
  const [isDirty, setIsDirty]           = useState(false);
  const [showDelete, setShowDelete]     = useState(false);

  const listQuery  = trpc.documentTemplates.list.useQuery({ docType: selectedType });
  const templates: Tpl[] = (listQuery.data ?? []) as Tpl[];
  const seedMut = trpc.documentTemplates.seedDefaults.useMutation({
    onSuccess: r => { if (r.seeded) listQuery.refetch(); },
  });

  const seedDefaultMut = trpc.documentTemplates.seedDefault.useMutation({
    onSuccess: r => { if (r.seeded) listQuery.refetch(); },
  });

  // عند التحميل: seed الكل مرة واحدة
  const seedCalledRef = useRef(false);
  useEffect(() => {
    if (!seedCalledRef.current) {
      seedCalledRef.current = true;
      seedMut.mutate();
    }
  }, []);

  // عند خلو القائمة لنوع معين: حاول seed الافتراضي لهذا النوع تحديداً
  useEffect(() => {
    if (!listQuery.isLoading && listQuery.data?.length === 0 && !seedDefaultMut.isPending) {
      seedDefaultMut.mutate({ docType: selectedType });
    }
  }, [selectedType, listQuery.data, listQuery.isLoading]);

  const createMut = trpc.documentTemplates.create.useMutation({
    onSuccess: row => {
      toast.success("تم حفظ النموذج ✓");
      listQuery.refetch();
      setEditId(row.id);
      setIsDirty(false);
    },
    onError: e => toast.error(e.message),
  });
  const updateMut = trpc.documentTemplates.update.useMutation({
    onSuccess: () => {
      toast.success("تم تحديث النموذج ✓");
      listQuery.refetch();
      setIsDirty(false);
    },
    onError: e => toast.error(e.message),
  });
  const deleteMut = trpc.documentTemplates.delete.useMutation({
    onSuccess: () => {
      toast.success("تم حذف النموذج");
      listQuery.refetch();
      setView("list");
      setEditId(null);
    },
    onError: e => toast.error(e.message),
  });

  const set = <K extends keyof TplForm>(k: K, v: TplForm[K]) => {
    setForm(p => ({ ...p, [k]: v }));
    setIsDirty(true);
  };

  const applyTemplateRecord = useCallback((t: Tpl) => {
    setForm({
      code:        t.code ?? "",
      nameAr:      t.nameAr ?? "",
      nameEn:      t.nameEn ?? "",
      paperSize:   t.paperSize ?? "A4",
      orientation: t.orientation ?? "portrait",
      isDefault:   t.isDefault ?? false,
      isActive:    t.isActive ?? true,
      notes:       t.notes ?? "",
      layoutJson:  t.layoutJson ?? null,
    });
    setEditId(t.id);
    setIsDirty(false);
    setView("form");
  }, []);

  const handleSave = useCallback(async (): Promise<boolean> => {
    if (editId !== null && !isDirty) { notifyNoChanges(); return true; }
    if (!form.code.trim())   { toast.error("رقم النموذج مطلوب");  return false; }
    if (!form.nameAr.trim()) { toast.error("اسم النموذج مطلوب"); return false; }
    const payload = {
      code:        form.code.trim(),
      nameAr:      form.nameAr.trim(),
      nameEn:      form.nameEn.trim() || undefined,
      docType:     selectedType,
      paperSize:   form.paperSize,
      orientation: form.orientation,
      isDefault:   form.isDefault,
      isActive:    form.isActive,
      layoutJson:  form.layoutJson ?? undefined,
      notes:       form.notes || undefined,
      sortOrder:   0,
    };
    try {
      if (editId !== null) {
        await updateMut.mutateAsync({ id: editId, ...payload });
      } else {
        await createMut.mutateAsync(payload);
      }
      return true;
    } catch {
      return false;
    }
  }, [createMut, editId, form, isDirty, selectedType, updateMut]);

  const centralNav = useCentralRecordNavigation<Tpl, number>({
    records: templates,
    currentRecordId: editId,
    setCurrentRecordId: setEditId,
    getRecordId: t => t.id,
    loadRecord: async id => templates.find(t => t.id === id) ?? null,
    onRecordLoaded: applyTemplateRecord,
    activeTab: selectedType,
    isDirty,
    isEmpty: () => !form.code.trim() && !form.nameAr.trim() && !form.nameEn.trim() && !form.notes.trim() && !form.layoutJson,
    saveCurrentRecord: handleSave,
    discardCurrentRecord: () => setIsDirty(false),
  });
  const { handlers, showUnsavedDialog, unsavedDialogActions, requestTransition, requestRecordNavigation } = centralNav;

  const openNew = useCallback(() => {
    requestTransition(() => {
      setForm({ ...EMPTY });
      setEditId(null);
      setIsDirty(false);
      setView("form");
    });
  }, [requestTransition]);

  const openEdit = useCallback((t: Tpl) => {
    requestRecordNavigation(t.id);
  }, [requestRecordNavigation]);

  /* ── designer callbacks ── */
  const handleDesignerSave = useCallback((layout: TemplateLayout) => {
    if (editId === null) { toast.error("احفظ النموذج أولاً قبل التصميم"); return; }
    const jsonStr = JSON.stringify(layout);
    setForm(p => ({ ...p, layoutJson: jsonStr }));
    updateMut.mutate({ id: editId, layoutJson: jsonStr });
  }, [editId, updateMut]);

  const openDesigner = () => {
    if (!editId) {
      toast.info("احفظ النموذج أولاً ثم افتح المصمم");
      handleSave();
      return;
    }
    setView("designer");
  };

  const handleDelete = () => {
    if (editId !== null) deleteMut.mutate({ id: editId });
    setShowDelete(false);
  };

  const currentIdx = editId !== null ? templates.findIndex(t => t.id === editId) : -1;
  const selectType = (id: string) => requestTransition(() => { setSelectedType(id); setView("list"); setEditId(null); setIsDirty(false); });
  const currentTypeMeta = DOC_TYPES.find(d => d.id === selectedType);
  const parsedLayout = (() => {
    try { return form.layoutJson ? JSON.parse(form.layoutJson) as TemplateLayout : null; }
    catch { return null; }
  })();

  /* ── helpers to update config_v1 fields inline ── */
  const getBaseCfg = (): TemplateLayout => parsedLayout ?? {
    version: 1, type: "config_v1",
    paperSize: form.paperSize, orientation: form.orientation as any,
    elements: [], language: "bilingual", primaryColor: "#406B93",
    columns: { ...DEFAULT_COLS }, sections: { ...DEFAULT_SECS }, minRows: 5,
  };
  const setLayoutCfg = <K extends keyof TemplateLayout>(k: K, v: TemplateLayout[K]) => {
    const updated = { ...getBaseCfg(), [k]: v };
    setForm(p => ({ ...p, layoutJson: JSON.stringify(updated) }));
    setIsDirty(true);
  };
  const patchCol = (k: keyof TemplateLayout["columns"], v: boolean) => {
    const base = getBaseCfg();
    const updated = { ...base, columns: { ...base.columns, [k]: v } };
    setForm(p => ({ ...p, layoutJson: JSON.stringify(updated) }));
    setIsDirty(true);
  };
  const patchSec = (k: keyof TemplateLayout["sections"], v: boolean) => {
    const base = getBaseCfg();
    const updated = { ...base, sections: { ...base.sections, [k]: v } };
    setForm(p => ({ ...p, layoutJson: JSON.stringify(updated) }));
    setIsDirty(true);
  };

  const cfgLang    = parsedLayout?.language     ?? "bilingual";
  const cfgColor   = parsedLayout?.primaryColor ?? "#406B93";
  const cfgCols    = { ...DEFAULT_COLS, ...parsedLayout?.columns };
  const cfgSecs    = { ...DEFAULT_SECS, ...parsedLayout?.sections };
  const cfgMinRows = parsedLayout?.minRows ?? 5;

  /* show config panel for invoice-style doc types */
  const showCfgPanel = ["sales_invoice","sales_return","purchase_invoice","purchase_return","receipt_voucher","payment_voucher"].includes(selectedType);

  /* ══════════════════ designer full-screen mode ══════════════════ */
  if (view === "designer") {
    return (
      <PrintTemplateDesigner
        templateName={form.nameAr || "نموذج جديد"}
        paperSize={form.paperSize}
        orientation={form.orientation}
        initialLayout={parsedLayout}
        onSave={handleDesignerSave}
        onBack={() => setView("form")}
        isSaving={updateMut.isPending}
      />
    );
  }

  /* ══════════════════ normal list / form view ══════════════════ */
  return (
    <div className="flex h-full overflow-hidden" dir="rtl">

      {/* ── Sidebar ── */}
      <div className="w-44 shrink-0 overflow-y-auto" style={{ background: "#E4E0D6", borderLeft: "1px solid #d8d3c8" }}>
        <div className="px-3 py-2 border-b border-slate-200">
          <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wide">نماذج المستندات</span>
        </div>
        {DOC_TYPES.map(dt => {
          const count = 0;
          const active = selectedType === dt.id;
          return (
            <button key={dt.id} onClick={() => selectType(dt.id)}
              className={`w-full flex items-center gap-2 px-3 py-2 text-[11px] transition-colors text-right ${
                active ? "bg-indigo-600 text-white font-semibold" : "text-slate-600 hover:bg-indigo-50 hover:text-indigo-700"
              }`}>
              <span className={active ? "text-white" : "text-slate-400"}>{dt.icon}</span>
              <span className="leading-tight flex-1">{dt.label}</span>
            </button>
          );
        })}
      </div>

      {/* ── Main Area ── */}
      <div className="flex-1 flex flex-col overflow-hidden">

        {/* Toolbar */}
        <div className="flex items-center gap-1 px-3 py-1.5 border-b shrink-0" style={{ background: "#E8EBF0", borderBottomColor: "#C8CDD6", boxShadow: "0 2px 4px rgba(0,0,0,0.05)" }}>
          <span className="text-[11px] font-semibold text-slate-700 ml-2">{currentTypeMeta?.label}</span>
          <div className="flex-1" />

          {view === "form" && (
            <>
              <Button size="sm" variant="ghost"
                className="h-7 px-2 text-[11px] gap-1 text-purple-700 hover:bg-purple-50 border border-purple-200"
                onClick={openDesigner}>
                <Paintbrush className="w-3.5 h-3.5" />
                تصميم النموذج
              </Button>
              <div className="w-px h-5 bg-slate-200 mx-0.5" />
            </>
          )}
          <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px] gap-1 text-green-700 hover:bg-green-50"
            onClick={handleSave} disabled={createMut.isPending || updateMut.isPending}>
            <Save className="w-3.5 h-3.5" /> حفظ
          </Button>
          <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px] gap-1 text-indigo-700 hover:bg-indigo-50"
            onClick={openNew}>
            <Plus className="w-3.5 h-3.5" /> جديد
          </Button>
          <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px] gap-1 text-red-600 hover:bg-red-50"
            onClick={() => { if (editId !== null) setShowDelete(true); }} disabled={editId === null}>
            <Trash2 className="w-3.5 h-3.5" /> حذف
          </Button>
          <div className="w-px h-5 bg-slate-200 mx-1" />
          <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-slate-500 hover:bg-slate-100"
            onClick={handlers.first} disabled={!centralNav.hasRecord || centralNav.currentIndex <= 0}>
            <ChevronLast className="w-3.5 h-3.5" />
          </Button>
          <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-slate-500 hover:bg-slate-100"
            onClick={handlers.previous} disabled={!centralNav.hasPrevious}>
            <CRight className="w-3.5 h-3.5" />
          </Button>
          <span className="text-[10px] text-slate-500 w-12 text-center">
            {view === "form" && currentIdx >= 0 ? `${currentIdx + 1}/${templates.length}` : `0/${templates.length}`}
          </span>
          <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-slate-500 hover:bg-slate-100"
            onClick={handlers.next} disabled={!centralNav.hasNext}>
            <CLeft className="w-3.5 h-3.5" />
          </Button>
          <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-slate-500 hover:bg-slate-100"
            onClick={handlers.last} disabled={!centralNav.hasRecord || centralNav.currentIndex >= templates.length - 1}>
            <ChevronFirst className="w-3.5 h-3.5" />
          </Button>
        </div>

        {/* Content */}
        {view === "list" ? (
          /* ─── List ─── */
          <div className="flex-1 overflow-y-auto p-3">
            {listQuery.isLoading ? (
              <div className="text-center text-slate-400 text-[11px] py-8">جاري التحميل…</div>
            ) : templates.length === 0 ? (
              <div className="text-center text-slate-400 text-[11px] py-12">
                <FileText className="w-10 h-10 mx-auto mb-2 opacity-30" />
                <p>لا توجد نماذج لـ {currentTypeMeta?.label}</p>
                <button onClick={openNew} className="mt-2 text-indigo-600 hover:underline text-[11px]">+ إضافة نموذج جديد</button>
              </div>
            ) : (
              <table className="w-full text-[11px] border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200">
                    <th className="text-right px-3 py-2 font-semibold text-slate-600 w-24">رقم النموذج</th>
                    <th className="text-right px-3 py-2 font-semibold text-slate-600">اسم النموذج</th>
                    <th className="text-right px-3 py-2 font-semibold text-slate-600 w-20">حجم الورق</th>
                    <th className="text-right px-3 py-2 font-semibold text-slate-600 w-20">الاتجاه</th>
                    <th className="text-right px-3 py-2 font-semibold text-slate-600 w-24">التصميم</th>
                    <th className="text-right px-3 py-2 font-semibold text-slate-600 w-20">الحالة</th>
                    <th className="text-right px-3 py-2 font-semibold text-slate-600 w-16">افتراضي</th>
                  </tr>
                </thead>
                <tbody>
                  {templates.map(t => {
                    let elCount = 0;
                    try {
                      if (t.layoutJson) elCount = (JSON.parse(t.layoutJson) as TemplateLayout).elements?.length ?? 0;
                    } catch {}
                    return (
                      <tr key={t.id} onClick={() => openEdit(t)}
                        className="border-b border-slate-100 hover:bg-indigo-50 cursor-pointer transition-colors">
                        <td className="px-3 py-2 font-mono text-indigo-700">{t.code}</td>
                        <td className="px-3 py-2 text-slate-800 font-medium">{t.nameAr}</td>
                        <td className="px-3 py-2 text-slate-500">{t.paperSize}</td>
                        <td className="px-3 py-2 text-slate-500">{t.orientation === "portrait" ? "عمودي" : "أفقي"}</td>
                        <td className="px-3 py-2">
                          {elCount > 0 ? (
                            <span className="flex items-center gap-1 text-purple-600 bg-purple-50 rounded px-1.5 py-0.5 w-fit text-[9px] font-medium">
                              <LayoutTemplate className="w-3 h-3" />
                              {elCount} عنصر
                            </span>
                          ) : (
                            <span className="text-[9px] text-slate-300">— دون تصميم —</span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          {t.isActive ? (
                            <span className="flex items-center gap-1 text-emerald-600 text-[10px]">
                              <CheckCircle2 className="w-3 h-3" /> فعال
                            </span>
                          ) : (
                            <span className="flex items-center gap-1 text-slate-400 text-[10px]">
                              <Circle className="w-3 h-3" /> معطّل
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-center">
                          {t.isDefault && <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-400 mx-auto" />}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        ) : (
          /* ─── Form ─── */
          <div className="flex-1 overflow-y-auto p-4 space-y-3">

            {/* بيانات النموذج */}
            <P title="بيانات النموذج">
              <div className="grid grid-cols-2 gap-x-5 gap-y-2">
                <R label="رقم النموذج *">
                  <FI value={form.code} onChange={v => set("code", v)} placeholder="T001" />
                </R>
                <R label="اسم النموذج *">
                  <FI value={form.nameAr} onChange={v => set("nameAr", v)} placeholder="نموذج الفاتورة الرئيسي" />
                </R>
                <R label="الاسم الإنجليزي">
                  <FI value={form.nameEn} onChange={v => set("nameEn", v)} placeholder="Invoice Template" />
                </R>
                <R label="نوع المستند">
                  <FI value={currentTypeMeta?.label ?? ""} onChange={() => {}} disabled />
                </R>
                <R label="حجم الورق">
                  <FS value={form.paperSize} onValueChange={v => set("paperSize", v)}>
                    <SelectItem value="A4">A4 (210×297mm)</SelectItem>
                    <SelectItem value="A5">A5 (148×210mm)</SelectItem>
                    <SelectItem value="Letter">Letter (216×279mm)</SelectItem>
                    <SelectItem value="Thermal80">حراري 80mm</SelectItem>
                    <SelectItem value="Thermal58">حراري 58mm</SelectItem>
                  </FS>
                </R>
                <R label="الاتجاه">
                  <FS value={form.orientation} onValueChange={v => set("orientation", v)}>
                    <SelectItem value="portrait">عمودي (Portrait)</SelectItem>
                    <SelectItem value="landscape">أفقي (Landscape)</SelectItem>
                  </FS>
                </R>
                <R label="الحالة">
                  <FS value={form.isActive ? "active" : "inactive"} onValueChange={v => set("isActive", v === "active")}>
                    <SelectItem value="active">✓ فعال</SelectItem>
                    <SelectItem value="inactive">✗ غير فعال</SelectItem>
                  </FS>
                </R>
                <div className="flex items-center">
                  <CB label="نموذج افتراضي لهذا النوع" checked={form.isDefault} onChange={v => set("isDefault", v)} />
                </div>
              </div>
            </P>

            {/* تصميم النموذج */}
            <P title="تصميم النموذج">
              <div className="flex items-center gap-4">
                <div className="flex-1">
                  {parsedLayout && parsedLayout.elements.length > 0 ? (
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                      <span className="text-[11px] text-emerald-700 font-medium">
                        يوجد تصميم محفوظ · {parsedLayout.elements.length} عنصر
                      </span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-slate-300 shrink-0" />
                      <span className="text-[11px] text-slate-400">لم يتم تصميم هذا النموذج بعد</span>
                    </div>
                  )}
                  <p className="text-[10px] text-slate-400 mt-1">
                    افتح مصمم القوالب لتحديد أماكن العناصر على الورقة (رأس الصفحة، بيانات العميل، جدول الأصناف، الإجماليات…)
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {parsedLayout && parsedLayout.elements.length > 0 && (
                    <button
                      title="إعادة ضبط التصميم للنموذج الافتراضي المدمج"
                      onClick={() => {
                        if (!confirm("سيتم استبدال التصميم الحالي بالتصميم الافتراضي. هل أنت متأكد؟")) return;
                        seedDefaultMut.mutate({ docType: selectedType, forceReset: true });
                      }}
                      disabled={seedDefaultMut.isPending}
                      className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 text-slate-600 text-[11px] font-medium hover:bg-slate-200 border border-slate-200 transition-colors">
                      <RotateCcw className="w-3.5 h-3.5" />
                      استعادة الافتراضي
                    </button>
                  )}
                  <button onClick={openDesigner}
                    className="flex items-center gap-2 px-4 py-2 rounded-lg bg-purple-600 text-white text-[12px] font-medium hover:bg-purple-700 shadow-sm transition-colors">
                    <Paintbrush className="w-4 h-4" />
                    {parsedLayout && parsedLayout.elements.length > 0 ? "تعديل التصميم" : "تصميم النموذج"}
                  </button>
                </div>
              </div>
              {parsedLayout && parsedLayout.elements.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {parsedLayout.elements.slice(0, 8).map((el, i) => (
                    <span key={el.id} className="text-[9px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
                      {el.type}
                    </span>
                  ))}
                  {parsedLayout.elements.length > 8 && (
                    <span className="text-[9px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-400">
                      +{parsedLayout.elements.length - 8} أخرى
                    </span>
                  )}
                </div>
              )}
            </P>

            {/* ── إعدادات الفاتورة (config_v1) ── */}
            {showCfgPanel && (
              <P title="إعدادات طباعة الفاتورة">
                <div className="space-y-4">

                  {/* اللغة */}
                  <div>
                    <div className="flex items-center gap-1.5 mb-2">
                      <Globe2 className="w-3.5 h-3.5 text-indigo-500" />
                      <span className="text-[11px] font-semibold text-slate-600">لغة الطباعة</span>
                    </div>
                    <div className="flex gap-2">
                      {[
                        { v: "bilingual", label: "ثنائي اللغة (عربي + إنجليزي)" },
                        { v: "ar",        label: "عربي فقط" },
                      ].map(o => (
                        <button key={o.v}
                          onClick={() => setLayoutCfg("language", o.v as any)}
                          className={`flex-1 py-1.5 rounded border text-[11px] transition-colors font-medium ${cfgLang === o.v ? "border-indigo-500 bg-indigo-50 text-indigo-700" : "border-slate-200 text-slate-500 hover:border-slate-300"}`}>
                          {o.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* اللون الرئيسي */}
                  <div>
                    <div className="flex items-center gap-1.5 mb-2">
                      <Palette className="w-3.5 h-3.5 text-indigo-500" />
                      <span className="text-[11px] font-semibold text-slate-600">اللون الرئيسي</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="flex gap-1.5 flex-wrap">
                        {PRESET_COLORS.map(c => (
                          <button key={c}
                            onClick={() => setLayoutCfg("primaryColor", c)}
                            className="w-6 h-6 rounded-full border-2 hover:scale-110 transition-transform"
                            style={{ background: c, borderColor: cfgColor === c ? "#fff" : "transparent", outline: cfgColor === c ? `2.5px solid ${c}` : "none", outlineOffset: 2 }} />
                        ))}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input type="color" value={cfgColor}
                          onChange={e => setLayoutCfg("primaryColor", e.target.value)}
                          className="w-8 h-7 rounded cursor-pointer border border-slate-200 p-0.5" />
                        <span className="text-[10px] font-mono text-slate-400">{cfgColor}</span>
                      </div>
                    </div>
                  </div>

                  {/* أعمدة الجدول */}
                  <div>
                    <div className="flex items-center gap-1.5 mb-2">
                      <Table2 className="w-3.5 h-3.5 text-indigo-500" />
                      <span className="text-[11px] font-semibold text-slate-600">أعمدة جدول الأصناف</span>
                    </div>
                    <div className="grid grid-cols-2 gap-x-6 gap-y-1">
                      {COL_LIST.map(c => (
                        <label key={c.key} className="flex items-center gap-1.5 cursor-pointer select-none">
                          <input type="checkbox" className="w-3.5 h-3.5 accent-indigo-600"
                            checked={cfgCols[c.key]}
                            onChange={e => patchCol(c.key, e.target.checked)} />
                          <span className={`text-[11px] ${cfgCols[c.key] ? "text-slate-700" : "text-slate-300"}`}>{c.ar}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  {/* الأقسام + صفوف فارغة */}
                  <div className="grid grid-cols-2 gap-6">
                    <div>
                      <div className="flex items-center gap-1.5 mb-2">
                        <FileText className="w-3.5 h-3.5 text-indigo-500" />
                        <span className="text-[11px] font-semibold text-slate-600">الأقسام</span>
                      </div>
                      <div className="space-y-1">
                        {SEC_LIST.map(s => (
                          <label key={s.key} className="flex items-center gap-1.5 cursor-pointer select-none">
                            <input type="checkbox" className="w-3.5 h-3.5 accent-indigo-600"
                              checked={cfgSecs[s.key]}
                              onChange={e => patchSec(s.key, e.target.checked)} />
                            <span className={`text-[11px] ${cfgSecs[s.key] ? "text-slate-700" : "text-slate-300"}`}>{s.ar}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] font-semibold text-slate-600 mb-2">
                        الصفوف الفارغة الأدنى: <span className="text-indigo-600 font-bold">{cfgMinRows}</span>
                      </div>
                      <input type="range" min={0} max={15} step={1} value={cfgMinRows}
                        onChange={e => setLayoutCfg("minRows", Number(e.target.value))}
                        className="w-full accent-indigo-600" />
                      <div className="flex justify-between text-[9px] text-slate-300 mt-0.5">
                        <span>0</span><span>15</span>
                      </div>
                    </div>
                  </div>

                </div>
              </P>
            )}

            {/* ملاحظات */}
            <P title="وصف وملاحظات">
              <textarea
                value={form.notes}
                onChange={e => set("notes", e.target.value)}
                placeholder="وصف النموذج أو ملاحظات التخصيص…"
                rows={3}
                className="w-full text-[11px] px-2 py-1.5 border border-slate-200 rounded resize-none focus:outline-none focus:border-indigo-400 bg-white"
              />
            </P>

          </div>
        )}
      </div>

      {/* ── Unsaved Dialog ── */}
      <Dialog open={showUnsavedDialog} onOpenChange={open => { if (!open) unsavedDialogActions.onCancel(); }}>
        <DialogContent className="max-w-sm" dir="rtl">
          <DialogHeader><DialogTitle className="text-sm">تغييرات غير محفوظة</DialogTitle></DialogHeader>
          <p className="text-[12px] text-slate-500 py-1">يوجد تغييرات غير محفوظة، هل تريد الاستمرار؟</p>
          <DialogFooter className="gap-2">
            <Button size="sm" className="h-8 text-xs bg-indigo-600 hover:bg-indigo-700"
              onClick={unsavedDialogActions.onSave}>حفظ أولاً</Button>
            <Button size="sm" variant="outline" className="h-8 text-xs"
              onClick={unsavedDialogActions.onDiscard}>تجاهل</Button>
            <Button size="sm" variant="ghost" className="h-8 text-xs"
              onClick={unsavedDialogActions.onCancel}>إلغاء</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Delete Dialog ── */}
      <Dialog open={showDelete} onOpenChange={setShowDelete}>
        <DialogContent className="max-w-sm" dir="rtl">
          <DialogHeader><DialogTitle className="text-sm">تأكيد الحذف</DialogTitle></DialogHeader>
          <p className="text-[12px] text-slate-500 py-1">هل تريد حذف نموذج <strong>{form.nameAr}</strong>؟ سيُحذف معه التصميم المرفق.</p>
          <DialogFooter className="gap-2">
            <Button size="sm" variant="destructive" className="h-8 text-xs" onClick={handleDelete}>حذف</Button>
            <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => setShowDelete(false)}>إلغاء</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
