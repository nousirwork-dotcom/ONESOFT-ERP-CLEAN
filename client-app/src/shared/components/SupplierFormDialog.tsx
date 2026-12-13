import React, { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { notifyNoChanges } from "@/shared/hooks/useSavedForm";
import { Users } from "lucide-react";
import { trpc } from "@/shared/lib/trpc";
import { UnifiedBottomToolbar } from "@/components/unified-toolbar/UnifiedBottomToolbar";
import type { ToolbarActionMap } from "@/components/unified-toolbar/toolbar.types";
import { useModalAttention } from "@/modules/settings/pages/useModalAttention";
import { useUnsavedChangesGuard } from "@/core/hooks/useUnsavedChangesGuard";
import { UnsavedChangesDialog } from "@/shared/components/UnsavedChangesDialog";
import { PartyAccountsTab, PartyMainTab, usePartyBooks } from "@/shared/components/PartyMainTab";

type SupplierRecord = {
  id?: number;
  code?: string | null;
  name?: string | null;
  supplierType?: "individual" | "organization";
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  taxNumber?: string | null;
  registrationNumber?: string | null;
  recordPolicy?: "strict" | "flexible" | "foundation";
  foundationKey?: string | null;
  includeInFoundation?: boolean;
};

type SupplierTab =
  | "main"
  | "accounts"
  | "address"
  | "pricing"
  | "channels"
  | "balances"
  | "purchases"
  | "purchaseReturns";

const SUPPLIER_TABS: Array<{ id: SupplierTab; label: string }> = [
  { id: "main", label: "نافذة رئيسية" },
  { id: "accounts", label: "الحسابات" },
  { id: "address", label: "عنوان" },
  { id: "pricing", label: "التسعير والضوابط" },
  { id: "channels", label: "قنوات الإرسال" },
  { id: "balances", label: "أرصدة" },
  { id: "purchases", label: "مشتريات" },
  { id: "purchaseReturns", label: "مردودات مشتريات" },
];

interface Props {
  open: boolean;
  editData?: SupplierRecord | null;
  onClose: () => void;
  onSaved: () => void;
}

const EMPTY: SupplierRecord = {
  code: "",
  name: "",
  supplierType: "individual",
  phone: "",
  email: "",
  address: "",
  taxNumber: "",
  recordPolicy: "flexible",
  foundationKey: "",
  includeInFoundation: false,
};

export default function SupplierFormDialog({ open, editData, onClose, onSaved }: Props) {
  const [form, setForm] = useState<SupplierRecord>(EMPTY);
  const [tab, setTab] = useState<SupplierTab>("main");
  // After a new supplier is saved the window stays open on it.
  const [recordId, setRecordId] = useState<number | undefined>();
  const [journalId, setJournalId] = useState<number | null>(null);
  const books = usePartyBooks("supplier");
  const [savedCode, setSavedCode] = useState("");
  /** Its code is given once: a supplier that has one keeps it, with its book. */
  const coded = !!recordId && !!savedCode.trim();
  // A card still without a code takes the only book offered here.
  useEffect(() => { if (!coded && journalId == null && books.length === 1) setJournalId(books[0].id); }, [coded, journalId, books]);
  const [isDirty, setIsDirty] = useState(false);
  const [isShaking, setIsShaking] = useState(false);
  const modalRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const { contentRef: attentionRef, attractAttention } = useModalAttention();
  const utils = trpc.useUtils();
  const { confirmOpen, requestClose, confirmSave, confirmDiscard, confirmCancel } =
    useUnsavedChangesGuard({ isDirty });

  const create = trpc.suppliers.create.useMutation({
    onSuccess: () => { utils.suppliers.list.invalidate(); utils.documentJournals.previewNextNumber.invalidate(); toast.success("تم الحفظ"); onSaved(); },
    onError: e => toast.error(e.message),
  });
  const update = trpc.suppliers.update.useMutation({
    onSuccess: () => { utils.suppliers.list.invalidate(); utils.documentJournals.previewNextNumber.invalidate(); toast.success("تم الحفظ"); onSaved(); },
    onError: e => toast.error(e.message),
  });
  const remove = trpc.suppliers.delete.useMutation({
    onSuccess: () => { utils.suppliers.list.invalidate(); toast.success("تم حذف المورد"); onSaved(); onClose(); },
    onError: e => toast.error(e.message),
  });
  const isPending = create.isPending || update.isPending || remove.isPending;

  useEffect(() => {
    if (!open) return;
    setForm({ ...EMPTY, ...(editData ?? {}) });
    setRecordId(editData?.id);
    setSavedCode(editData?.code ?? "");
    setJournalId(((editData as { journalId?: number | null } | null | undefined)?.journalId) ?? null);
    setTab("main");
    setIsDirty(false);
  }, [open, editData]);

  const setField = (key: keyof SupplierRecord, value: unknown) => {
    setIsDirty(true);
    setForm(current => ({ ...current, [key]: value }));
  };

  const handleSave = async () => {
    // A supplier saved without a code before is saved again to take one.
    if (recordId && !isDirty && coded) { notifyNoChanges(); return; }
    if (!form.name?.trim()) {
      toast.error("يجب إدخال اسم المورد");
      throw new Error("validation");
    }
    if (!coded && !journalId && books.length > 0) {
      toast.error("اختر فرع المورد ليأخذ كوده من دفتره");
      setTab("accounts");
      throw new Error("validation");
    }
    const commonInput = {
      code: form.code || undefined,
      name: form.name.trim(),
      supplierType: form.supplierType ?? "individual",
      phone: form.phone || undefined,
      email: form.email || undefined,
      address: form.address || undefined,
      taxNumber: form.taxNumber || undefined,
      registrationNumber: form.registrationNumber || undefined,
      recordPolicy: form.recordPolicy,
      foundationKey: form.foundationKey || undefined,
      includeInFoundation: form.includeInFoundation,
    };
    // The code the book gave shows on the card.
    const made = recordId ? await update.mutateAsync({ id: recordId, ...commonInput, journalId }) : await create.mutateAsync({ ...commonInput, journalId });
    setRecordId(made.id); setJournalId(made.journalId ?? null);
    setSavedCode(made.code ?? ""); setForm(f => ({ ...f, code: made.code ?? f.code }));
    setIsDirty(false);
  };

  const handleClose = () => { requestClose(onClose); };
  const handleBackdrop = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    setIsShaking(false);
    requestAnimationFrame(() => setIsShaking(true));
    window.setTimeout(() => setIsShaking(false), 350);
    attractAttention();
    modalRef.current?.focus();
  };

  const actions = useMemo<ToolbarActionMap>(() => ({
    save: { supported: true, stateEnabled: !isPending, loading: isPending, onClick: handleSave },
    draft: { supported: false },
    new: {
      supported: true, stateEnabled: !isPending,
      onClick: () => {
        if (isDirty) {
          toast.info("احفظ المورد أو أغلق النافذة أولًا");
          return;
        }
        setRecordId(undefined);
        setForm(EMPTY);
        setIsDirty(false);
      },
    },
    duplicate: { supported: false },
    tools: { supported: true, stateEnabled: !isPending },
    edit: { supported: !!recordId, stateEnabled: !isPending, onClick: () => nameRef.current?.focus() },
    delete: {
      supported: !!recordId, stateEnabled: !isPending,
      onClick: () => { if (recordId && window.confirm(`هل تريد حذف المورد «${form.name ?? ""}»؟`)) remove.mutate({ id: recordId }); },
    },
    first: { supported: false }, previous: { supported: false },
    next: { supported: false }, last: { supported: false },
    approve: { supported: false }, cancel: { supported: false },
    preview: { supported: false }, send: { supported: false },
    print: { supported: !!recordId, onClick: () => window.print() },
    exit: { supported: true, stateEnabled: !isPending, onClick: handleClose },
  }), [recordId, form.name, handleClose, handleSave, isDirty, isPending, remove]);

  if (!open) return null;
  const title = recordId ? `تعديل المورد — ${form.name ?? ""}` : "إضافة مورد جديد";

  return (
    <div onMouseDown={handleBackdrop} style={{ position: "fixed", inset: 0, zIndex: 1200, background: "rgba(0,0,0,.45)", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div
        ref={node => { modalRef.current = node; attentionRef.current = node; }}
        tabIndex={-1}
        onMouseDown={event => event.stopPropagation()}
        className={`erp-standard-ui customer-form${isShaking ? " customer-modal-window-shake" : ""}`}
        dir="rtl"
        style={{ width: 940, maxWidth: "98vw", height: 620, maxHeight: "calc(100vh - 24px)", minHeight: 620, background: "var(--card)", border: "1px solid var(--border)", boxShadow: "0 8px 28px rgba(20,35,50,.42)", display: "flex", flexDirection: "column", overflow: "hidden", borderRadius: 5 }}
      >
        <div style={{ background: "var(--card)", borderBottom: "1px solid var(--border)", minHeight: 31, padding: "4px 8px", display: "flex", alignItems: "center", justifyContent: "space-between", flexShrink: 0 }}>
          <span style={{ color: "var(--foreground)", fontWeight: 700, fontSize: 12 }}><Users size={15} style={{ verticalAlign: "middle", marginLeft: 6 }} />{title}</span>
          <button type="button" onClick={handleClose} aria-label="إغلاق" style={{ width: 20, height: 18, background: "transparent", border: "1px solid var(--border)", color: "var(--muted-foreground)", fontSize: 11, fontWeight: 700, cursor: "pointer", borderRadius: 2 }}>×</button>
        </div>
        <div style={{ minHeight: 29, padding: "3px 10px", color: "var(--muted-foreground)", fontSize: 10, background: "var(--card)", borderBottom: "1px solid var(--border)", display: "flex", justifyContent: "space-between" }}>
          <b>{recordId ? "تعديل بيانات المورد" : "إضافة مورد جديد"}</b><span>{recordId ? `رقم السجل: ${recordId}` : "سجل جديد"} • {isDirty ? "تعديلات غير محفوظة" : "جاهز"}</span>
        </div>
        <div style={{ background: "color-mix(in srgb, var(--muted) 45%, var(--card))", borderBottom: "1px solid var(--border)", display: "flex", flexShrink: 0, overflowX: "auto", paddingRight: 7 }}>
          {SUPPLIER_TABS.map(item => (
            <button
              key={item.id}
              type="button"
              className="customer-tab-button"
              onClick={() => setTab(item.id)}
              style={{
                padding: "6px 12px 5px",
                fontSize: 10,
                fontWeight: tab === item.id ? 700 : 500,
                background: tab === item.id ? "var(--card)" : "transparent",
                color: tab === item.id ? "var(--foreground)" : "var(--muted-foreground)",
                border: "none",
                borderLeft: "1px solid var(--border)",
                borderBottom: tab === item.id ? "2px solid var(--card)" : "2px solid transparent",
                marginBottom: -1,
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div style={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", padding: "10px 12px" }}>
          {tab === "main" && (
            <PartyMainTab
              journalId={journalId}
              entityType="supplier"
              form={{
                code: form.code ?? "",
                name: form.name ?? "",
                partyType: form.supplierType,
                phone: form.phone ?? "",
                email: form.email ?? "",
                taxNumber: form.taxNumber ?? "",
                registrationNumber: form.registrationNumber ?? "",
              }}
              onChange={(key, value) => {
                const mapped = key === "partyType" ? "supplierType" : key;
                setField(mapped as keyof SupplierRecord, value);
              }}
              nameRef={nameRef}
              coded={coded}
            />
          )}
          {tab === "accounts" && <PartyAccountsTab entityType="supplier" partyId={recordId} coded={coded} journalId={journalId} onJournalChange={setJournalId} />}
          {tab === "address" && (
            <SupplierPanel title="العنوان التفصيلي">
              <label className="customer-field-label">
                <span>عنوان المورد</span>
                <textarea
                  value={form.address ?? ""}
                  onChange={event => setField("address", event.target.value)}
                  placeholder="العنوان التفصيلي الكامل..."
                  rows={5}
                  className="customer-field-input"
                  style={{ resize: "vertical", minHeight: 110, padding: "7px 8px" }}
                />
              </label>
            </SupplierPanel>
          )}
          {tab === "pricing" && (
            <SupplierPanel title="التسعير والضوابط" note="تُستخدم هذه الضوابط عند إنشاء فواتير مشتريات المورد.">
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px 14px" }}>
                <label className="customer-field-label">
                  <span>شروط الدفع (أيام)</span>
                  <input className="customer-field-input" type="number" min={0} placeholder="30" onChange={() => setIsDirty(true)} />
                </label>
                <label className="customer-field-label">
                  <span>الخصم الافتراضي %</span>
                  <input className="customer-field-input" type="number" min={0} max={100} step="0.01" placeholder="0.00" onChange={() => setIsDirty(true)} />
                </label>
              </div>
              <p className="customer-section-note" style={{ marginTop: 10 }}>
                الأرصدة وحركة المشتريات تُعرض من فواتير المشتريات بعد حفظ المورد.
              </p>
            </SupplierPanel>
          )}
          {tab === "channels" && <SupplierPanel title="قنوات الإرسال" note="لا توجد قنوات إرسال محفوظة لهذا المورد حاليًا." />}
          {tab === "balances" && <SupplierPanel title="أرصدة المورد" note="تُحتسب الأرصدة تلقائيًا من القيود وفواتير المشتريات." />}
          {tab === "purchases" && <SupplierPanel title="مشتريات المورد" note="ستظهر فواتير مشتريات المورد بعد حفظه وربط الحركات." />}
          {tab === "purchaseReturns" && <SupplierPanel title="مردودات مشتريات المورد" note="ستظهر مردودات مشتريات المورد بعد تسجيلها." />}
        </div>
        <UnifiedBottomToolbar actions={actions} />
      </div>
      <UnsavedChangesDialog open={confirmOpen} onSave={() => confirmSave(handleSave)} onDiscard={confirmDiscard} onCancel={confirmCancel} isSaving={isPending} />
    </div>
  );
}

function SupplierPanel({ title, note, children }: {
  title: string;
  note?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="customer-section" style={{ border: "1px solid var(--border)", borderRadius: 4, overflow: "hidden", background: "color-mix(in srgb, var(--muted) 20%, var(--card))" }}>
      <div style={{ borderBottom: "1px solid var(--border)", padding: "0 10px", minHeight: 28, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <span className="customer-section-title" style={{ fontSize: 10, lineHeight: "28px", fontWeight: 800, color: "var(--foreground)" }}>{title}</span>
        {note && <span className="customer-section-note" style={{ fontSize: 9, color: "#777" }}>{note}</span>}
      </div>
      <div style={{ padding: "10px" }}>{children}</div>
    </div>
  );
}