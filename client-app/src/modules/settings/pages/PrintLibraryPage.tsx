import { useEffect, useState, type ReactNode } from "react";
import { Eye, Image as ImageIcon, Plus, Printer, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { Input } from "@/core/ui/input";
import { Textarea } from "@/core/ui/textarea";
import { PaperFrame } from "@/shared/components/DocumentPrintWindow";
import FreeDesigner, { DesignThumb } from "@/shared/components/FreeDesigner";
import { groupFor, type Group } from "@/shared/lib/freeDesign";
import { PdfExporter } from "@/shared/lib/print/PdfExporter";
import { FormSection, FormTitle } from "@/shared/components/FormWindow";
import { trpc, type RouterOutputs } from "@/shared/lib/trpc";

type Design = RouterOutputs["printLibrary"]["catalogue"]["designs"][number];
export type Type = RouterOutputs["printLibrary"]["catalogue"]["types"][number]["type"];
type Options = RouterOutputs["printLibrary"]["settings"]["options"];
const SELECT = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";
const CATEGORIES: Record<Design["category"], string> = { mine: "تصميماتي", standard: "النماذج الأساسية", commercial: "فواتير وعروض وأوامر", voucher: "سندات قبض وصرف", stock: "مخزون", pos: "إيصالات 80 مم", journal: "قيود يومية", confirmation: "مصادقات رصيد" };
const Picture = ({ design, width }: { design: Design; width: number }) => (design.free ? <DesignThumb design={design.free} group={groupFor(design.types[0]) as Group} width={width} /> : <img loading="lazy" src={`/print-library/${design.picture}`} alt="" className="h-full w-full object-contain object-top" />);
const Field = ({ label, hint, wide, children }: { label: string; hint?: string; wide?: boolean; children: ReactNode }) => <label className={`block space-y-1.5 text-sm ${wide ? "col-span-2" : ""}`}><span>{label}</span>{children}{hint && <span className="block text-xs text-muted-foreground">{hint}</span>}</label>;
const failed = (e: { message: string }) => { let text = e.message; try { text = JSON.parse(text)[0]?.message ?? text; } catch { /* already words */ } toast.error(text); };

export function useSaveDesigns() {
  const utils = trpc.useUtils();
  return trpc.printLibrary.saveDesigns.useMutation({ onSuccess: () => { toast.success("تم حفظ النموذج"); void utils.printLibrary.invalidate(); }, onError: failed });
}

/** A page as it prints, with a button that prints it. Without `html` it is still being made. */
export function PrintPreview({ title, html, width, failed: broken, onClose }: { title: string; html?: string; width: number; failed?: boolean; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent dir="rtl" className="flex max-h-[var(--window-max-h)] w-fit max-w-[calc(100vw-32px)] flex-col gap-3 rounded-2xl bg-card p-4 sm:max-w-[calc(100vw-32px)]">
        <DialogHeader className="w-full pl-10 text-right"><div className="flex items-center justify-between gap-6"><DialogTitle className="text-base">معاينة {title} ببيانات تجريبية</DialogTitle><Button size="sm" disabled={!html} onClick={() => { if (html) PdfExporter.print(html); }}><Printer className="ml-1 h-4 w-4" />طباعة تجربة / PDF</Button></div></DialogHeader>
        <div className="flex min-h-60 min-w-80 justify-center-safe overflow-auto bg-neutral-600 p-4">{html ? <PaperFrame html={html} width={width} title={title} /> : <p className="text-sm text-white">{broken ? "تعذرت المعاينة" : "جاري التجهيز..."}</p>}</div>
      </DialogContent>
    </Dialog>
  );
}

function PreviewWindow({ design, type, onClose }: { design: string; type?: Type; onClose: () => void }) {
  const preview = trpc.printLibrary.preview.useMutation({ onError: failed });
  useEffect(() => { preview.mutate({ design, type }); }, [design, type]);
  return <PrintPreview title={design} html={preview.data?.html} width={preview.data?.paper.width ?? 210} failed={!!preview.error} onClose={onClose} />;
}

function Gallery({ designs, chosen, onPick }: { designs: Design[]; chosen?: string; onPick: (design: Design) => void }) {
  const [preview, setPreview] = useState<string | null>(null);
  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {designs.map(design => (
          <div key={design.code} className={`overflow-hidden rounded-xl border bg-card ${chosen === design.code ? "border-primary ring-2 ring-primary" : ""}`}>
            <button type="button" className="block h-52 w-full overflow-hidden bg-white" aria-label={`اختيار ${design.code}`} aria-pressed={chosen === design.code} onClick={() => onPick(design)}><Picture design={design} width={190} /></button>
            <div className="flex items-center gap-1 border-t p-2 text-xs"><span className="truncate font-semibold">{design.name}</span><span className="text-muted-foreground">{design.paper}</span><Button type="button" size="sm" variant="ghost" className="mr-auto h-7 px-2" aria-label={`معاينة ${design.code}`} onClick={() => setPreview(design.code)}><Eye className="h-4 w-4" /></Button></div>
          </div>
        ))}
      </div>
      {preview && <PreviewWindow design={preview} onClose={() => setPreview(null)} />}
    </>
  );
}

