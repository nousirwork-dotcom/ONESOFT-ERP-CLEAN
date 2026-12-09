import { useState } from "react";
import { BookUser } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { FormPage, FormSection } from "@/shared/components/FormWindow";
import { trpc } from "@/shared/lib/trpc";
import { Field, FIELD } from "@/modules/assets/pages/parts";

type Kind = "customer" | "supplier" | "employee";
type Settings = { customerParent: number | null; supplierParent: number | null; employeeParent: number | null; digits: number; openOnSave: boolean };
const KINDS: Array<[Kind, keyof Settings, string, string]> = [
  ["customer", "customerParent", "العملاء", "مثل 1103 - العملاء"],
  ["supplier", "supplierParent", "الموردين", "مثل 2101 - الموردون"],
  ["employee", "employeeParent", "الموظفين", "مثل 1105 - ذمم الموظفين"],
];

/** A heading to gather a kind's accounts under: any account still without entries. */
function HeadingSelect({ value, onChange, label }: { value: number | null; onChange: (id: number | null) => void; label: string }) {
  const { data } = trpc.accounts.list.useQuery(undefined, { staleTime: 60_000 });
  return <select aria-label={label} className={FIELD} value={value ?? ""} onChange={e => onChange(Number(e.target.value) || null)}>
    <option value="">بدون، على الحساب العام</option>
    {(data ?? []).map(a => <option key={a.id} value={a.id}>{a.code} - {a.name}{a.isParent ? " (تجميعي)" : ""}</option>)}
  </select>;
}

/**
 * «حسابات الملفات»: under which general account each kind's own accounts open. That account
 * becomes a gathering one: no entry may name it, every entry names the party's own account.
 */
export function OwnAccountsSettings() {
  const utils = trpc.useUtils(); const { data } = trpc.ownAccounts.settings.useQuery(); const [typed, setTyped] = useState<Settings | null>(null);
  const s = typed ?? data ?? null; const set = (values: Partial<Settings>) => setTyped({ ...(s as Settings), ...values });
  const save = trpc.ownAccounts.saveSettings.useMutation({ onSuccess: async () => { toast.success("تم حفظ الإعدادات"); setTyped(null); await Promise.all([utils.ownAccounts.invalidate(), utils.accounts.invalidate()]); }, onError: e => toast.error(e.message) });
  const openAll = trpc.ownAccounts.openAll.useMutation({ onSuccess: async r => { if (r.skipped) toast.warning(`لم يُفتح ${r.skipped} حساب: حساب مجموعتها عليه قيود، فتبقى على حساب المجموعة`); else toast.success(r.opened ? `فُتح ${r.opened} حساب` : "لكل الملفات حسابات"); await Promise.all([utils.ownAccounts.invalidate(), utils.accounts.invalidate()]); }, onError: e => toast.error(e.message) });
  if (!s) return <p className="text-sm text-muted-foreground">جاري التحميل...</p>;
  const sample = (kind: Kind) => { const id = s[KINDS.find(k => k[0] === kind)![1]] as number | null; return id ? `يفتح كل ملف جديد حسابه بكود الحساب الأب ثم شرطة ثم ${s.digits} أرقام` : "بلا حساب تجميعي: يُقيَّد على الحساب العام في الدفتر"; };
  return (
    <div className="space-y-4" dir="rtl">
      <FormPage icon={BookUser} title="حسابات الملفات" hint="لكل عميل ومورد وموظف حساب خاص في الدليل تحت حساب تجميعي لنوعه. الحساب التجميعي لا يُقيَّد عليه مباشرة: القيد والسند والفاتورة على حساب صاحب الملف."
        saving={save.isPending} disabled={!typed} onSubmit={() => save.mutate(s)}>
        <FormSection title="الحسابات التجميعية" hint="اختر حسابًا عامًا لا قيود عليه، فيصير تجميعيًا وتُفتح تحته حسابات الملفات.">
          {KINDS.map(([kind, key, label, hint]) => <Field key={kind} label={`حساب ${label} التجميعي`} hint={hint}><HeadingSelect label={`حساب ${label} التجميعي`} value={s[key] as number | null} onChange={v => set({ [key]: v } as Partial<Settings>)} /></Field>)}
        </FormSection>
        <FormSection title="الترقيم والفتح">
          <Field label="خانات المسلسل بعد كود الأب" hint={`مثال: الأب 1103 فيكون أول حساب ⁦${`1103-${"0".repeat(Math.max(0, s.digits - 1))}1`}⁩`}><Input type="number" min={2} max={8} dir="ltr" value={s.digits} onChange={e => set({ digits: Math.min(8, Math.max(2, Number(e.target.value) || 4)) })} /></Field>
          <label className="flex items-center gap-2 self-end text-sm"><input type="checkbox" checked={s.openOnSave} onChange={e => set({ openOnSave: e.target.checked })} />يُفتح الحساب تلقائيًا عند حفظ ملف جديد</label>
        </FormSection>
      </FormPage>
      <FormSection title="الملفات المحفوظة قبل الإعداد" hint="يفتح لكل ملف بلا حساب حسابَه تحت الحساب التجميعي لنوعه.">
        {KINDS.map(([kind, , label]) => <div key={kind} className="flex items-center justify-between gap-2 rounded-lg border bg-card p-3 text-sm"><span>{sample(kind)}</span>
          <Button type="button" variant="outline" size="sm" disabled={openAll.isPending || !!typed || !s[KINDS.find(k => k[0] === kind)![1]]} onClick={() => openAll.mutate({ kind })}>فتح حسابات {label}</Button></div>)}
        <div className="flex items-center justify-between gap-2 rounded-lg border bg-card p-3 text-sm"><span>الأصول الثابتة: حساب أصول المجموعة يصير تجميعيًا، ولكل أصل حسابه تحته. المجموعة التي على حسابها قيود تبقى كما هي.</span>
          <Button type="button" variant="outline" size="sm" disabled={openAll.isPending || !!typed} onClick={() => openAll.mutate({ kind: "asset" })}>فتح حسابات الأصول</Button></div>
      </FormSection>
    </div>
  );
}
