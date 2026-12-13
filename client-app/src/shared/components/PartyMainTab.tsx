import { useEffect, useState, type ReactNode, type RefObject } from "react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { Switch } from "@/core/ui/switch";
import { FormSection } from "@/shared/components/FormWindow";
import { trpc } from "@/shared/lib/trpc";

/** What the customer's and the supplier's cards share, in the form window's look. */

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

export const PARTY_SELECT = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm disabled:opacity-60";

/** A field with its label above; `group` when it holds several controls, so the label names none of them. */
export function PartyField({ label, hint, required, wide, group, children }: { label: string; hint?: string; required?: boolean; wide?: boolean; group?: boolean; children: ReactNode }) {
  const Tag = group ? "div" : "label";
  return (
    <Tag className={`flex flex-col gap-1.5 text-sm ${wide ? "col-span-2" : ""}`} {...(group ? { role: "group", "aria-label": label } : {})}>
      <span className="font-medium">{label}{required && <span className="text-destructive"> *</span>}</span>
      {children}
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </Tag>
  );
}

/** One of a few choices, side by side. */
export const Choice = ({ on, onClick, children, className = "" }: { on: boolean; onClick: () => void; children: ReactNode; className?: string }) => (
  <button type="button" aria-pressed={on} onClick={onClick}
    className={`rounded-md border px-3 py-1.5 text-sm ${on ? "border-primary bg-primary font-semibold text-primary-foreground" : "border-input bg-background text-muted-foreground hover:bg-muted hover:text-foreground"} ${className}`}>{children}</button>
);

/** A yes or no, as on the currency window. */
export const SwitchRow = ({ id, label, checked, onChange }: { id: string; label: string; checked: boolean; onChange: (on: boolean) => void }) => (
  <div className="flex items-center justify-between rounded-xl border bg-background px-4 py-3">
    <label htmlFor={id} className="cursor-pointer text-sm font-medium">{label}</label>
    <Switch id={id} checked={checked} onCheckedChange={onChange} />
  </div>
);

const copy = {
  customer: { who: "العميل", type: "نوع العميل", code: "كود العميل", name: "اسم العميل", phone: "رقم الجوال", books: "دفتر العملاء" },
  supplier: { who: "المورد", type: "نوع المورد", code: "كود المورد", name: "اسم المورد", phone: "رقم جوال المورد", books: "دفتر الموردين" },
} as const;

/** A party's books on this database (those its user may add from). */
export function usePartyBooks(entityType: PartyEntityType) {
  const { data: books = [] } = trpc.documentJournals.list.useQuery({ docType: entityType === "customer" ? "customers_journal" : "suppliers_journal" });
  return books;
}

interface MainProps {
  entityType: PartyEntityType;
  form: PartyMainForm;
  onChange: (key: keyof PartyMainForm, value: string) => void;
  nameRef?: RefObject<HTMLInputElement | null>;
  partyId?: number;
  /** It already has its code, which stays. */
  coded: boolean;
  /** The book its code comes from. */
  journalId: number | null;
}

/**
 * The code: never typed where there are books, as it is the book's next number
 * (shown before saving); typed, and required, only where there is none.
 */
function CodeField({ entityType, form, onChange, coded, journalId }: MainProps) {
  const labels = copy[entityType];
  const books = usePartyBooks(entityType);
  const book = books.find(b => b.id === journalId) ?? null;
  const next = trpc.documentJournals.previewNextNumber.useQuery({ journalId: journalId ?? 0 }, { enabled: !coded && !!journalId, staleTime: 0 });
  if (coded && (journalId || books.length > 0)) return <PartyField label={labels.code} hint="لا يتغير بعد الحفظ."><Input readOnly dir="ltr" className="bg-muted/50 text-left font-mono" value={form.code ?? ""} /></PartyField>;
  if (!coded && books.length > 0) return (
    <PartyField label={labels.code} required hint={book ? `الرقم التالي في دفتر «${book.name}»، ويُثبَّت عند الحفظ.` : `اختر فرع ${labels.who} من تبويب «الحسابات» ليأخذ كوده من دفتره.`}>
      <Input readOnly tabIndex={-1} dir="ltr" className="bg-muted/50 text-left font-mono" value={book ? next.data ?? "" : ""} placeholder={book ? "..." : "—"} />
    </PartyField>
  );
  return (
    <PartyField label={labels.code} required hint={`لا يوجد ${labels.books}: أنشئه من «دفاتر المستندات» ليُعطى الكود منه، أو اكتب الكود.`}>
      <Input required dir="ltr" className="text-left font-mono" value={form.code ?? ""} onChange={e => onChange("code", e.target.value)} />
    </PartyField>
  );
}

