import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Warehouse } from "lucide-react";
import { FormSection, FormWindow } from "@/shared/components/FormWindow";
import { FoundationPolicyPanel, type RecordPolicy } from "@/shared/components/FoundationPolicyPanel";
import { Input } from "@/core/ui/input";
import { Label } from "@/core/ui/label";
import { trpc } from "@/shared/lib/trpc";

/** What each kind of book is called on the screen. */
const BOOK_KINDS: Record<string, string> = {
  sales_invoice: "فاتورة مبيعات", sales_return: "مردود مبيعات", sales_order: "أمر بيع", sales_quote: "عرض سعر مبيعات",
  purchase_invoice: "فاتورة مشتريات", purchase_return: "مردود مشتريات", purchase_order: "أمر شراء", purchase_quote: "عرض سعر مشتريات",
  stock_transfer: "تحويل بين المخازن", stock_issue_items: "سند صرف مخزني", stock_receipt_items: "سند توريد مخزني", inventory_count: "جرد",
  inventory_revaluation: "إعادة تقييم المخزون", production_order: "أمر تصنيع", journal_entry: "قيد يومية", receipt_voucher: "سند قبض",
  payment_voucher: "سند صرف", customers_journal: "دفتر العملاء", suppliers_journal: "دفتر الموردين", opening_entry: "قيد افتتاحي",
};
const kindOf = (docType: string) => BOOK_KINDS[docType] ?? docType;

type WarehouseRow = {
  id: number; code: string | null; name: string; name2: string | null; fullName1: string | null; fullName2: string | null;
  branchId: number | null; address: string | null; allowedUserGroup: string | null; allowedUserId: number | null;
  recordPolicy?: string | null; foundationKey?: string | null; includeInFoundation?: boolean | null; receiveApproval?: boolean | null;
};
type Book = { sourceId: number; docType: string; name: string; code: string; prefix: string; firstNumber: number; numDigits: number; taken: boolean; unchanged: boolean; cash: boolean; use: boolean };

const empty = { code: "", name: "", name2: "", fullName1: "", fullName2: "", branchId: "", description: "", allowedUserGroup: "", allowedUserId: "", recordPolicy: "flexible" as RecordPolicy, foundationKey: "", includeInFoundation: false, receiveApproval: false };
const formOf = (w: WarehouseRow | null) => (w ? {
  code: w.code ?? "", name: w.name ?? "", name2: w.name2 ?? "", fullName1: w.fullName1 ?? "", fullName2: w.fullName2 ?? "",
  branchId: w.branchId ? String(w.branchId) : "", description: w.address ?? "", allowedUserGroup: w.allowedUserGroup ?? "",
  allowedUserId: w.allowedUserId ? String(w.allowedUserId) : "", recordPolicy: (w.recordPolicy as RecordPolicy) ?? "flexible",
  foundationKey: w.foundationKey ?? "", includeInFoundation: w.includeInFoundation ?? false, receiveApproval: w.receiveApproval ?? false,
} : empty);
/** The next branch number after the highest, as wide as theirs ("004" → "005"). */
const nextCode = (list: WarehouseRow[]) => {
  const top = list.map((w) => /(\d+)(?!.*\d)/.exec(w.code ?? "")).filter(Boolean).sort((a, b) => Number(b![1]) - Number(a![1]))[0];
  return top ? String(Number(top[1]) + 1).padStart(top[1].length, "0") : "001";
};

const SELECT = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";

/**
 * The warehouse (branch) window, over the list like the tax window: its data, its limits of use, and its books —
 * the books linked to it, or, for a new branch, «فتح دفاتر الفرع»: one book for each of another branch's, its
 * branch number in the code and prefix changed to the new one's, numbering from 1, each open to change before saving.
 */
