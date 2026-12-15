import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { DesktopWorkWindow } from "@/components/work-window";
import { useToolbarActions } from "@/components/unified-toolbar/ToolbarActionsContext";
import type { ToolbarActionMap } from "@/components/unified-toolbar/toolbar.types";
import { UnsavedChangesDialog } from "@/shared/components/UnsavedChangesDialog";
import { useCentralRecordNavigation } from "@/shared/hooks/useCentralRecordNavigation";
import { notifyNoChanges } from "@/shared/hooks/useSavedForm";
import { trpc, type RouterOutputs } from "@/shared/lib/trpc";

/**
 * An account's card, new or stored, in the product card's window: what it is and
 * where it stands on top, the rest under tabs, the program's command bar below.
 */
export type AccountStart = { id: number } | { parentId?: number | null };
export type AccountRow = RouterOutputs["accounts"]["list"][number];
type Kind = "root" | "general" | "sub";
type Form = {
  code: string; name: string; nameEn: string; kind: Kind; parentId: number | null; accountType: string; nature: string;
  costCenterType: string; allowPosting: boolean; openingBalance: string; openingBalanceType: string; notes: string; withChildren: boolean;
};

const KINDS: Record<Kind, string> = { sub: "فرعي - يقبل القيود", general: "عام - تجميعي", root: "رئيسي - أعلى الشجرة" };
const TYPES: Record<string, string> = { assets: "أصول", liabilities: "خصوم", equity: "حقوق ملكية", revenue: "إيرادات", expenses: "مصروفات" };
const CENTERS: Record<string, string> = { not_allowed: "غير مسموح", optional: "اختياري", mandatory: "إجباري" };

const blank = (parent?: AccountRow): Form => ({
  code: "", name: "", nameEn: "", kind: "sub", parentId: parent?.id ?? null, accountType: parent?.accountType ?? "assets", nature: parent?.nature ?? "debit",
  costCenterType: "optional", allowPosting: true, openingBalance: "", openingBalanceType: parent?.nature ?? "debit", notes: "", withChildren: true,
});
const formOf = (row: AccountRow): Form => ({
  code: row.code ?? "", name: row.name ?? "", nameEn: row.nameEn ?? "", kind: !row.parentId && row.isParent ? "root" : row.isParent ? "general" : "sub", parentId: row.parentId ?? null,
  accountType: row.accountType ?? "assets", nature: row.nature ?? "debit", costCenterType: row.costCenterType ?? "not_allowed", allowPosting: row.allowPosting !== false,
  openingBalance: Number(row.openingBalance ?? 0) ? String(Number(row.openingBalance)) : "", openingBalanceType: row.openingBalanceType ?? "debit", notes: row.notes ?? "", withChildren: true,
});

export default function AccountCard({ start, accounts, onDelete, onClose }: { start: AccountStart; accounts: AccountRow[]; /** Asks where its movements go, then deletes. */ onDelete: (account: AccountRow) => void; onClose: () => void }) {
  const requestClose = useRef<() => void>(onClose);
  return (
    <DesktopWorkWindow title="بطاقة الحساب" preset="standard" placement="center" onClose={() => requestClose.current()}>
      <Card start={start} accounts={accounts} onDelete={onDelete} onClose={onClose} registerClose={(close) => { requestClose.current = close; }} />
    </DesktopWorkWindow>
  );
}

/** A cell of the card's table: its name beside its field. */
function Cell({ label, htmlFor, width = "w-28", last, children }: { label: string; htmlFor: string; width?: string; last?: boolean; children: ReactNode }) {
  return (
    <div className={`flex ${last ? "" : "border-b border-[#DEDCDA] dark:border-slate-700"}`}>
      <div className={`${width} flex shrink-0 items-center border-l border-[#BEBEBE] bg-[var(--tone-F0EDE8)] px-2 dark:border-slate-700`}><label htmlFor={htmlFor} className="text-xs text-slate-800 dark:text-slate-300">{label}</label></div>
      <div className="relative flex min-w-0 flex-1 items-center gap-2 px-1 py-0.5">{children}</div>
    </div>
  );
}
const Head = ({ children }: { children: ReactNode }) => (
  <div className="border-b border-[#BEBEBE] bg-[var(--tone-EDE7DF)] px-2 py-0.5 text-center dark:border-slate-600"><span className="text-xs font-semibold text-blue-800 dark:text-blue-300">{children}</span></div>
);

