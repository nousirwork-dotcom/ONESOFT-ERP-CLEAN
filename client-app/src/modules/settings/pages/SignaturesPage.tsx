import { useEffect, useState } from "react";
import { Eye, PenLine, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { Switch } from "@/core/ui/switch";
import { FormSection, FormTitle, FormWindow, ListTable } from "@/shared/components/FormWindow";
import { readSignatures, SIDES, signaturesFor, SIGNATURES_KEY, SIGNED_DOCS, SIGNED_GROUPS, withFoot, type Side, type Signature, type SignPlace } from "@/shared/lib/signatures";
import { trpc } from "@/shared/lib/trpc";
import { PrintPreview, type Type } from "./PrintLibraryPage";

const SELECT = "h-9 w-full min-w-32 rounded-md border border-input bg-background px-2 text-xs";
const nameOf = (doc: string) => SIGNED_GROUPS[doc]?.label ?? SIGNED_DOCS[doc] ?? doc;
const REPORTS = ["customer", "supplier", "balances", "financial"];

/** Small enough to print many times: a phone's photo is several megabytes. */
async function smaller(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image(); image.src = url; await image.decode();
    const scale = Math.min(1, 700 / Math.max(image.naturalWidth, image.naturalHeight, 1)); const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  } finally { URL.revokeObjectURL(url); }
}

