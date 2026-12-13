import { useState } from "react";
import { KeyRound, Network } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/core/ui/input";
import { FormSection, FormWindow } from "@/shared/components/FormWindow";
import { Field, FIELD } from "@/modules/assets/pages/parts";
import { trpc } from "@/shared/lib/trpc";

/**
 * The branch key (design §11): issued at the head office for a site, used once on
 * the branch server — a restored copy of the head office's database — to make it
 * that site's server.
 */

/** At the head office: a site's key, as a token to copy to its branch server. */
export function BranchKeyWindow({ site, onClose }: { site: { id: number; code: string; name: string; hasKey: boolean }; onClose: () => void }) {
  const utils = trpc.useUtils();
  const [centerUrl, setCenterUrl] = useState(() => `${window.location.protocol}//${window.location.hostname}:3000`);
  const [token, setToken] = useState("");
  const [mode, setMode] = useState<"database" | "key">("database");
  const [file, setFile] = useState<{ name: string; size: number } | null>(null);
  const backupDir = trpc.backup.getDir.useQuery(undefined, { enabled: !!file });
  const pack = trpc.sync.createBranchDatabase.useMutation({
    onSuccess: async (r) => { setFile({ name: r.name, size: r.size }); await utils.sync.status.invalidate(); },
    onError: (e) => toast.error(e.message),
  });
  const issue = trpc.sync.issueBranchToken.useMutation({
    onSuccess: async (r) => { setToken(r.token); await utils.sync.status.invalidate(); },
    onError: (e) => toast.error(e.message),
  });
  const submit = () => {
    if (token || file) return onClose();
    if (site.hasKey && !window.confirm(`لـ«${site.name}» مفتاح من قبل. مفتاح جديد يوقف القديم، ويلزم تفعيل سيرفر الفرع به من جديد. متابعة؟`)) return;
    if (mode === "database") pack.mutate({ siteId: site.id, centerUrl: centerUrl.trim() });
    else issue.mutate({ siteId: site.id, centerUrl: centerUrl.trim() });
  };
  return (
    <FormWindow icon={KeyRound} title={`قاعدة الفرع ومفتاحه — ${site.code} ${site.name}`}
      submitLabel={token || file ? "تم" : mode === "database" ? "إنشاء قاعدة الفرع" : "إنشاء المفتاح"}
      hint="يُفعَّل بها سيرفر الفرع مرة واحدة، ولا يقبل المركز الرئيسي بعدها إلا ذلك السيرفر."
      saving={issue.isPending || pack.isPending} onClose={onClose} onSubmit={submit}>
      {!token && !file && (
        <FormSection title="الطريقة">
          <div className="space-y-1.5 text-[12px]" style={{ gridColumn: "1 / -1" }} role="radiogroup">
            <label className="flex items-start gap-2"><input type="radio" name="branch-mode" checked={mode === "database"} onChange={() => setMode("database")} />
              <span><strong>قاعدة الفرع في ملف واحد (موصى به)</strong><span className="block text-[11px] text-slate-500">نسخة من قاعدة المركز الرئيسي تحمل مفتاح الفرع؛ تُستعاد على جهاز الفرع فيتفعّل وحده. لا مجال لخطأ الترتيب.</span></span></label>
            <label className="flex items-start gap-2"><input type="radio" name="branch-mode" checked={mode === "key"} onChange={() => setMode("key")} />
              <span><strong>المفتاح فقط</strong><span className="block text-[11px] text-slate-500">لسيرفر فرع عليه نسخة حديثة من القاعدة مسبقًا، ويُفعَّل بلصق المفتاح.</span></span></label>
          </div>
        </FormSection>
      )}
      <FormSection title="عنوان المركز الرئيسي" hint="العنوان الذي يصل إليه سيرفر الفرع عبر الإنترنت أو VPN، مع المنفذ.">
        <Field label="العنوان" wide>
          <Input dir="ltr" required disabled={!!token || !!file} value={centerUrl} onChange={(e) => setCenterUrl(e.target.value)} placeholder="https://hq.example.com:3000" />
        </Field>
      </FormSection>
      {file && (
        <FormSection title="قاعدة الفرع جاهزة">
          <Field label="الملف" wide>
            <Input readOnly dir="ltr" className="font-mono text-[11px]" value={file.name} onFocus={(e) => e.currentTarget.select()} />
          </Field>
          <div className="text-[11px] leading-6 text-slate-600" style={{ gridColumn: "1 / -1" }}>
            الملف في مجلد النسخ: <span className="font-mono" dir="ltr">{backupDir.data?.dir ?? "…"}</span> ({(file.size / 1048576).toFixed(1)} MB).<br />
            ١) انقله لجهاز الفرع بطريقة آمنة، وضعه في مجلد النسخ الاحتياطية للبرنامج هناك.
            ٢) على جهاز الفرع: الإعدادات ← «الصيانة والإصلاح» ← «الاستعادة» ← «تشغيل من هذه النسخة».
            ٣) يُعاد تشغيل البرنامج ويتفعّل سيرفر فرع لهذا الموقع تلقائيًا، ويبدأ المزامنة مع المركز الرئيسي.
          </div>
        </FormSection>
      )}
      {token && (
        <FormSection title="المفتاح" hint="انسخه وأرسله لمسؤول الفرع بطريقة آمنة. لا يُعرض مرة أخرى.">
          <Field label="مفتاح الفرع" wide>
            <textarea readOnly dir="ltr" className={`${FIELD} h-20 py-1 font-mono text-[11px]`} value={token} onFocus={(e) => e.currentTarget.select()} />
          </Field>
          <div className="text-[11px] leading-6 text-slate-600" style={{ gridColumn: "1 / -1" }}>
            ١) خذ الآن — بعد إنشاء هذا المفتاح — نسخة احتياطية من قاعدة المركز الرئيسي (نسخة أقدم من المفتاح تُفقد ما تغيّر بينهما).
            ٢) على جهاز الفرع: ثبّت البرنامج واستعد عليه هذه النسخة. ٣) من «المزامنة» ← «المواقع والفروع» اضغط «تفعيل هذا الجهاز كسيرفر فرع» والصق المفتاح.
            <button type="button" className="mr-2 underline" onClick={() => { navigator.clipboard?.writeText(token); toast.success("تم النسخ"); }}>نسخ المفتاح</button>
          </div>
        </FormSection>
      )}
    </FormWindow>
  );
}