// ── Documents: the design of each ─────────────────────────────────────────────

/** The design a document prints with: its picture, a preview, and another choice. */
export function DocumentDesign({ type, title }: { type: Type; title?: string }) {
  const { data: library } = trpc.printLibrary.catalogue.useQuery(undefined, { staleTime: Infinity });
  const { data: settings } = trpc.printLibrary.settings.useQuery();
  const save = useSaveDesigns();
  const [open, setOpen] = useState<"pick" | "preview" | "edit" | null>(null); const close = () => setOpen(null);
  if (!library || !settings) return <p className="text-sm text-muted-foreground">جاري التحميل...</p>;
  const label = library.types.find(t => t.type === type)?.label; const design = library.designs.find(d => d.code === settings.designs[type]);
  return (
    <section className="flex gap-3 rounded-2xl border bg-muted/20 p-3">
      <button type="button" disabled={!design} aria-label={`معاينة ${label}`} className="flex h-32 w-24 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-white" onClick={() => setOpen("preview")}>{design ? <Picture design={design} width={94} /> : <Printer className="h-6 w-6 text-muted-foreground" />}</button>
      <div className="flex min-w-0 flex-1 flex-col gap-2"><h3 className="text-sm font-semibold">{title ?? label}</h3><p className="flex-1 text-xs text-muted-foreground">{design?.name ?? "من المصمم القديم"}</p>
        <div className="flex flex-wrap gap-1">{design && <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => setOpen("preview")}>معاينة الطباعة</Button>}{design?.free && <Button type="button" size="sm" className="h-7 text-xs" onClick={() => setOpen("edit")}>تعديل</Button>}<Button type="button" size="sm" variant={design?.free ? "outline" : "default"} className="h-7 text-xs" onClick={() => setOpen("pick")}>{design ? "تغيير" : "اختيار من المكتبة"}</Button>{settings.designs[type] !== settings.standard[type] && <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" disabled={save.isPending} onClick={() => save.mutate({ [type]: settings.standard[type] })}>استعادة الافتراضي</Button>}</div></div>
      {open === "pick" && (
        <Dialog open onOpenChange={on => { if (!on) close(); }}>
          <DialogContent dir="rtl" className="flex max-h-[var(--window-max-h)] w-[1080px] max-w-[calc(100vw-32px)] flex-col gap-3 rounded-2xl bg-card p-5 sm:max-w-[1080px]">
            <DialogHeader className="w-full items-start pl-10 text-right"><DialogTitle className="text-base">نموذج {label}</DialogTitle></DialogHeader>
            <div className="overflow-y-auto p-1"><Gallery designs={library.designs.filter(d => (d.types as string[]).includes(type))} chosen={settings.designs[type]} onPick={one => save.mutate({ [type]: one.code }, { onSuccess: close })} /></div>
          </DialogContent>
        </Dialog>
      )}
      {open === "edit" && design?.free && <FreeDesigner {...(design.code.startsWith("std-") ? { base: design.code.slice(4) } : { id: Number(design.code.slice(3)) })} name={design.name} design={design.free} group={groupFor(type) as Group} onClose={close} onSaved={() => undefined} />}
      {open === "preview" && design && <PreviewWindow design={design.code} type={type} onClose={close} />}
    </section>
  );
}

