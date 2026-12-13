import React from "react";
import { toast } from "sonner";
import { trpc } from "@/shared/lib/trpc";

export type PartyEntityType = "customer" | "supplier";
export type PartyType = "individual" | "organization";

export interface PartyMainForm {
  code?: string;
  name?: string;
  partyType?: PartyType;
  phone?: string;
  email?: string;
  taxNumber?: string;
  registrationNumber?: string;
}

interface Props {
  entityType: PartyEntityType;
  form: PartyMainForm;
  onChange: (key: keyof PartyMainForm, value: string) => void;
  nameRef?: React.RefObject<HTMLInputElement | null>;
  /** The saved file: its account shows, or opens. */
  partyId?: number;
  /** The customers'/suppliers' book it is added from (chosen on a new card, shown on a saved one). */
  journalId?: number | null;
  onJournalChange?: (id: number | null) => void;
}

const copy = {
  customer: {
    typeTitle: "نوع العميل",
    code: "كود العميل",
    codePlaceholder: "مثال: CU-001",
    name: "اسم العميل",
    namePlaceholder: "أدخل اسم العميل...",
    organizationName: "اسم المؤسسة",
    phone: "رقم الجوال",
    tax: "الرقم الضريبي",
  },
  supplier: {
    typeTitle: "نوع المورد",
    code: "كود المورد",
    codePlaceholder: "مثال: SU-001",
    name: "اسم المورد",
    namePlaceholder: "أدخل اسم المورد...",
    organizationName: "اسم المؤسسة",
    phone: "رقم جوال المورد",
    tax: "الرقم الضريبي",
  },
} as const;

export function PartyMainTab({ entityType, form, onChange, nameRef, partyId, journalId, onJournalChange }: Props) {
  const { data: books = [] } = trpc.documentJournals.list.useQuery({ docType: entityType === "customer" ? "customers_journal" : "suppliers_journal" });
  const book = books.find(b => b.id === journalId) ?? null;
  // A new card takes the only book offered here.
  React.useEffect(() => {
    if (!partyId && journalId == null && books.length === 1 && onJournalChange) onJournalChange(books[0].id);
  }, [partyId, journalId, books, onJournalChange]);
  const labels = copy[entityType];
  const isOrganization = form.partyType === "organization";
  const set = (key: keyof PartyMainForm, value: string) => onChange(key, value);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <ESection title={labels.typeTitle}>
        <div style={{ display: "flex", gap: 8 }}>
          <TypeBtn
            active={!isOrganization}
            label="🧾 فرد (فاتورة مبسطة)"
            color="#15803D"
            onClick={() => {
              set("partyType", "individual");
              set("taxNumber", "");
            }}
          />
          <TypeBtn
            active={isOrganization}
            label="📋 مؤسسة (فاتورة ضريبية)"
            color="#1D4ED8"
            onClick={() => set("partyType", "organization")}
          />
        </div>
      </ESection>

      <ESection title="المعلومات الأساسية">
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px 14px" }}>
          {(books.length > 0 || journalId) && (
            <EField label="الدفتر" hint={partyId ? "دفتر الإضافة لا يتغير بعد الحفظ" : "يُرقَّم الكود منه، ويُفتح الحساب تحت حسابه التجميعي"}>
              <select aria-label="الدفتر" className="customer-field-input" disabled={!!partyId || !onJournalChange} value={journalId ?? ""}
                onChange={e => onJournalChange?.(Number(e.target.value) || null)} style={{ height: 30, width: "100%" }}>
                <option value="">{books.length > 1 ? "اختر الدفتر" : "بدون دفتر"}</option>
                {books.map(b => <option key={b.id} value={b.id}>{b.numberPrefix ? `${b.numberPrefix} — ${b.name}` : b.name}</option>)}
              </select>
            </EField>
          )}
          <EField label={labels.code} hint={book && !partyId ? `يُرقَّم من دفتر «${book.name}» إن تُرك فارغاً` : "يُعبأ تلقائياً إن تُرك فارغاً"}>
            <EInput value={form.code ?? ""} onChange={v => set("code", v)} placeholder={labels.codePlaceholder} mono />
          </EField>
          <EField label={`${isOrganization ? labels.organizationName : labels.name} *`}>
            <EInput
              inputRef={nameRef}
              value={form.name ?? ""}
              onChange={v => set("name", v)}
              placeholder={isOrganization ? "اسم الشركة أو المؤسسة..." : labels.namePlaceholder}
            />
          </EField>
          <EField label={labels.phone}>
            <EInput value={form.phone ?? ""} onChange={v => set("phone", v)} placeholder="05xxxxxxxx" ltr />
          </EField>
          <EField label="البريد الإلكتروني">
            <EInput value={form.email ?? ""} onChange={v => set("email", v)} placeholder="example@domain.com" ltr />
          </EField>
        </div>
      </ESection>

      <ESection
        title="البيانات الضريبية والتجارية"
        headerColor={isOrganization ? "#1D4ED8" : undefined}
        note={!isOrganization ? "تنطبق على المؤسسات فقط" : undefined}
      >
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: "8px 14px",
            opacity: isOrganization ? 1 : 0.4,
            pointerEvents: isOrganization ? "auto" : "none",
          }}
        >
          <EField label={`${labels.tax} *`}>
            <EInput
              value={form.taxNumber ?? ""}
              onChange={v => set("taxNumber", v)}
              placeholder="3xxxxxxxxxxxxxxxxx"
              ltr
              style={
                isOrganization
                  ? form.taxNumber?.trim()
                    ? { borderColor: "#86EFAC", background: "#F0FDF4" }
                    : { borderColor: "#FCA5A5", background: "#FFF5F5" }
                  : undefined
              }
            />
          </EField>
          <EField label="رقم السجل التجاري">
            <EInput value={form.registrationNumber ?? ""} onChange={v => set("registrationNumber", v)} placeholder="1010xxxxxx" ltr />
          </EField>
        </div>
      </ESection>
      <OwnAccount kind={entityType} partyId={partyId} book={book} />
    </div>
  );
}

