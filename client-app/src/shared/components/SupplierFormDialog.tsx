import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Truck } from "lucide-react";
import { notifyNoChanges } from "@/shared/hooks/useSavedForm";
import { trpc } from "@/shared/lib/trpc";
import { Input } from "@/core/ui/input";
import { FormSection, FormTab, FormWindow } from "@/shared/components/FormWindow";
import { PartyAccountsTab, PartyField, PartyMainTab, usePartyBooks } from "@/shared/components/PartyMainTab";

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
  journalId?: number | null;
};

interface Props {
  open: boolean;
  editData?: SupplierRecord | null;
  onClose: () => void;
  onSaved: () => void;
}

const EMPTY: SupplierRecord = {
  code: "", name: "", supplierType: "individual", phone: "", email: "", address: "", taxNumber: "",
  recordPolicy: "flexible", foundationKey: "", includeInFoundation: false,
};

/** نافذة إضافة / تعديل المورد، بنافذة البرنامج الموحدة (FormWindow) مثل كارت العميل. */
export default function SupplierFormDialog({ open, editData, onClose, onSaved }: Props) {
  const utils = trpc.useUtils();
  const [form, setForm] = useState<SupplierRecord>(EMPTY);
  // After a new supplier is saved the window stays open on it.
  const [saved, setSaved] = useState<SupplierRecord>(EMPTY);
  const [recordId, setRecordId] = useState<number | undefined>();
  const [journalId, setJournalId] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const books = usePartyBooks("supplier");
  const { data: suppliers = [] } = trpc.suppliers.list.useQuery(undefined, { enabled: open });

  /** Its code is given once: a supplier that has one keeps it, with its book. */
  const coded = !!recordId && !!saved.code?.trim();
  // A card still without a code takes the only book offered here.
  useEffect(() => { if (!coded && journalId == null && books.length === 1) setJournalId(books[0].id); }, [coded, journalId, books]);

  const show = (supplier: SupplierRecord | null) => {
    const data = { ...EMPTY, ...(supplier ?? {}) };
    setRecordId(supplier?.id);
    setJournalId(supplier?.journalId ?? null);
    setForm(data);
    setSaved(data);
    setDirty(false);
  };
  useEffect(() => {
    if (!open) return;
    show(editData ?? null);
    const focus = setTimeout(() => nameRef.current?.focus(), 80);
    return () => clearTimeout(focus);
  }, [open, editData]);

  const done = () => { utils.suppliers.list.invalidate(); utils.documentJournals.previewNextNumber.invalidate(); toast.success("تم الحفظ"); onSaved(); };
  const failed = (e: { message: string }) => toast.error(e.message);
  const create = trpc.suppliers.create.useMutation({ onSuccess: done, onError: failed });
  const update = trpc.suppliers.update.useMutation({ onSuccess: done, onError: failed });
  const remove = trpc.suppliers.delete.useMutation({
    onSuccess: () => { utils.suppliers.list.invalidate(); toast.success("تم حذف المورد"); onSaved(); onClose(); },
    onError: failed,
  });

  const set = (key: keyof SupplierRecord, value: unknown) => { setDirty(true); setForm(current => ({ ...current, [key]: value })); };

  const save = async () => {
    // A supplier saved without a code before is saved again to take one.
    if (recordId && !dirty && coded) { notifyNoChanges(); return; }
    const payload = {
      code: form.code || undefined,
      name: form.name?.trim() ?? "",
      supplierType: form.supplierType ?? "individual",
      phone: form.phone || undefined,
      email: form.email || undefined,
      address: form.address || undefined,
      taxNumber: form.taxNumber || undefined,
      registrationNumber: form.registrationNumber || undefined,
      recordPolicy: form.recordPolicy,
      foundationKey: form.foundationKey || undefined,
      includeInFoundation: form.includeInFoundation,
      journalId,
    };
    try {
      // The code the book gave shows on the card.
      const made = recordId ? await update.mutateAsync({ id: recordId, ...payload }) : await create.mutateAsync(payload);
      const kept = { ...form, code: made.code ?? form.code };
      setRecordId(made.id);
      setJournalId(made.journalId ?? null);
      setForm(kept);
      setSaved(kept);
      setDirty(false);
    } catch { /* the mutation shows why */ }
  };

  if (!open) return null;
  const note = (title: string, text: string) => <FormSection title={title}><p className="col-span-2 text-sm text-muted-foreground">{text}</p></FormSection>;

  return (
    <FormWindow icon={Truck} wide title={recordId ? saved.name || "المورد" : "إضافة مورد جديد"}
      hint={recordId ? `كود المورد: ${saved.code || "لم يُعطَ بعد، ويأخذه من دفتره عند الحفظ"}` : "بيانات المورد وفرعه وحسابه."}
      saving={create.isPending || update.isPending || remove.isPending} dirty={dirty}
      records={{ ids: suppliers.map(s => s.id), current: recordId ?? null, onOpen: id => { const next = suppliers.find(s => s.id === id); if (next) show(next as unknown as SupplierRecord); } }}
      onNew={() => { show(null); setTimeout(() => nameRef.current?.focus(), 50); }}
      onDelete={() => { if (recordId && window.confirm(`هل تريد حذف المورد «${saved.name ?? ""}»؟`)) remove.mutate({ id: recordId }); }}
      onPrint={recordId ? () => window.print() : undefined}
      onClose={onClose} onSubmit={() => void save()}>

      <FormTab id="main" label="نافذة رئيسية">
        <PartyMainTab entityType="supplier" partyId={recordId} coded={coded} journalId={journalId} nameRef={nameRef}
          form={{ code: form.code ?? "", name: form.name ?? "", partyType: form.supplierType, phone: form.phone ?? "", email: form.email ?? "", taxNumber: form.taxNumber ?? "", registrationNumber: form.registrationNumber ?? "" }}
          onChange={(key, value) => set((key === "partyType" ? "supplierType" : key) as keyof SupplierRecord, value)} />
      </FormTab>
      <FormTab id="accounts" label="الحسابات">
        <PartyAccountsTab entityType="supplier" partyId={recordId} coded={coded} journalId={journalId} onJournalChange={setJournalId} />
      </FormTab>
      <FormTab id="address" label="عنوان">
        <FormSection title="العنوان">
          <textarea aria-label="عنوان المورد" rows={5} value={form.address ?? ""} onChange={e => set("address", e.target.value)} placeholder="العنوان التفصيلي الكامل..."
            className="col-span-2 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" />
        </FormSection>
      </FormTab>
      <FormTab id="pricing" label="التسعير والضوابط">
        <FormSection title="التسعير والضوابط" hint="غير مفعّلة بعد: لا تُحفظ مع المورد.">
          <PartyField label="شروط الدفع (أيام)"><Input disabled type="number" placeholder="30" /></PartyField>
          <PartyField label="الخصم الافتراضي %"><Input disabled type="number" placeholder="0.00" /></PartyField>
        </FormSection>
      </FormTab>
      <FormTab id="channels" label="قنوات الإرسال">{note("قنوات الإرسال", "لا توجد قنوات إرسال محفوظة لهذا المورد حاليًا.")}</FormTab>
      <FormTab id="balances" label="أرصدة">{note("أرصدة المورد", "تُحتسب الأرصدة تلقائيًا من القيود وفواتير المشتريات.")}</FormTab>
      <FormTab id="purchases" label="مشتريات">{note("مشتريات المورد", "ستظهر فواتير مشتريات المورد بعد حفظه وربط الحركات.")}</FormTab>
      <FormTab id="purchaseReturns" label="مردودات مشتريات">{note("مردودات مشتريات المورد", "ستظهر مردودات مشتريات المورد بعد تسجيلها.")}</FormTab>
    </FormWindow>
  );
}
