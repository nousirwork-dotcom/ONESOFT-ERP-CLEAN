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
  /** It already has its code, which stays. */
  coded: boolean;
  /** The customers'/suppliers' book its code comes from. */
  journalId: number | null;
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

export function PartyMainTab({ entityType, form, onChange, nameRef, coded, journalId }: Props) {
  const books = usePartyBooks(entityType);
  const book = books.find(b => b.id === journalId) ?? null;
  const labels = copy[entityType];
  // The code is the book's next number, shown before saving; typed only where there is no book.
  const next = trpc.documentJournals.previewNextNumber.useQuery({ journalId: journalId ?? 0 }, { enabled: !coded && !!journalId, staleTime: 0 });
  const fromBook = coded ? !!journalId || books.length > 0 : books.length > 0;
  const codeHint = coded ? "لا يتغير بعد الحفظ" : book ? `الرقم التالي في دفتر «${book.name}»` : books.length ? "اختر الفرع من تبويب «الحسابات»" : "لا يوجد دفتر: اكتب الكود";
  const isOrganization = form.partyType === "organization";
  const set = (key: keyof PartyMainForm, value: string) => onChange(key, value);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <ESection title={labels.typeTitle}>
        <div style={{ display: "flex", gap: 8 }}>
          <TypeBtn
            active={!isOrganization}
            label="🧾 فرد (فاتورة مبسطة)"
            onClick={() => {
              set("partyType", "individual");
              set("taxNumber", "");
            }}
          />
          <TypeBtn
            active={isOrganization}
            label="📋 مؤسسة (فاتورة ضريبية)"
            onClick={() => set("partyType", "organization")}
          />
        </div>
      </ESection>

      <ESection title="المعلومات الأساسية">
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px 14px" }}>
          <EField label={`${labels.code} *`} hint={codeHint}>
            <EInput value={fromBook && !coded ? (book ? next.data ?? "" : "") : form.code ?? ""} onChange={v => set("code", v)} placeholder={fromBook ? "—" : labels.codePlaceholder} mono ltr readOnly={fromBook} />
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
                    ? undefined
                    : { borderColor: "var(--destructive)" }
                  : undefined
              }
            />
          </EField>
          <EField label="رقم السجل التجاري">
            <EInput value={form.registrationNumber ?? ""} onChange={v => set("registrationNumber", v)} placeholder="1010xxxxxx" ltr />
          </EField>
        </div>
      </ESection>
    </div>
  );
}

/** A party's books on this database (those its user may add from). */
export function usePartyBooks(entityType: PartyEntityType) {
  const { data: books = [] } = trpc.documentJournals.list.useQuery({ docType: entityType === "customer" ? "customers_journal" : "suppliers_journal" });
  return books;
}

/**
 * The card's «الحسابات» tab: the branch the party belongs to — its customers'
 * (suppliers') book follows, numbering the code — the gathering account that
 * book links it to (set in the book's «الروابط المحاسبية»), and its own account.
 */