function SignaturePreview({ signature, doc, onClose }: { signature: Signature; doc: string; onClose: () => void }) {
  const list = [{ ...signature, active: true }];
  // A group shows its first document.
  const one = SIGNED_GROUPS[doc]?.docs[0] ?? doc; const report = REPORTS.includes(one);
  const { data, error, mutate } = trpc.printLibrary.preview.useMutation();
  useEffect(() => { if (!report) mutate({ type: one as Type, signatures: { list } }); }, []);
  const rows = ["فاتورة مبيعات 0001", "سند قبض 0002", "فاتورة مبيعات 0003"].map((name, i) => `<tr><td>2026-01-0${i + 1}</td><td>${name}</td><td>1,150.00</td></tr>`).join("");
  const sample = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${nameOf(one)}</title><style>@page{size:A4;margin:12mm}body{font:12px Cairo,Tahoma,sans-serif;background:#fff}@media screen{body{margin:12mm}}table{width:100%;border-collapse:collapse}th,td{border:1px solid #999;padding:3px 6px;text-align:right}</style></head><body><h3>${nameOf(one)}</h3><table><tr><th>التاريخ</th><th>البيان</th><th>المبلغ</th></tr>${rows}</table></body></html>`;
  return <PrintPreview title={nameOf(one)} html={report ? withFoot(sample, { signs: signaturesFor(list, one) }) : data?.html} width={data?.paper.width ?? 210} failed={!!error} onClose={onClose} />;
}

function SignatureWindow({ signature, taken, saving, onSave, onClose }: { signature: Signature; taken: string[]; saving: boolean; onSave: (signature: Signature) => void; onClose: () => void }) {
  const [form, setForm] = useState(signature); const [preview, setPreview] = useState<string | null>(null);
  const set = (values: Partial<Signature>) => setForm(current => ({ ...current, ...values }));
  const place = (at: number, values: Partial<SignPlace>) => set({ places: form.places.map((p, i) => (i === at ? { ...p, ...values } : p)) });
  const free = [...Object.keys(SIGNED_GROUPS), ...Object.keys(SIGNED_DOCS)].filter(doc => !form.places.some(p => p.doc === doc));
  const submit = () => {
    const code = form.code.trim().toUpperCase();
    if (taken.includes(code)) return toast.error(`الكود ${code} مستخدم لتوقيع تاني`);
    if (!form.image) return toast.error("ارفع صورة التوقيع");
    onSave({ ...form, code, label: form.label.trim() });
  };
  const field = (key: "code" | "label" | "name" | "jobTitle", label: string, required: boolean, placeholder: string, max = 100) => <label className="space-y-1.5 text-sm"><span>{label}</span><Input required={required} maxLength={max} placeholder={placeholder} value={form[key]} onChange={e => set({ [key]: e.target.value })} /></label>;
  const mm = (at: number, key: "width" | "left" | "down", label: string, min: number, max: number) => <Input aria-label={label} type="number" required min={min} max={max} step={1} dir="ltr" className="h-9 w-20 text-xs" value={Number.isNaN(form.places[at][key]) ? "" : form.places[at][key]} onChange={e => place(at, { [key]: e.target.valueAsNumber })} />;
  return (
    <FormWindow icon={PenLine} wide title={signature.code && signature.label ? signature.label : "توقيع جديد"} hint="الصورة اللي خلفيتها شفافة (PNG) بتطلع أحسن على الورق." saving={saving} onClose={onClose} onSubmit={submit}>
      <FormSection title="بيانات التوقيع">
        {field("label", "اسم التوقيع", true, "مثلًا: توقيع المدير المالي")}{field("code", "الكود", true, "S01", 20)}{field("name", "اسم صاحب التوقيع", false, "بيتكتب تحت التوقيع")}{field("jobTitle", "المسمى الوظيفي", false, "بيتكتب تحت الاسم")}
        <div className="flex items-center gap-4"><div className="flex h-24 w-44 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-dashed bg-white">{form.image ? <img src={form.image} alt="التوقيع" className="max-h-full max-w-full object-contain" /> : <span className="text-xs text-muted-foreground">لسه مفيش صورة</span>}</div>
          <label className="cursor-pointer rounded-md border bg-background px-3 py-2 text-xs focus-within:ring-2 focus-within:ring-ring">{form.image ? "تغيير الصورة" : "رفع الصورة"}<input type="file" accept="image/*" className="sr-only" onChange={async e => { const file = e.target.files?.[0]; e.target.value = ""; if (!file) return; try { set({ image: await smaller(file) }); } catch { toast.error("الملف ده مش صورة"); } }} /></label></div>
        <label className="flex h-10 cursor-pointer items-center gap-3 text-sm"><Switch checked={form.active} onCheckedChange={active => set({ active })} />{form.active ? "شغال" : "متوقف، مش هيتطبع"}</label>
      </FormSection>
      <section className="space-y-3 rounded-2xl border bg-muted/20 p-4">
        <div><h3 className="text-sm font-semibold">بيتطبع فين</h3><p className="mt-1 text-xs text-muted-foreground">اختار المستند أو الكشف ومكان التوقيع فيه. التحريك بالمللي: موجب يروح شمال أو تحت، وسالب يروح يمين أو فوق. المستند المحدد لوحده بيتقدم على مجموعته.</p></div>
        <ListTable heads={["المستند أو الكشف", "المكان", "العرض (مم)", "شمال (مم)", "تحت (مم)", ""]} empty={!form.places.length && "مش مربوط بأي مستند، فمش هيظهر في الطباعة."}>
          {form.places.map((p, i) => (
            <tr key={p.doc} className="border-t">
              <td className="p-2"><select aria-label="المستند أو الكشف" className={SELECT} value={p.doc} onChange={e => place(i, { doc: e.target.value })}>
                <optgroup label="مجموعات">{Object.keys(SIGNED_GROUPS).filter(doc => doc === p.doc || free.includes(doc)).map(doc => <option key={doc} value={doc}>{nameOf(doc)}</option>)}</optgroup><optgroup label="مستند أو كشف معين">{Object.keys(SIGNED_DOCS).filter(doc => doc === p.doc || free.includes(doc)).map(doc => <option key={doc} value={doc}>{nameOf(doc)}</option>)}</optgroup></select></td>
              <td className="p-2"><select aria-label="المكان" className={SELECT} value={p.side} onChange={e => place(i, { side: e.target.value as Side })}>{Object.entries(SIDES).map(([side, label]) => <option key={side} value={side}>{label}</option>)}</select></td>
              <td className="p-2">{mm(i, "width", "العرض بالمللي", 10, 120)}</td><td className="p-2">{mm(i, "left", "تحريك لشمال بالمللي", -150, 150)}</td><td className="p-2">{mm(i, "down", "تحريك لتحت بالمللي", -250, 100)}</td>
              <td className="whitespace-nowrap p-2"><Button type="button" size="sm" variant="outline" className="h-8 text-xs" disabled={!form.image} onClick={() => setPreview(p.doc)}><Eye className="ml-1 h-4 w-4" />معاينة</Button><Button type="button" size="icon" variant="ghost" aria-label={`شيل ${nameOf(p.doc)}`} onClick={() => set({ places: form.places.filter((_p, at) => at !== i) })}><X className="h-4 w-4" /></Button></td>
            </tr>
          ))}
        </ListTable>
        <Button type="button" size="sm" variant="outline" disabled={!free.length} onClick={() => set({ places: [...form.places, { doc: free.includes("vouchers") ? "vouchers" : free.includes("customer") ? "customer" : free[0], side: "left", width: 35, left: 0, down: 0 }] })}><Plus className="ml-1 h-4 w-4" />مستند أو كشف</Button>
      </section>
      {preview && <SignaturePreview signature={form} doc={preview} onClose={() => setPreview(null)} />}
    </FormWindow>
  );
}

export default function SignaturesPage() {
  const utils = trpc.useUtils();
  const { data, isFetched, error } = trpc.appSettings.get.useQuery({ key: SIGNATURES_KEY });
  const [open, setOpen] = useState<{ at: number | null; signature: Signature } | null>(null);
  const save = trpc.appSettings.set.useMutation({ onSuccess: async () => { toast.success("تم حفظ التوقيعات"); await utils.appSettings.get.invalidate(); setOpen(null); }, onError: e => toast.error(e.message) });
  const list = readSignatures(data); const store = (next: Signature[]) => save.mutate({ key: SIGNATURES_KEY, value: { list: next } });
  const add = () => { let n = list.length + 1; const code = () => `S${String(n).padStart(2, "0")}`; while (list.some(one => one.code === code())) n++; setOpen({ at: null, signature: { code: code(), label: "", name: "", jobTitle: "", image: "", active: true, places: [] } }); };
  return (
    <div dir="rtl" className="mx-auto max-w-5xl space-y-4 rounded-2xl border bg-card p-6 shadow-lg">
      <div className="flex flex-wrap items-center justify-between gap-3"><FormTitle icon={PenLine} title={<h2 className="text-xl font-semibold leading-none">التوقيعات</h2>} hint="كل توقيع باسمه وكوده، ومربوط بالمستندات والكشوف اللي بيظهر فيها ومكانه فيها." /><Button type="button" disabled={!isFetched || !!error} onClick={add}><Plus className="ml-1 h-4 w-4" />إضافة توقيع</Button></div>
      <ListTable heads={["الكود", "التوقيع", "الاسم", "صاحبه", "بيتطبع في", "الحالة", ""]} empty={!list.length && (error?.message ?? (isFetched ? "لسه مفيش توقيعات" : "جاري التحميل..."))}>
        {list.map((one, at) => (
          <tr key={one.code} className="border-t"><td className="p-2 font-mono font-semibold">{one.code}</td><td className="p-2"><div className="flex h-12 w-24 items-center justify-center overflow-hidden rounded border bg-white">{one.image ? <img src={one.image} alt="" className="max-h-full max-w-full object-contain" /> : <span className="text-muted-foreground">من غير صورة</span>}</div></td>
            <td className="p-2 font-semibold">{one.label}</td><td className="p-2">{[one.name, one.jobTitle].filter(Boolean).join("، ")}</td><td className="max-w-72 p-2">{one.places.map(p => nameOf(p.doc)).join("، ") || "مش مربوط"}</td><td className={`p-2 font-semibold ${one.active ? "text-emerald-700" : "text-muted-foreground"}`}>{one.active ? "شغال" : "متوقف"}</td>
            <td className="whitespace-nowrap p-2"><Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => setOpen({ at, signature: one })}>تعديل</Button> <Button type="button" size="sm" variant="ghost" className="h-7 text-xs text-destructive" disabled={save.isPending} onClick={() => { if (window.confirm(`تحذف ${one.label}؟ مش هيظهر في أي طباعة بعد كده.`)) store(list.filter((_one, i) => i !== at)); }}>حذف</Button></td></tr>
        ))}
      </ListTable>
      {open && <SignatureWindow signature={open.signature} taken={list.filter((_one, i) => i !== open.at).map(one => one.code.toUpperCase())} saving={save.isPending} onClose={() => setOpen(null)} onSave={signature => store(open.at === null ? [...list, signature] : list.map((one, i) => (i === open.at ? signature : one)))} />}
    </div>
  );
}