/** On the branch machine (a restored copy of the head office's database): becomes its site's server. */
export function ActivateBranchWindow({ onClose }: { onClose: () => void }) {
  const utils = trpc.useUtils();
  const [token, setToken] = useState("");
  const activate = trpc.sync.activateBranch.useMutation({
    onSuccess: async (r) => { toast.success(`صار هذا الجهاز سيرفر «${r.name}»`); await utils.invalidate(); onClose(); },
    onError: (e) => toast.error(e.message),
  });
  const submit = () => {
    if (!window.confirm("تفعيل هذا الجهاز كسيرفر فرع: لن يضيف بعدها إلا في دفاتر موقعه، ويرسل للمركز الرئيسي ويستقبل منه. متابعة؟")) return;
    activate.mutate({ token: token.trim() });
  };
  return (
    <FormWindow icon={Network} title="تفعيل هذا الجهاز كسيرفر فرع" submitLabel="تفعيل"
      hint="على جهاز الفرع، بعد استعادة نسخة حديثة من قاعدة المركز الرئيسي. المفتاح من «مفتاح الفرع» في المركز الرئيسي."
      saving={activate.isPending} disabled={token.trim().length < 20} onClose={onClose} onSubmit={submit}>
      <FormSection title="مفتاح الفرع">
        <Field label="المفتاح" wide>
          <textarea required dir="ltr" className={`${FIELD} h-24 py-1 font-mono text-[11px]`} value={token} onChange={(e) => setToken(e.target.value)} placeholder="ONESOFT-BRANCH:…" />
        </Field>
      </FormSection>
    </FormWindow>
  );
}