export function WarehouseWindow({ current, list, onOpen, onNew, onDelete, onClose }: {
  current: WarehouseRow | null; list: WarehouseRow[]; onOpen: (id: number) => void; onNew: () => void; onDelete: (id: number) => void; onClose: () => void;
}) {
  const utils = trpc.useUtils();
  const [form, setForm] = useState(() => (current ? formOf(current) : { ...empty, code: nextCode(list) }));
  const set = <K extends keyof typeof empty>(key: K, value: (typeof empty)[K]) => setForm((f) => ({ ...f, [key]: value }));
  useEffect(() => { setForm(current ? formOf(current) : { ...empty, code: nextCode(list) }); }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const { data: branches } = trpc.branches.list.useQuery();
  const { data: users } = trpc.users.list.useQuery();
  const { data: allBooks } = trpc.documentJournals.list.useQuery(undefined, { enabled: !!current });
  const linked = useMemo(() => (allBooks ?? []).filter((b: any) => b.warehouseId === current?.id), [allBooks, current?.id]);

  // «فتح دفاتر الفرع» (a new branch only): from the last branch by default.
  const [openBooks, setOpenBooks] = useState(true);
  const [fromId, setFromId] = useState<number | null>(() => (list.length ? list[list.length - 1].id : null));
  const proposal = trpc.warehouses.proposeBooks.useQuery(
    { fromWarehouseId: fromId ?? 0, code: form.code, name: form.name },
    { enabled: !current && openBooks && !!fromId && !!form.code.trim(), staleTime: 0 },
  );
  const [books, setBooks] = useState<Book[]>([]);
  useEffect(() => { if (proposal.data) setBooks(proposal.data.map((b) => ({ ...b, use: true }))); }, [proposal.data]);
  const editBook = (i: number, patch: Partial<Book>) => setBooks((list) => {
    const next = list.map((b, j) => (j === i ? { ...b, ...patch } : b));
    // Two chosen books of one kind with one prefix are flagged here as on the server.
    return next.map((b) => ({ ...b, taken: b.taken && !("prefix" in patch && list[i] === b) ? b.taken : next.some((o) => o !== b && o.use && b.use && o.docType === b.docType && o.prefix.trim().toLowerCase() === b.prefix.trim().toLowerCase()) }));
  });

  const create = trpc.warehouses.create.useMutation();
  const update = trpc.warehouses.update.useMutation();
  const saving = create.isPending || update.isPending;
  const n = (v: string) => (v && v !== "none" ? Number(v) : undefined);
  const s = (v: string) => v.trim() || undefined;

  const submit = async () => {
    if (!form.name.trim()) { toast.error("إسم 1 مطلوب"); return; }
    if (!form.code.trim()) { toast.error("رقم المخزن مطلوب"); return; }
    const chosen = !current && openBooks ? books.filter((b) => b.use) : [];
    if (chosen.some((b) => !b.name.trim() || !b.prefix.trim())) { toast.error("أكمل اسم وبادئة كل دفتر مختار"); return; }
    const payload = {
      name: form.name.trim(), code: s(form.code), name2: s(form.name2), fullName1: s(form.fullName1), fullName2: s(form.fullName2),
      branchId: n(form.branchId), description: s(form.description), allowedUserGroup: s(form.allowedUserGroup), allowedUserId: n(form.allowedUserId),
      recordPolicy: form.recordPolicy, includeInFoundation: form.includeInFoundation, foundationKey: s(form.foundationKey),
      receiveApproval: form.receiveApproval,
    };
    try {
      if (current) {
        await update.mutateAsync({ id: current.id, ...payload });
        toast.success("تم الحفظ");
      } else {
        const made = await create.mutateAsync({
          ...payload,
          copyFromWarehouseId: chosen.length ? fromId ?? undefined : undefined,
          books: chosen.map(({ sourceId, name, code, prefix, firstNumber, numDigits }) => ({ sourceId, name, code, prefix, firstNumber, numDigits })),
        } as any);
        toast.success(chosen.length ? `تم حفظ الفرع مع ${chosen.length} دفترًا` : "تم حفظ الفرع، وتُفتح دفاتره لاحقًا");
        void utils.documentJournals.list.invalidate();
        await utils.warehouses.list.invalidate();
        onOpen(made.id);
        return;
      }
      void utils.warehouses.list.invalidate();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const ids = list.map((w) => w.id);
  return (
    <FormWindow icon={Warehouse} title={current ? `مخزن: ${current.name}` : "إضافة مخزن"} hint="بيانات الفرع وحدود استخدامه ودفاتره."
      saving={saving} wide records={{ ids, current: current?.id ?? null, onOpen }} onNew={onNew}
      onDelete={current ? () => onDelete(current.id) : undefined} onClose={onClose} onSubmit={() => void submit()}>
      <FormSection title="بيانات المخزن">
        <Field label="رقم" id="wh-code"><Input id="wh-code" value={form.code} onChange={(e) => set("code", e.target.value)} placeholder="001" dir="ltr" /></Field>
        <Field label="إسم 1" id="wh-name" required><Input id="wh-name" required value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="الاسم بالعربي" /></Field>
        <Field label="إسم 2" id="wh-name2"><Input id="wh-name2" value={form.name2} onChange={(e) => set("name2", e.target.value)} placeholder="Name in English" dir="ltr" /></Field>
        <Field label="موقع" id="wh-branch">
          <select id="wh-branch" className={SELECT} value={form.branchId} onChange={(e) => set("branchId", e.target.value)}>
            <option value="">المقر الرئيسي</option>
            {branches?.map((b: any) => <option key={b.id} value={String(b.id)}>{b.name}</option>)}
          </select>
        </Field>
        <Field label="إسم كامل 1" id="wh-full1"><Input id="wh-full1" value={form.fullName1} onChange={(e) => set("fullName1", e.target.value)} placeholder="الاسم الكامل بالعربي" /></Field>
        <Field label="إسم كامل 2" id="wh-full2"><Input id="wh-full2" value={form.fullName2} onChange={(e) => set("fullName2", e.target.value)} placeholder="Full name in English" dir="ltr" /></Field>
        <div className="col-span-2"><Field label="ملحوظة" id="wh-note"><Input id="wh-note" value={form.description} onChange={(e) => set("description", e.target.value)} placeholder="ملاحظات إضافية" /></Field></div>
      </FormSection>

      <FormSection title="حدود الاستخدام" hint="من يعمل على هذا الفرع؛ فارغ: الكل.">
        <Field label="مجموعة مستخدمين" id="wh-group"><Input id="wh-group" value={form.allowedUserGroup} onChange={(e) => set("allowedUserGroup", e.target.value)} placeholder="الكل" /></Field>
        <Field label="مستخدم" id="wh-user">
          <select id="wh-user" className={SELECT} value={form.allowedUserId} onChange={(e) => set("allowedUserId", e.target.value)}>
            <option value="">الكل</option>
            {(users as any[] | undefined)?.map((u) => <option key={u.id} value={String(u.id)}>{u.name}</option>)}
          </select>
        </Field>
        <label className="col-span-2 flex cursor-pointer items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={form.receiveApproval} onChange={(e) => set("receiveApproval", e.target.checked)} />
          <span>استلام التحويلات بموافقة
            <span className="block text-xs text-muted-foreground">سند التحويل إلى هذا المخزن لا يحرّك الكميات: تبقى في المخزن المحوِّل حتى يوافق عليه أحد مستخدمي هذا المخزن من شاشة «الموافقة على سندات التحويل»، فتنتقل إليه ويُرحَّل السند.</span>
          </span>
        </label>
      </FormSection>

      {current ? (
        <section data-ui="card" className="rounded-2xl border bg-muted/20 p-4">
          <h3 className="text-sm font-semibold">الدفاتر</h3>
          <p className="mt-1 mb-3 text-xs text-muted-foreground">دفاتر المستندات المرتبطة بهذا الفرع، وآخر رقم صدر من كل دفتر. تُعدَّل من إعدادات الدفاتر.</p>
          <BookTable rows={linked.map((b: any) => ({
            key: b.id, kind: kindOf(b.docType), name: b.name, prefix: b.numberPrefix ?? "",
            last: b.currentSeq > 0 ? `${b.numberPrefix ?? ""}${String(b.currentSeq).padStart(b.numDigits ?? 6, "0")}` : "لم يُستخدم بعد",
          }))} empty={allBooks ? "لا توجد دفاتر مرتبطة بهذا الفرع" : "جارٍ التحميل..."} />
        </section>
      ) : (
        <section data-ui="card" className="rounded-2xl border bg-muted/20 p-4">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <h3 className="text-sm font-semibold">الدفاتر</h3>
            <label className="flex items-center gap-2 text-sm"><input type="radio" name="wh-books" checked={openBooks} onChange={() => setOpenBooks(true)} />فتح الدفاتر</label>
            <label className="flex items-center gap-2 text-sm"><input type="radio" name="wh-books" checked={!openBooks} onChange={() => setOpenBooks(false)} />لاحقًا</label>
            {openBooks && (
              <label className="flex items-center gap-2 text-sm whitespace-nowrap">نسخ من
                <select className={`${SELECT} w-44`} value={fromId ?? ""} onChange={(e) => setFromId(e.target.value ? Number(e.target.value) : null)}>
                  {list.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </label>
            )}
          </div>
          {openBooks ? (
            <>
              <p className="mt-2 mb-3 text-xs text-muted-foreground">دفتر لكل دفتر من دفاتر الفرع المختار، برقم الفرع الجديد في الكود والبادئة، والترقيم من 1. عدّل ما تريد قبل الحفظ، أو ألغِ اختيار دفتر لا تريده.</p>
              {proposal.isLoading && <p className="text-xs text-muted-foreground">جارٍ تجهيز الدفاتر...</p>}
              {proposal.error && <p role="alert" className="text-xs text-destructive">{proposal.error.message}</p>}
              {books.length > 0 && (
                <div className="overflow-x-auto rounded-lg border bg-card">
                  <table className="w-full text-xs">
                    <thead className="bg-muted/40 text-muted-foreground"><tr>
                      <th className="w-8 p-2"><span className="sr-only">اختيار</span></th><th className="p-2 text-right">النوع</th><th className="p-2 text-right">الاسم</th>
                      <th className="p-2 text-right">الكود</th><th className="p-2 text-right">البادئة</th><th className="w-20 p-2 text-right">يبدأ من</th><th className="w-16 p-2 text-right">الأرقام</th><th className="p-2 text-right">مثال</th>
                    </tr></thead>
                    <tbody>{books.map((b, i) => (
                      <tr key={b.sourceId} className={`border-t ${b.use ? "" : "opacity-50"}`} style={b.use && b.taken ? { background: "#FEF2F2" } : undefined}>
                        <td className="p-1.5 text-center"><input type="checkbox" aria-label={`اختيار ${b.name}`} checked={b.use} onChange={(e) => editBook(i, { use: e.target.checked })} /></td>
                        <td className="p-1.5 whitespace-nowrap">{kindOf(b.docType)}{b.cash && <span className="mr-1 text-[10px] text-amber-700" title="الدفتر مربوط بحساب نقدية أو بنك منسوخ من الفرع الآخر؛ راجعه بعد الحفظ">● نقدية</span>}</td>
                        <td className="p-1.5"><Input className="h-7 text-xs" value={b.name} disabled={!b.use} onChange={(e) => editBook(i, { name: e.target.value })} /></td>
                        <td className="p-1.5"><Input className="h-7 w-24 text-xs" dir="ltr" value={b.code} disabled={!b.use} onChange={(e) => editBook(i, { code: e.target.value })} /></td>
                        <td className="p-1.5"><Input className="h-7 w-24 text-xs" dir="ltr" value={b.prefix} disabled={!b.use} aria-invalid={b.use && b.taken}
                          title={b.taken ? "البادئة مستخدمة في دفتر آخر من نفس النوع" : b.unchanged ? "لم يُعثر على رقم الفرع في بادئة الدفتر الأصلي؛ راجعها" : undefined}
                          onChange={(e) => editBook(i, { prefix: e.target.value, taken: false, unchanged: false })} /></td>
                        <td className="p-1.5"><Input className="h-7 text-xs" type="number" min={1} dir="ltr" value={b.firstNumber} disabled={!b.use} onChange={(e) => editBook(i, { firstNumber: Math.max(1, Number(e.target.value) || 1) })} /></td>
                        <td className="p-1.5"><Input className="h-7 text-xs" type="number" min={1} max={12} dir="ltr" value={b.numDigits} disabled={!b.use} onChange={(e) => editBook(i, { numDigits: Math.min(12, Math.max(1, Number(e.target.value) || 6)) })} /></td>
                        <td className="p-1.5 font-mono whitespace-nowrap" dir="ltr" style={{ textAlign: "right", color: b.taken ? "#B23A2E" : undefined }}>{b.prefix}{String(b.firstNumber).padStart(b.numDigits, "0")}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
              {books.some((b) => b.use && b.taken) && <p role="alert" className="mt-2 text-xs text-destructive">بعض البادئات مستخدمة في دفاتر أخرى من نفس النوع (بالأحمر)؛ غيّرها قبل الحفظ.</p>}
              {!proposal.isLoading && proposal.data?.length === 0 && <p className="text-xs text-muted-foreground">الفرع المختار ليس له دفاتر.</p>}
            </>
          ) : <p className="mt-2 text-xs text-muted-foreground">يُحفظ الفرع الآن، وتُفتح دفاتره لاحقًا من إعدادات الدفاتر.</p>}
        </section>
      )}

      <FoundationPolicyPanel recordPolicy={form.recordPolicy} foundationKey={form.foundationKey || null} includeInFoundation={form.includeInFoundation}
        onChange={(policy, include) => setForm((f) => ({ ...f, recordPolicy: policy, includeInFoundation: include }))} />
    </FormWindow>
  );
}

function Field({ label, id, required, children }: { label: string; id: string; required?: boolean; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}{required && <span className="text-destructive"> *</span>}</Label>
      {children}
    </div>
  );
}

function BookTable({ rows, empty }: { rows: Array<{ key: number; kind: string; name: string; prefix: string; last: string }>; empty: string }) {
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <table className="w-full text-xs">
        <thead className="bg-muted/40 text-muted-foreground"><tr>
          <th className="p-2 text-right">النوع</th><th className="p-2 text-right">الدفتر</th><th className="p-2 text-right">البادئة</th><th className="p-2 text-right">آخر رقم</th>
        </tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={4} className="p-3 text-center text-muted-foreground">{empty}</td></tr>}
          {rows.map((r) => (
            <tr key={r.key} className="border-t">
              <td className="p-2 whitespace-nowrap">{r.kind}</td><td className="p-2">{r.name}</td>
              <td className="p-2 font-mono" dir="ltr" style={{ textAlign: "right" }}>{r.prefix}</td>
              <td className="p-2 font-mono" dir="ltr" style={{ textAlign: "right" }}>{r.last}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