export function PartyAccountsTab({ entityType, partyId, coded, journalId, onJournalChange }: {
  entityType: PartyEntityType; partyId?: number; /** It has its code: its branch stays. */ coded: boolean; journalId: number | null; onJournalChange: (id: number | null) => void;
}) {
  const books = usePartyBooks(entityType);
  const { data: warehouses = [] } = trpc.warehouses.list.useQuery(undefined, { staleTime: 60_000 });
  const { data: accounts = [] } = trpc.accounts.list.useQuery(undefined, { staleTime: 60_000 });
  const book = books.find(b => b.id === journalId) ?? null;
  // The branches that have a book here; a book with no warehouse belongs to the head office.
  const branchKey = (b: { warehouseId: number | null }) => (b.warehouseId == null ? "hq" : String(b.warehouseId));
  const branches = [...new Map(books.map(b => [branchKey(b), b.warehouseId == null ? "المركز الرئيسي" : (warehouses.find(w => w.id === b.warehouseId)?.name ?? `مخزن ${b.warehouseId}`)])).entries()];
  const [branch, setBranch] = React.useState<string>(book ? branchKey(book) : "");
  React.useEffect(() => { setBranch(book ? branchKey(book) : ""); }, [book?.id, partyId]);
  const branchBooks = books.filter(b => branchKey(b) === branch);
  const chooseBranch = (key: string) => {
    setBranch(key);
    const inBranch = books.filter(b => branchKey(b) === key);
    onJournalChange(inBranch.length === 1 ? inBranch[0].id : null);
  };
  const gathering = book?.partyParentAccountId ? accounts.find(a => a.id === book.partyParentAccountId) : null;
  const who = entityType === "customer" ? "العميل" : "المورد";
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <ESection title="الفرع والربط">
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px 14px" }}>
          <EField label={`فرع ${who}`} hint={coded ? "لا يتغير بعد الحفظ" : `كل فرع له ${entityType === "customer" ? "عملاؤه" : "موردوه"}: يُرقَّم الكود من دفتر الفرع، ويأتي منه الحساب التجميعي`}>
            <select aria-label={`فرع ${who}`} className="customer-field-input" disabled={coded} value={branch}
              onChange={e => chooseBranch(e.target.value)} style={{ height: 30, width: "100%" }}>
              <option value="">{coded ? "—" : branches.length ? "اختر الفرع" : "لا توجد دفاتر"}</option>
              {branches.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
            </select>
          </EField>
          <EField label="الدفتر" hint={branchBooks.length > 1 && !coded ? "للفرع أكثر من دفتر: اختر واحدًا" : "يأتي من الفرع"}>
            {branchBooks.length > 1 && !coded ? (
              <select aria-label="الدفتر" className="customer-field-input" value={journalId ?? ""} onChange={e => onJournalChange(Number(e.target.value) || null)} style={{ height: 30, width: "100%" }}>
                <option value="">اختر الدفتر</option>
                {branchBooks.map(b => <option key={b.id} value={b.id}>{b.numberPrefix ? `${b.numberPrefix} — ${b.name}` : b.name}</option>)}
              </select>
            ) : (
              <div className="customer-field-input" style={{ height: 30, display: "flex", alignItems: "center", padding: "0 8px", background: "var(--muted)" }}>
                {book ? (book.numberPrefix ? `${book.numberPrefix} — ${book.name}` : book.name) : "—"}
              </div>
            )}
          </EField>
          <EField label="الحساب التجميعي (حساب الأستاذ)" hint="من «الروابط المحاسبية» للدفتر، ولا يُغيَّر هنا">
            <div className="customer-field-input" style={{ height: 30, display: "flex", alignItems: "center", padding: "0 8px", background: "var(--muted)", color: gathering || !book ? undefined : "#B45309" }}>
              {gathering ? <span><b dir="ltr" style={{ fontFamily: "monospace" }}>{gathering.code}</b> — {gathering.name}</span>
                : book ? `لم يُحدَّد في «الروابط المحاسبية» لدفتر «${book.name}»` : "—"}
            </div>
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
    <ESection title={`حساب ${kind === "customer" ? "العميل" : "المورد"} في الدليل`}>
      {mine ? <p style={{ fontSize: 13 }}>الحساب: <b dir="ltr" style={{ fontFamily: "monospace" }}>{mine.accountCode}</b> - {mine.accountName}</p>
        : !parent ? <p style={{ fontSize: 12, color: "#777" }}>{book ? `حدد الحساب التجميعي في «الروابط المحاسبية» لدفتر «${book.name}» قبل الحفظ.` : "لم يُحدَّد حساب تجميعي، فيُقيَّد على الحساب العام."}</p>
        : partyId ? <button type="button" className="customer-field-input" disabled={open.isPending} onClick={() => open.mutate({ kind, id: partyId })} style={{ height: 30, padding: "0 12px", cursor: "pointer", fontSize: 13 }}>فتح حساب في الدليل</button>
        : <p style={{ fontSize: 12, color: "#777" }}>{settings?.openOnSave ? "يُفتح حسابه في الدليل عند الحفظ." : "بعد الحفظ يمكن فتح حسابه في الدليل."}</p>}
    </ESection>
  );
}

function ESection({ title, children, note }: {
  title: string;
  children: React.ReactNode;
  note?: string;
}) {
  return (
    <div className="customer-section" style={{ border: "1px solid var(--border)", borderRadius: 4, overflow: "hidden", background: "color-mix(in srgb, var(--muted) 20%, var(--card))" }}>
      <div style={{ borderBottom: "1px solid var(--border)", padding: "0 10px", minHeight: 28, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <span className="customer-section-title" style={{ fontSize: 10, lineHeight: "28px", fontWeight: 800, color: "var(--foreground)" }}>{title}</span>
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

function EInput({ value, onChange, placeholder, ltr, mono, inputRef, readOnly, style }: {
  value: string; readOnly?: boolean;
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
      readOnly={readOnly}
      tabIndex={readOnly ? -1 : undefined}
      value={value}
      onChange={e => onChange(e.target.value)}
      placeholder={placeholder}
      dir={ltr ? "ltr" : "rtl"}
      className={`customer-field-input${readOnly ? " customer-field-locked" : ""}`}
      style={{ height: 30, fontSize: 13, fontFamily: mono ? "monospace" : "inherit", ...style }}
    />
  );
}

function TypeBtn({ active, label, onClick }: { active: boolean; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        flex: 1,
        padding: "8px 12px",
        borderRadius: 4,
        cursor: "pointer",
        border: `1px solid ${active ? "var(--primary)" : "var(--border)"}`,
        background: active ? "var(--primary)" : "var(--background)",
        color: active ? "var(--primary-foreground)" : "var(--muted-foreground)",
        textAlign: "center",
        fontSize: 12,
        fontWeight: active ? 700 : 500,
      }}
    >
      {label}
    </button>
  );
}