/** The card itself, for a window of another kind (the «معاينة» of a field). */
export { Card as AccountCardBody };

function Card({ start, accounts, onDelete, onClose, registerClose }: { start: AccountStart; accounts: AccountRow[]; onDelete: (account: AccountRow) => void; onClose: () => void; registerClose: (close: () => void) => void }) {
  const utils = trpc.useUtils();
  const rowOf = (id: number | null | undefined) => accounts.find(row => row.id === id);
  const [id, setId] = useState<number | null>("id" in start ? start.id : null);
  const [form, setForm] = useState<Form>(() => ("id" in start ? formOf(rowOf(start.id)!) : blank(rowOf(start.parentId))));
  const [saved, setSaved] = useState<Form>(form);
  const [tab, setTab] = useState<"main" | "notes">("main");
  const [wrong, setWrong] = useState<Partial<Record<keyof Form, string>>>({});
  const codeRef = useRef<HTMLInputElement>(null);
  const isDirty = JSON.stringify(form) !== JSON.stringify(saved);
  useEffect(() => { codeRef.current?.focus(); }, []);

  const stored = rowOf(id);
  const isLocked = stored?.recordType === "system_protected";
  const parent = rowOf(form.parentId);
  const under = useMemo(() => {
    const ids = new Set<number>(id ? [id] : []);
    for (let size = -1; size !== ids.size;) { size = ids.size; for (const row of accounts) if (row.parentId && ids.has(row.parentId)) ids.add(row.id); }
    if (id) ids.delete(id);
    return ids;
  }, [accounts, id]);
  const groups = useMemo(() => accounts.filter(row => row.isParent && row.id !== id && !under.has(row.id)), [accounts, id, under]);
  const followers = stored ? accounts.filter(row => under.has(row.id) && row.code.startsWith(stored.code)) : [];
  const codeChanged = !!stored && form.code.trim() !== stored.code;

  const set = (values: Partial<Form>) => {
    setForm(now => {
      const next = { ...now, ...values };
      const to = values.parentId ? rowOf(values.parentId) : undefined;
      if (to) { next.accountType = to.accountType; if (!id) { next.nature = to.nature ?? next.nature; next.openingBalanceType = next.nature; } }
      if (values.kind === "root") next.parentId = null;
      if (values.kind) next.allowPosting = values.kind === "sub";
      return next;
    });
    setWrong(now => Object.fromEntries(Object.entries(now).filter(([key]) => !(key in values))));
  };

  const create = trpc.accounts.create.useMutation();
  const update = trpc.accounts.update.useMutation();
  const saving = create.isPending || update.isPending;

  const save = async (): Promise<boolean> => {
    if (!isDirty) { notifyNoChanges(); return true; }
    const errors: typeof wrong = {};
    const code = form.code.trim();
    const taken = accounts.find(row => row.id !== id && row.code === code);
    if (!code) errors.code = "كود الحساب مطلوب"; else if (taken) errors.code = `الكود مستخدم في «${taken.name}»`;
    if (!form.name.trim()) errors.name = "اسم الحساب مطلوب";
    if (form.kind !== "root" && !form.parentId && (!stored || stored.parentId)) errors.parentId = "اختر الحساب الأب";
    if (form.openingBalance && !/^\d+(\.\d{1,4})?$/.test(form.openingBalance)) errors.openingBalance = "المبلغ غير صحيح";
    setWrong(errors);
    const message = Object.values(errors)[0];
    if (message) { toast.error(message); if (errors.openingBalance) setTab("main"); return false; }
    const details = {
      code, name: form.name.trim(), nameEn: form.nameEn.trim(), notes: form.notes.trim(), parentId: form.kind === "root" ? null : form.parentId, isParent: form.kind !== "sub",
      nature: form.nature as "debit" | "credit", costCenterType: form.costCenterType as "not_allowed" | "optional" | "mandatory", allowPosting: form.kind === "sub" && form.allowPosting,
      openingBalance: form.openingBalance || "0", openingBalanceType: form.openingBalanceType as "debit" | "credit",
    };
    try {
      let savedId = id;
      if (id) {
        const done = await update.mutateAsync({ id, ...details, withChildren: codeChanged && form.withChildren });
        toast.success(done.renamed > 1 ? `تم حفظ الحساب وتغيير أكواد ${done.renamed - 1} حساب تحته` : "تم حفظ الحساب");
      } else {
        const made = await create.mutateAsync({ ...details, parentId: details.parentId ?? undefined, accountType: form.accountType });
        savedId = made.id;
        toast.success(`تم إضافة الحساب ${made.code}`);
      }
      const clean = { ...form, code, withChildren: true };
      await utils.accounts.invalidate();
      setId(savedId); setForm(clean); setSaved(clean);
      return true;
    } catch (error) { toast.error((error as Error).message); return false; }
  };

  /** A new card under the same parent; a copy carries the shown account's details, and is unsaved from the start. */
  const startNew = (copied?: Form) => {
    const empty = blank(rowOf(form.parentId));
    setId(null); setForm(copied ?? empty); setSaved(empty); setWrong({}); setTab("main");
    setTimeout(() => codeRef.current?.focus(), 0);
  };
  const navigation = useCentralRecordNavigation<AccountRow, number>({
    records: accounts, currentRecordId: id, setCurrentRecordId: next => { if (next) setId(next); }, getRecordId: row => row.id,
    loadRecord: next => rowOf(next) ?? null, onRecordLoaded: row => { const next = formOf(row); setForm(next); setSaved(next); setWrong({}); },
    isDirty, saveCurrentRecord: save, discardCurrentRecord: () => setForm(saved),
  });

  const live = useRef({ save, startNew, onDelete, form, stored, navigation, onClose });
  live.current = { save, startNew, onDelete, form, stored, navigation, onClose };
  useEffect(() => registerClose(() => live.current.navigation.requestTransition(live.current.onClose)), [registerClose]);
  const { hasRecord, hasPrevious, hasNext, handlers } = navigation;
  const hasUnder = under.size > 0;
  const actions = useMemo<ToolbarActionMap>(() => ({
    save: { supported: true, allowed: true, stateEnabled: !saving, loading: saving, onClick: () => { void live.current.save(); } },
    new: { supported: true, allowed: true, stateEnabled: !saving, onClick: () => live.current.navigation.requestTransition(() => live.current.startNew()) },
    duplicate: { supported: true, allowed: true, stateEnabled: !!id && !saving, disabledReason: "احفظ الحساب أولًا", onClick: () => live.current.navigation.requestTransition(() => live.current.startNew({ ...live.current.form, code: "", openingBalance: "" })) },
    delete: {
      supported: true, allowed: true, stateEnabled: !!id && !hasUnder && !isLocked && !saving,
      disabledReason: !id ? "لم يُحفظ الحساب بعد" : hasUnder ? "تحت الحساب حسابات أخرى" : "حساب رئيسي محمي", onClick: () => { if (live.current.stored) live.current.onDelete(live.current.stored); },
    },
    first: { supported: true, stateEnabled: hasRecord && !saving, onClick: handlers.first },
    previous: { supported: true, stateEnabled: hasPrevious && !saving, onClick: handlers.previous },
    next: { supported: true, stateEnabled: hasNext && !saving, onClick: handlers.next },
    last: { supported: true, stateEnabled: hasRecord && !saving, onClick: handlers.last },
    exit: { supported: true, allowed: true, stateEnabled: !saving, onClick: () => live.current.navigation.requestTransition(live.current.onClose) },
  }), [saving, id, hasUnder, isLocked, hasRecord, hasPrevious, hasNext, handlers]);
  useToolbarActions(actions);

  const field = (key: keyof Form) => ({ id: `account-${key}`, "aria-invalid": !!wrong[key] || undefined, title: wrong[key] });
  const error = (key: keyof Form) => wrong[key] && <span role="alert" className="shrink-0 text-[11px] text-red-600">{wrong[key]}</span>;
  const control = "h-7 w-full rounded border px-2 text-sm disabled:opacity-80";
  return (
    <div className="flex h-full min-h-0 flex-col" dir="rtl" onKeyDown={e => { if (e.key === "F10") { e.preventDefault(); void save(); } }}>
      <div className="flex min-h-[29px] shrink-0 items-center justify-between border-b border-[#c7c8c8] bg-[var(--tone-F2F0EC)] px-2.5 text-[11px] text-slate-700">
        <b>{id ? "تعديل بيانات الحساب" : "إضافة حساب جديد"}</b>
        <span role="status">{stored ? `${stored.code} - ${stored.name}` : "سجل جديد"} • {isDirty ? "تعديلات غير محفوظة" : "جاهز"}</span>
      </div>
      <div className="product-card-classic flex min-h-0 flex-1 flex-col">
        <div role="tablist" className="flex shrink-0 border-b border-[var(--tone-D8D3C8)] bg-[var(--tone-F2F0EC)] pr-2">
          {([["main", "النافذة الرئيسية"], ["notes", "ملاحظات"]] as const).map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
              className={`-mb-px whitespace-nowrap border-l border-[var(--tone-D8D3C8)] px-3 py-1.5 text-xs ${tab === key ? "font-bold text-[#315f88]" : "text-slate-700 hover:text-[#315f88]"}`}>{label}</button>
          ))}
        </div>
        <div className="product-card-body min-h-0 flex-1 overflow-auto">
          <div className="flex flex-wrap border-b border-[#BEBEBE] text-sm dark:border-slate-600">
            <div className="min-w-[340px] flex-1 border-l border-[#BEBEBE] dark:border-slate-600">
              <Head>مواصفات</Head>
              <Cell label="الكود" htmlFor="account-code" width="w-24">
                <input ref={codeRef} {...field("code")} dir="ltr" maxLength={50} disabled={isLocked} value={form.code} onChange={e => set({ code: e.target.value })} placeholder={parent ? `${parent.code}...` : "1101"} className={`${control} font-mono`} />{error("code")}
              </Cell>
              <Cell label="إسم 1" htmlFor="account-name" width="w-24">
                <input {...field("name")} maxLength={500} value={form.name} onChange={e => set({ name: e.target.value })} placeholder="اسم الحساب بالعربية" className={control} />{error("name")}
              </Cell>
              <Cell label="إسم 2" htmlFor="account-nameEn" width="w-24" last>
                <input {...field("nameEn")} dir="ltr" maxLength={500} value={form.nameEn} onChange={e => set({ nameEn: e.target.value })} placeholder="English Name" className={control} />
              </Cell>
            </div>
            <div className="w-[380px] max-w-full shrink-0 grow">
              <Head>النوع والمكان</Head>
              <Cell label="نوع الحساب" htmlFor="account-kind">
                <select {...field("kind")} disabled={isLocked} value={form.kind} onChange={e => set({ kind: e.target.value as Kind })} className={control}>
                  {(Object.keys(KINDS) as Kind[]).map(kind => <option key={kind} value={kind} disabled={kind === "sub" && hasUnder}>{KINDS[kind]}</option>)}
                </select>
              </Cell>
              <Cell label="يصب في" htmlFor="account-parentId">
                <select {...field("parentId")} disabled={isLocked || form.kind === "root"} value={form.parentId ?? ""} onChange={e => set({ parentId: Number(e.target.value) || null })} className={control}>
                  <option value="">{form.kind === "root" ? "أعلى الشجرة" : "اختر الحساب الأب..."}</option>
                  {groups.map(row => <option key={row.id} value={row.id}>{" ".repeat(((row.level ?? 1) - 1) * 3)}{row.code} - {row.name}</option>)}
                </select>{error("parentId")}
              </Cell>
              <Cell label="المستوى" htmlFor="account-level" last><output id="account-level" className="px-2 font-bold">{form.kind === "root" || !parent ? 1 : (parent.level ?? 1) + 1}</output></Cell>
            </div>
          </div>
          {codeChanged && (
            <div className="border-b border-[#BEBEBE] px-3 py-2 text-xs leading-6">
              <p>سيتغيّر الكود من <b dir="ltr" className="font-mono">{stored!.code}</b> إلى <b dir="ltr" className="font-mono">{form.code.trim() || "..."}</b>. القيود والروابط تبقى على الحساب وتظهر بالكود الجديد.</p>
              {followers.length > 0 && (
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={form.withChildren} onChange={e => set({ withChildren: e.target.checked })} />
                  <span>تغيير بداية أكواد {followers.length} حساب تحته أيضًا، مثل <span dir="ltr" className="font-mono">{followers[0].code}</span> إلى <span dir="ltr" className="font-mono">{form.code.trim() + followers[0].code.slice(stored!.code.length)}</span></span>
                </label>
              )}
            </div>
          )}
          <div className="product-card-content p-4">
            {tab === "main" ? (
              <div className="overflow-hidden rounded border border-[#BEBEBE] text-sm dark:border-slate-600">
                <Head>الخصائص</Head>
                <div className="grid md:grid-cols-2">
                  <Cell label="طبيعة الحساب" htmlFor="account-nature">
                    <select {...field("nature")} disabled={isLocked} value={form.nature} onChange={e => set({ nature: e.target.value })} className={control}><option value="debit">مدين</option><option value="credit">دائن</option></select>
                  </Cell>
                  <Cell label="التصنيف المالي" htmlFor="account-accountType">
                    <select {...field("accountType")} disabled={!!id || form.kind !== "root"} value={form.accountType} onChange={e => set({ accountType: e.target.value })} className={control} title="يتبع الحساب الأب">{Object.entries(TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
                  </Cell>
                  <Cell label="مركز التكلفة" htmlFor="account-costCenterType">
                    <select {...field("costCenterType")} value={form.costCenterType} onChange={e => set({ costCenterType: e.target.value })} className={control}>{Object.entries(CENTERS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
                  </Cell>
                  <Cell label="رصيد افتتاحي" htmlFor="account-openingBalance">
                    <input {...field("openingBalance")} dir="ltr" inputMode="decimal" disabled={form.kind !== "sub"} value={form.openingBalance} onChange={e => set({ openingBalance: e.target.value })} placeholder="0.00" className={control} />
                    <select aria-label="جانب الرصيد الافتتاحي" disabled={form.kind !== "sub"} value={form.openingBalanceType} onChange={e => set({ openingBalanceType: e.target.value })} className={`${control} max-w-24`}><option value="debit">مدين</option><option value="credit">دائن</option></select>
                    {error("openingBalance")}
                  </Cell>
                  <Cell label="يقبل القيود" htmlFor="account-allowPosting" last>
                    <input id="account-allowPosting" type="checkbox" disabled={form.kind !== "sub"} checked={form.kind === "sub" && form.allowPosting} onChange={e => set({ allowPosting: e.target.checked })} />
                    <span className="text-xs text-slate-700 dark:text-slate-400">{form.kind === "sub" ? "تُسجَّل القيود عليه مباشرة" : "حساب للتجميع، تُسجَّل القيود على ما تحته"}</span>
                  </Cell>
                </div>
              </div>
            ) : (
              <textarea aria-label="ملاحظات" rows={8} maxLength={2000} value={form.notes} onChange={e => set({ notes: e.target.value })} placeholder="ملاحظات على الحساب (اختياري)" className="w-full rounded border p-2 text-sm" />
            )}
            {isLocked && <p className="mt-3 text-xs text-slate-700 dark:text-slate-400">حساب رئيسي: يتغيّر اسمه وملاحظاته، ويبقى كوده ومكانه.</p>}
          </div>
        </div>
      </div>
      <UnsavedChangesDialog open={navigation.showUnsavedDialog} isSaving={navigation.isSaving} onSave={navigation.unsavedDialogActions.onSave}
        onDiscard={navigation.unsavedDialogActions.onDiscard} onCancel={navigation.unsavedDialogActions.onCancel} />
    </div>
  );
}