function DocumentsTab() {
  const { data: library } = trpc.printLibrary.catalogue.useQuery(undefined, { staleTime: Infinity });
  return <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{library?.types.map(({ type }) => <DocumentDesign key={type} type={type} />)}</div>;
}

// ── The library ───────────────────────────────────────────────────────────────

function LibraryTab() {
  const { data: library } = trpc.printLibrary.catalogue.useQuery(undefined, { staleTime: Infinity });
  const save = useSaveDesigns();
  const [category, setCategory] = useState<Design["category"]>("commercial");
  const [apply, setApply] = useState<{ design: Design; types: Type[] } | null>(null);
  if (!library) return <p className="text-sm text-muted-foreground">جاري التحميل...</p>;
  return (
    <div className="space-y-3">
      <div role="tablist" className="flex flex-wrap gap-1">{(Object.keys(CATEGORIES) as Array<Design["category"]>).map(key => <Button key={key} role="tab" aria-selected={category === key} size="sm" variant={category === key ? "secondary" : "ghost"} className="h-8 text-xs" onClick={() => setCategory(key)}>{CATEGORIES[key]} ({library.designs.filter(d => d.category === key).length})</Button>)}</div>
      <Gallery designs={library.designs.filter(d => d.category === category)} onPick={design => setApply({ design, types: design.types as Type[] })} />
      {apply && (
        <Dialog open onOpenChange={open => { if (!open) setApply(null); }}>
          <DialogContent dir="rtl" className="max-w-md rounded-2xl bg-card p-6">
            <DialogHeader className="w-full items-start pl-10 text-right"><DialogTitle className="text-base">استخدام {apply.design.name} في</DialogTitle></DialogHeader>
            {library.types.filter(t => (apply.design.types as string[]).includes(t.type)).map(t => <label key={t.type} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={apply.types.includes(t.type)} onChange={e => setApply({ ...apply, types: e.target.checked ? [...apply.types, t.type] : apply.types.filter(x => x !== t.type) })} />{t.label}</label>)}
            <Button disabled={!apply.types.length || save.isPending} onClick={() => save.mutate(Object.fromEntries(apply.types.map(t => [t, apply.design.code])), { onSuccess: () => setApply(null) })}>حفظ</Button>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

// ── Options ───────────────────────────────────────────────────────────────────

const FONT_NAMES = { "": "خط النموذج", tajawal: "Tajawal", plex: "IBM Plex Sans Arabic", naskh: "Noto Naskh Arabic", dejavu: "DejaVu Sans", arial: "Arial", arial_narrow: "Arial Narrow", times_arabic: "Times New Roman + عربي", arial_arabic: "Arial + عربي", arial_narrow_arabic: "Arial Narrow + عربي", arial_naskh: "Arial + نسخ", arial_black: "شبيه Arial Black", arial_rounded: "شبيه Arial Rounded" };
const THICKNESS = { "": "حسب النموذج", none: "مخفي", "0.3": "رفيع جدًا", "0.6": "رفيع", "1": "متوسط", "1.6": "سميك", "2.4": "سميك جدًا" };
const ELEMENTS = { name: "اسم الشركة", logo: "الشعار", address: "العنوان والجوال", ids: "السجل والرقم الضريبي", title: "عنوان المستند", qr: "الـQR", stamp: "الختم" };
const ALIGNS = { "": "حسب النموذج", right: "يمين", center: "وسط", left: "يسار" };
const PLACES = { top: "أول المستند", after_name: "أسفل اسم الشركة", after_address: "أسفل العنوان", after_title: "أسفل عنوان المستند", bottom: "آخر المستند" };
const SCOPES = { all: "كل المستندات", commercial: "الفواتير والعروض", voucher: "السندات", stock: "المخزون", journal: "القيود" };

function OptionsTab({ part }: { part: "look" | "texts" }) {
  const utils = trpc.useUtils();
  const { data: settings } = trpc.printLibrary.settings.useQuery();
  const { data: library } = trpc.printLibrary.catalogue.useQuery(undefined, { staleTime: Infinity });
  const [edited, setEdited] = useState<Options | null>(null);
  const [design, setDesign] = useState("");
  const save = trpc.printLibrary.saveOptions.useMutation({ onSuccess: async () => { toast.success("تم حفظ شكل الطباعة"); await utils.printLibrary.settings.invalidate(); setEdited(null); }, onError: failed });
  const preview = trpc.printLibrary.preview.useMutation();
  const [drawn, setDrawn] = useState<typeof preview.data>(); // the last good page stays while the next one is drawn
  const o = edited ?? settings?.options; const shown = design || (/^(my|std)-/.test(settings?.designs.out_invoice ?? "") ? "" : settings?.designs.out_invoice) || "os53"; const key = JSON.stringify(o);
  useEffect(() => { if (!o) return; const wait = setTimeout(() => preview.mutate({ design: shown, options: { ...o, texts: o.texts.filter(t => t.source.trim()), extras: o.extras.filter(t => t.text.trim()) } }, { onSuccess: setDrawn }), 500); return () => clearTimeout(wait); }, [key, shown]);
  if (!o || !library) return <p className="text-sm text-muted-foreground">جاري التحميل...</p>;
  const set = (values: Partial<Options>) => setEdited({ ...o, ...values });
  type Keys<T> = { [K in keyof Options]: Options[K] extends T ? K : never }[keyof Options];
  const choose = (name: "font" | "outerWidth" | "innerWidth" | "innerMode" | "digits" | "backgroundArea", label: string, options: Record<string, string>) => <Field label={label}><select className={SELECT} value={o[name]} onChange={e => set({ [name]: e.target.value } as Partial<Options>)}>{Object.entries(options).map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></Field>;
  const tick = (name: Keys<boolean>, label: string) => <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={o[name] as boolean} onChange={e => set({ [name]: e.target.checked })} />{label}</label>;
  const words = (name: "nameAr" | "nameEn" | "taglineAr" | "taglineEn" | "watermark", label: string) => <Field label={label}><Input value={o[name]} onChange={e => set({ [name]: e.target.value })} /></Field>;
  const number = (value: number, onChange: (value: number) => void, props: { min?: number; max?: number } = {}) => <Input type="number" step="0.5" dir="ltr" {...props} value={value || ""} placeholder="0" onChange={e => onChange(Number(e.target.value) || 0)} />;
  const colour = (value: string, onChange: (value: string) => void) => <span className="flex gap-1"><input type="color" aria-label="اللون" className="h-10 w-12 rounded border" value={/^#[\da-f]{6}$/i.test(value) ? value : "#000000"} onChange={e => onChange(e.target.value)} /><Button type="button" variant="outline" disabled={!value} onClick={() => onChange("")}>حسب النموذج</Button></span>;
  const designSelect = (value: string, onChange: (value: string) => void, all = true) => <select className={SELECT} value={value} onChange={e => onChange(e.target.value)}>{all && <option value="">كل النماذج</option>}{library.designs.filter(d => d.category !== "pos" && !d.free).map(d => <option key={d.code} value={d.code}>{d.code}</option>)}</select>;
  const upload = (file?: File) => { if (!file) return; if (file.size > 2 * 1024 * 1024) { toast.error("أقصى حجم 2 ميجا"); return; } const reader = new FileReader(); reader.onload = () => set({ background: String(reader.result) }); reader.readAsDataURL(file); };
  const change = <K extends "positions" | "texts" | "extras">(name: K, at: number, values: Partial<Options[K][number]> | null) => set({ [name]: values ? o[name].map((row, i) => (i === at ? { ...row, ...values } : row)) : o[name].filter((_row, i) => i !== at) } as Partial<Options>);
  const drop = (name: "positions" | "texts" | "extras", at: number) => <Button type="button" variant="ghost" size="icon" aria-label="حذف السطر" onClick={() => change(name, at, null)}><X className="h-4 w-4" /></Button>;
  const select = (value: string, options: Record<string, string>, onChange: (value: string) => void) => <select className={SELECT} value={value} onChange={e => onChange(e.target.value)}>{Object.entries(options).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>;
  const width = drawn?.paper.width ?? 210; const scale = Math.min(1, 460 / (width * 3.78));
  return (
    <form className="grid items-start gap-4 xl:grid-cols-[1fr_480px]" onSubmit={e => { e.preventDefault(); save.mutate(o); }}>
      <div className="space-y-4">
        {part === "look" ? <>
          <FormSection title="بيانات المؤسسة على المطبوعات" hint="فاضي = من معلومات الشركة. الشعار والختم والتوقيع من شاشاتهم.">
            {words("nameAr", "الاسم بالعربي")}{words("nameEn", "الاسم بالإنجليزي")}{words("taglineAr", "سطر أسفل الاسم العربي")}{words("taglineEn", "سطر أسفل الاسم الإنجليزي")}
            <Field wide label="الشروط والحسابات البنكية" hint="تظهر في موضع الملاحظات أو آخر الصفحة حسب النموذج."><Textarea rows={3} maxLength={2000} value={o.footer} onChange={e => set({ footer: e.target.value })} /></Field>
            {tick("hideLogo", "إخفاء الشعار")}{tick("showPrintInfo", "اسم المستخدم ووقت الطباعة")}{tick("stamp", "ختم المؤسسة")}{tick("receiptPricesWithTax", "أسعار الأصناف في إيصال الكاشير شاملة الضريبة")}
            <Field label="حجم الختم والتوقيع (مم)">{number(o.signSize, signSize => set({ signSize }), { min: 10, max: 80 })}</Field><Field label="حجم الـQR (مم)" hint="0 = حسب النموذج">{number(o.qrSize, qrSize => set({ qrSize }), { max: 60 })}</Field>
          </FormSection>
          <FormSection title="الخط والخطوط">
            {choose("font", "الخط", FONT_NAMES)}{choose("digits", "الأرقام", { "": "حسب النموذج", arabic: "عربي ١٢٣", latin: "إنجليزي 123" })}
            {choose("outerWidth", "سمك الإطارات والمربعات", THICKNESS)}<Field label="لون الإطارات">{colour(o.outerColor, outerColor => set({ outerColor }))}</Field>{choose("innerWidth", "سمك خطوط الجداول", THICKNESS)}<Field label="لون خطوط الجداول">{colour(o.innerColor, innerColor => set({ innerColor }))}</Field>
            {choose("innerMode", "خطوط الجداول", { "": "حسب النموذج", grid: "كل الخطوط", rows: "خطوط الصفوف فقط", none: "بدون خطوط" })}<span />
            {tick("tableFrame", "إطار حوالين الجداول")}{tick("pageFrame", "إطار حوالين الصفحة")}{tick("noFill", "توفير الحبر: بدون خلفيات ملونة")}{tick("blackText", "كل الكلام أسود")}
          </FormSection>
          <FormSection title="الهوامش (مم)" hint="تضاف إلى هوامش النموذج، والقيمة السالبة تقللها.">{([["top", "أعلى"], ["bottom", "أسفل"], ["right", "يمين"], ["left", "يسار"]] as const).map(([side, label]) => <Field key={side} label={label}>{number(o.margins[side], value => set({ margins: { ...o.margins, [side]: value } }), { min: -20, max: 40 })}</Field>)}</FormSection>
          <FormSection title="الخلفية والعلامة المائية">
            {tick("draftWord", "كلمة «مسودة» على المسودات")}{words("watermark", "علامة مائية خلف النص (مثال: نسخة)")}
            <div className="space-y-1.5 text-sm"><span>صورة خلفية (ورق الشركة)</span><span className="flex gap-1"><label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-md border px-3"><ImageIcon className="h-4 w-4" />{o.background ? "تغيير" : "رفع صورة"}<input type="file" className="sr-only" accept="image/png,image/jpeg,image/webp" onChange={e => { upload(e.target.files?.[0]); e.target.value = ""; }} /></label>{o.background && <Button type="button" variant="outline" onClick={() => set({ background: "" })}>حذف</Button>}</span></div>
            {o.background && <><Field label="وضوح الخلفية (من 1 إلى 20)">{number(o.backgroundLevel, value => set({ backgroundLevel: Math.round(value) || 1 }), { min: 1, max: 20 })}</Field><Field label="في أي نموذج">{designSelect(o.backgroundDesign, backgroundDesign => set({ backgroundDesign }))}</Field>{choose("backgroundArea", "مساحتها", { page: "عرض الصفحة", custom: "مساحة محددة" })}
              {o.backgroundArea === "custom" && ([["backgroundTop", "من الأعلى (مم)"], ["backgroundRight", "من اليمين (مم)"], ["backgroundWidth", "العرض (مم)"], ["backgroundHeight", "الارتفاع (مم)"]] as const).map(([name, label]) => <Field key={name} label={label}>{number(o[name], value => set({ [name]: value }))}</Field>)}</>}
          </FormSection>
        </> : <>
          <FormSection title="تغيير كلمات" hint="مثال: استبدال «الإجمالي المستحق» بكلمة «الصافي».">
            <div className="col-span-2 space-y-2">{o.texts.map((row, i) => <div key={i} className="grid grid-cols-[1fr_1fr_130px_150px_40px] gap-2"><Input required aria-label="الكلمة" placeholder="الكلمة في النموذج" value={row.source} onChange={e => change("texts", i, { source: e.target.value })} /><Input aria-label="بدلها" placeholder="النص البديل" value={row.replacement} onChange={e => change("texts", i, { replacement: e.target.value })} />{select(row.match, { exact: "النص كاملًا", contains: "جزء منه" }, match => change("texts", i, { match: match as typeof row.match }))}{select(row.scope, SCOPES, scope => change("texts", i, { scope: scope as typeof row.scope }))}{drop("texts", i)}</div>)}
              <Button type="button" variant="outline" size="sm" onClick={() => set({ texts: [...o.texts, { source: "", replacement: "", match: "exact", scope: "all" }] })}><Plus className="h-3 w-3" />كلمة</Button></div>
          </FormSection>
          <FormSection title="نصوص إضافية" hint="مثل رقم حساب أو شرط، في نموذج واحد أو في جميع النماذج.">
            <div className="col-span-2 space-y-3">{o.extras.map((row, i) => (
              <div key={i} className="grid grid-cols-4 gap-2 rounded-xl border bg-card p-3"><div className="col-span-4 flex gap-2"><Textarea required aria-label="النص" rows={2} maxLength={1000} placeholder="النص" value={row.text} onChange={e => change("extras", i, { text: e.target.value })} />{drop("extras", i)}</div>
                <Field label="النموذج">{designSelect(row.design, design => change("extras", i, { design }))}</Field><Field label="المكان">{select(row.place, PLACES, place => change("extras", i, { place: place as typeof row.place }))}</Field><Field label="المحاذاة">{select(row.align, { right: "يمين", center: "وسط", left: "يسار" }, align => change("extras", i, { align: align as typeof row.align }))}</Field><Field label="حجم الخط">{number(row.size, size => change("extras", i, { size }), { min: 5, max: 40 })}</Field>
                <Field label="اليسار (مم)">{number(row.left, left => change("extras", i, { left }), { min: -40, max: 40 })}</Field><Field label="الأسفل (مم)">{number(row.down, down => change("extras", i, { down }), { min: -40, max: 40 })}</Field><Field label="العرض (مم)">{number(row.width, width => change("extras", i, { width }), { min: 0, max: 200 })}</Field><Field label="الإطار">{select(row.frame, { "": "بدون", solid: "خط", dashed: "متقطع", dotted: "منقط", double: "مزدوج" }, frame => change("extras", i, { frame: frame as typeof row.frame }))}</Field>
                <div className="col-span-2 text-sm">لون الإطار{colour(row.frameColor, frameColor => change("extras", i, { frameColor }))}</div><div className="col-span-2 text-sm">لون الخلفية{colour(row.fill, fill => change("extras", i, { fill }))}</div>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={row.bold} onChange={e => change("extras", i, { bold: e.target.checked })} />عريض</label><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={row.rounded} onChange={e => change("extras", i, { rounded: e.target.checked })} />أركان دائرية</label></div>))}
              <Button type="button" variant="outline" size="sm" onClick={() => set({ extras: [...o.extras, { design: "", text: "", place: "bottom", size: 10, bold: false, align: "center", left: 0, down: 0, width: 0, frame: "", frameColor: "", rounded: false, fill: "" }] })}><Plus className="h-3 w-3" />نص</Button></div>
          </FormSection>
          <FormSection title="تحريك الأجزاء" hint="بالمليمتر ولنموذج محدد. القيمة السالبة تحرك إلى اليمين أو الأعلى، وتبقى بقية العناصر في مكانها.">
            <div className="col-span-2 space-y-2">{o.positions.map((row, i) => (
              <div key={i} className="grid grid-cols-[1fr_1.2fr_80px_80px_80px_1fr_80px_40px] items-end gap-2"><Field label="النموذج">{designSelect(row.design, design => change("positions", i, { design }), false)}</Field><Field label="الجزء">{select(row.element, ELEMENTS, element => change("positions", i, { element: element as typeof row.element }))}</Field><Field label="اليسار">{number(row.left, left => change("positions", i, { left }), { min: -40, max: 40 })}</Field><Field label="الأسفل">{number(row.down, down => change("positions", i, { down }), { min: -40, max: 40 })}</Field><Field label="العرض">{number(row.width, width => change("positions", i, { width }), { min: 0, max: 200 })}</Field><Field label="المحاذاة">{select(row.align, ALIGNS, align => change("positions", i, { align: align as typeof row.align }))}</Field><Field label="الخط">{number(row.size, size => change("positions", i, { size }), { max: 40 })}</Field>{drop("positions", i)}</div>))}
              <Button type="button" variant="outline" size="sm" onClick={() => set({ positions: [...o.positions, { design: shown, element: "logo", left: 0, down: 0, width: 0, align: "", size: 0 }] })}><Plus className="h-3 w-3" />جزء</Button></div>
          </FormSection>
        </>}
        <div className="sticky bottom-0 flex gap-2 border-t bg-card py-3"><Button type="submit" disabled={!edited || save.isPending}>{save.isPending ? "جاري الحفظ..." : "حفظ"}</Button><Button type="button" variant="outline" disabled={!edited} onClick={() => setEdited(null)}>إلغاء التغيير</Button></div>
      </div>
      <aside className="sticky top-2 space-y-2 rounded-2xl border bg-muted/20 p-3"><Field label="المعاينة على نموذج">{designSelect(shown, setDesign, false)}</Field>
        {preview.error && <p role="alert" className="text-xs text-destructive">راجع القيم المدخلة، فإحداها غير صحيحة.</p>}
        <div className="h-[640px] overflow-auto rounded-lg bg-neutral-600" dir="ltr">{drawn && <div style={{ transform: `scale(${scale})`, transformOrigin: "top left" }}><PaperFrame html={drawn.html} width={width} title={shown} /></div>}</div></aside>
    </form>
  );
}

const TABS = { documents: "نموذج كل مستند", library: "المكتبة", look: "شكل الطباعة", texts: "الكلمات والمواضع" };
export default function PrintLibraryPage() {
  const [tab, setTab] = useState<keyof typeof TABS>("documents");
  return (
    <div className="p-4" dir="rtl">
      <div className="mx-auto w-full max-w-7xl rounded-2xl border border-border bg-card shadow-lg">
        <div className="border-b px-6 py-4"><FormTitle icon={Printer} title={<h2 className="text-xl font-semibold leading-none">نماذج الطباعة</h2>} hint="196 نموذجًا جاهزًا. اختر نموذجًا لكل مستند، واضبط شكل الطباعة لجميع النماذج." /></div>
        <div className="space-y-4 px-6 py-5">
          <div role="tablist" className="flex flex-wrap gap-1">{(Object.keys(TABS) as Array<keyof typeof TABS>).map(key => <Button key={key} type="button" role="tab" aria-selected={tab === key} size="sm" variant={tab === key ? "default" : "outline"} className="h-8 text-xs" onClick={() => setTab(key)}>{TABS[key]}</Button>)}</div>
          {tab === "documents" ? <DocumentsTab /> : tab === "library" ? <LibraryTab /> : <OptionsTab key={tab} part={tab} />}
        </div>
      </div>
    </div>
  );
}