export function PartyMainTab(props: MainProps) {
  const { entityType, form, onChange, nameRef } = props;
  const labels = copy[entityType];
  const organization = form.partyType === "organization";
  return (
    <>
      <div className="grid grid-cols-2 gap-3" role="group" aria-label={labels.type}>
        <Choice className="py-2" on={!organization} onClick={() => { onChange("partyType", "individual"); onChange("taxNumber", ""); }}>فرد (فاتورة مبسطة)</Choice>
        <Choice className="py-2" on={organization} onClick={() => onChange("partyType", "organization")}>مؤسسة (فاتورة ضريبية)</Choice>
      </div>
      <FormSection title="المعلومات الأساسية">
        <CodeField {...props} />
        <PartyField label={organization ? "اسم المؤسسة" : labels.name} required>
          <Input ref={nameRef} required value={form.name ?? ""} onChange={e => onChange("name", e.target.value)} />
        </PartyField>
        <PartyField label={labels.phone}><Input dir="ltr" className="text-left" value={form.phone ?? ""} onChange={e => onChange("phone", e.target.value)} placeholder="05xxxxxxxx" /></PartyField>
        <PartyField label="البريد الإلكتروني"><Input dir="ltr" className="text-left" value={form.email ?? ""} onChange={e => onChange("email", e.target.value)} placeholder="example@domain.com" /></PartyField>
      </FormSection>
      {organization && (
        <FormSection title="البيانات الضريبية والتجارية" hint="تظهر في الفاتورة الضريبية.">
          <PartyField label="الرقم الضريبي" required><Input required dir="ltr" className="text-left font-mono" value={form.taxNumber ?? ""} onChange={e => onChange("taxNumber", e.target.value)} placeholder="3xxxxxxxxxxxxx3" /></PartyField>
          <PartyField label="رقم السجل التجاري"><Input dir="ltr" className="text-left font-mono" value={form.registrationNumber ?? ""} onChange={e => onChange("registrationNumber", e.target.value)} placeholder="1010xxxxxx" /></PartyField>
        </FormSection>
      )}
    </>
  );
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
  const [branch, setBranch] = useState<string>(book ? branchKey(book) : "");
  useEffect(() => { setBranch(book ? branchKey(book) : ""); }, [book?.id, partyId]);
  const branchBooks = books.filter(b => branchKey(b) === branch);
  const chooseBranch = (key: string) => {
    setBranch(key);
    const inBranch = books.filter(b => branchKey(b) === key);
    onJournalChange(inBranch.length === 1 ? inBranch[0].id : null);
  };
  const named = (b: { name: string; numberPrefix: string | null }) => (b.numberPrefix ? `${b.numberPrefix} — ${b.name}` : b.name);
  const gathering = book?.partyParentAccountId ? accounts.find(a => a.id === book.partyParentAccountId) : null;
  const { who } = copy[entityType];
  return (
    <>
      <FormSection title="الفرع والربط" hint={`كل فرع له ${entityType === "customer" ? "عملاؤه" : "موردوه"}: الكود من دفتر الفرع، والحساب تحت حسابه التجميعي.`}>
        <PartyField label={`فرع ${who}`} required={!coded && books.length > 0} hint={coded ? "لا يتغير بعد الحفظ." : undefined}>
          <select className={PARTY_SELECT} required={!coded && books.length > 0} disabled={coded} value={branch}
            onInvalid={e => e.currentTarget.setCustomValidity(`اختر فرع ${who} ليأخذ كوده من دفتره`)} onChange={e => { e.target.setCustomValidity(""); chooseBranch(e.target.value); }}>
            <option value="">{coded ? "—" : branches.length ? "اختر الفرع" : "لا توجد دفاتر"}</option>
            {branches.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select>
        </PartyField>
        {branchBooks.length > 1 && !coded ? (
          <PartyField label="الدفتر" required hint="للفرع أكثر من دفتر: اختر واحدًا.">
            <select className={PARTY_SELECT} required value={journalId ?? ""}
              onInvalid={e => e.currentTarget.setCustomValidity("اختر الدفتر الذي يأخذ منه الكود")} onChange={e => { e.target.setCustomValidity(""); if (e.target.value) onJournalChange(Number(e.target.value)); }}>
              <option value="">اختر الدفتر</option>
              {branchBooks.map(b => <option key={b.id} value={b.id}>{named(b)}</option>)}
            </select>
          </PartyField>
        ) : <PartyField label="الدفتر" hint="يأتي من الفرع."><Input readOnly tabIndex={-1} className="bg-muted/50" value={book ? named(book) : "—"} /></PartyField>}
        <PartyField wide label="الحساب التجميعي (حساب الأستاذ)" hint="من «الروابط المحاسبية» للدفتر، ولا يُغيَّر هنا.">
          <Input readOnly tabIndex={-1} className={`bg-muted/50 ${gathering || !book ? "" : "text-destructive"}`}
            value={gathering ? `${gathering.code} — ${gathering.name}` : book ? `لم يُحدَّد في «الروابط المحاسبية» لدفتر «${book.name}»` : "—"} />
        </PartyField>
      </FormSection>
      <OwnAccount kind={entityType} partyId={partyId} book={book} />
    </>
  );
}

/** The file's own account in the chart: entries name it by its code. */
function OwnAccount({ kind, partyId, book }: { kind: PartyEntityType; partyId?: number; book?: { name: string; partyParentAccountId?: number | null } | null }) {
  const utils = trpc.useUtils();
  const { data: owners } = trpc.ownAccounts.owners.useQuery(undefined, { staleTime: 30_000 });
  const { data: settings } = trpc.ownAccounts.settings.useQuery(undefined, { staleTime: 60_000 });
  const open = trpc.ownAccounts.open.useMutation({
    onSuccess: async () => { toast.success("فُتح الحساب"); await Promise.all([utils.ownAccounts.invalidate(), utils.accounts.invalidate()]); },
    onError: e => toast.error(e.message),
  });
  const mine = partyId ? owners?.find(o => o.kind === kind && o.partyId === partyId) : undefined;
  const parent = (book?.partyParentAccountId ?? null) || (kind === "customer" ? settings?.customerParent : settings?.supplierParent);
  const note = "text-sm text-muted-foreground";
  return (
    <FormSection title={`حساب ${copy[kind].who} في الدليل`}>
      <div className="col-span-2">
        {mine ? <p className="text-sm">الحساب: <b dir="ltr" className="font-mono">{mine.accountCode}</b> — {mine.accountName}</p>
          : !parent ? <p className={note}>{book ? `حدد الحساب التجميعي في «الروابط المحاسبية» لدفتر «${book.name}» قبل الحفظ.` : "لم يُحدَّد حساب تجميعي."}</p>
          : partyId ? <Button type="button" variant="outline" disabled={open.isPending} onClick={() => open.mutate({ kind, id: partyId })}>فتح حساب في الدليل</Button>
          : <p className={note}>{book || settings?.openOnSave ? "يُفتح حسابه في الدليل عند الحفظ." : "بعد الحفظ يمكن فتح حسابه في الدليل."}</p>}
      </div>
    </FormSection>
  );
}