/** The file's own account in the chart: entries name it by its code. */
function OwnAccount({ kind, partyId, book }: { kind: PartyEntityType; partyId?: number; book?: { name: string; partyParentAccountId?: number | null } | null }) {
  const utils = trpc.useUtils(); const { data: owners } = trpc.ownAccounts.owners.useQuery(undefined, { staleTime: 30_000 }); const { data: settings } = trpc.ownAccounts.settings.useQuery(undefined, { staleTime: 60_000 });
  const open = trpc.ownAccounts.open.useMutation({ onSuccess: async () => { toast.success("فُتح الحساب"); await Promise.all([utils.ownAccounts.invalidate(), utils.accounts.invalidate()]); }, onError: e => toast.error(e.message) });
  const mine = owners?.find(o => o.kind === kind && o.partyId === partyId);
  const parent = (book?.partyParentAccountId ?? null) || (kind === "customer" ? settings?.customerParent : settings?.supplierParent);
  return (
    <ESection title="الحساب في الدليل">
      {mine ? <p style={{ fontSize: 13 }}>الحساب: <b dir="ltr" style={{ fontFamily: "monospace" }}>{mine.accountCode}</b> - {mine.accountName}</p>
        : !parent ? <p style={{ fontSize: 12, color: "#777" }}>{book ? `حدد الحساب التجميعي في «الروابط المحاسبية» لدفتر «${book.name}» قبل الحفظ.` : "لم يُحدَّد حساب تجميعي، فيُقيَّد على الحساب العام."}</p>
        : partyId ? <button type="button" className="customer-field-input" disabled={open.isPending} onClick={() => open.mutate({ kind, id: partyId })} style={{ height: 30, padding: "0 12px", cursor: "pointer", fontSize: 13 }}>فتح حساب في الدليل</button>
        : <p style={{ fontSize: 12, color: "#777" }}>{settings?.openOnSave ? "يُفتح حسابه في الدليل عند الحفظ." : "بعد الحفظ يمكن فتح حسابه في الدليل."}</p>}
    </ESection>
  );
}

function ESection({ title, children, headerColor, note }: {
  title: string;
  children: React.ReactNode;
  headerColor?: string;
  note?: string;
}) {
  return (
    <div className="customer-section" style={{ border: "1px solid var(--tone-C9C4BC)", borderRadius: 4, overflow: "hidden", background: "var(--tone-F0EDE8)", boxShadow: "0 1px 2px rgba(0,0,0,.06)" }}>
      <div style={{ background: "var(--tone-F0EDE8)", borderBottom: "1px solid var(--tone-C9C4BC)", padding: "0 10px", minHeight: 28, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <span className="customer-section-title" style={{ fontSize: 10, lineHeight: "28px", fontWeight: 800, color: headerColor ?? "#3f4448" }}>{title}</span>
        {note && <span className="customer-section-note" style={{ fontSize: 9, color: "#777" }}>{note}</span>}
      </div>
      <div style={{ padding: "8px 10px" }}>{children}</div>
    </div>
  );
}

function EField({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 3 }}>
      <span className="customer-field-label" style={{ fontSize: 10, fontWeight: 700, color: "#42474b" }}>
        {label}
        {hint && <small style={{ fontSize: 8, fontWeight: 400, color: "#888", marginRight: 4 }}>({hint})</small>}
      </span>
      {children}
    </label>
  );
}

function EInput({ value, onChange, placeholder, ltr, mono, inputRef, style }: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ltr?: boolean;
  mono?: boolean;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  style?: React.CSSProperties;
}) {
  return (
    <input
      ref={inputRef}
      value={value}
      onChange={e => onChange(e.target.value)}
      placeholder={placeholder}
      dir={ltr ? "ltr" : "rtl"}
      className="customer-field-input"
      style={{ height: 30, fontSize: 13, fontFamily: mono ? "monospace" : "inherit", ...style }}
    />
  );
}

function TypeBtn({ active, label, color, onClick }: { active: boolean; label: string; color: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        flex: 1,
        padding: "8px 12px",
        borderRadius: 4,
        cursor: "pointer",
        border: `2px solid ${active ? color : "#D0D0D0"}`,
        background: active ? color : "white",
        color: active ? "white" : "#777",
        textAlign: "center",
        fontSize: 12,
        fontWeight: active ? 700 : 500,
      }}
    >
      {label}
    </button>
  );
}