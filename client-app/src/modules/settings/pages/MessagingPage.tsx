import { useState, type ReactNode } from "react";
import { BarChart3, Mail, Megaphone, MessageCircle, MessagesSquare, Plus, Send, UserRound } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { Input } from "@/core/ui/input";
import { Switch } from "@/core/ui/switch";
import { Textarea } from "@/core/ui/textarea";
import { FormSection, FormTitle, FormWindow, ListPicker, ListTable } from "@/shared/components/FormWindow";
import { CHANNEL_LABELS, STATUS, type ChannelKey } from "@/shared/lib/messaging";
import { trpc, type RouterOutputs } from "@/shared/lib/trpc";

const SELECT = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";
const CHANNELS = Object.keys(CHANNEL_LABELS) as ChannelKey[];
const ICONS = { telegram: Send, whatsapp: MessageCircle, email: Mail };
const Field = ({ label, hint, wide, children }: { label: string; hint?: ReactNode; wide?: boolean; children: ReactNode }) => (
  <label className={`block space-y-1.5 text-sm ${wide ? "col-span-2" : ""}`}><span>{label}</span>{children}{hint && <span className="block text-xs leading-5 text-muted-foreground">{hint}</span>}</label>
);
const Check = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) => (
  <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />{label}</label>
);
const Act = ({ children, ...props }: React.ComponentProps<typeof Button>) => <Button size="sm" variant="outline" className="ml-1 h-7 text-xs" {...props}>{children}</Button>;
const failed = (e: { message: string }) => { toast.error(e.message); };
const waiting = (data: unknown, error: { message: string } | null, empty: string) => error?.message ?? (data ? empty : "جاري التحميل...");
type Channel = RouterOutputs["messaging"]["channels"][number];
/** The added channels, by name. */
function ChannelSelect({ value, onChange, disabled }: { value: number; onChange: (channel: Channel) => void; disabled?: boolean }) {
  const { data = [] } = trpc.messaging.channels.useQuery();
  return (
    <select required className={SELECT} disabled={disabled} value={data.some(c => c.id === value) ? value : ""} onChange={e => { const channel = data.find(c => c.id === Number(e.target.value)); if (channel) onChange(channel); }}>
      <option value="" disabled>{data.length ? "اختار القناة" : "ضيف قناة من «الإعدادات» الأول"}</option>
      {data.map(c => <option key={c.id} value={c.id}>{c.name} ({CHANNEL_LABELS[c.channel]}){!c.enabled && " مقفولة"}</option>)}
    </select>
  );
}
/** Its kind and name from its number. */
function useChannel() {
  const { data } = trpc.messaging.channels.useQuery();
  return (id: number) => data?.find(c => c.id === id);
}

// ── Channels ──────────────────────────────────────────────────────────────────

const HINTS: Record<ChannelKey, string> = {
  telegram: "مجاني. أسرع طريقة لتقارير الإدارة وإشعارات الفواتير.",
  whatsapp: "الإرسال التلقائي محتاج واتساب الرسمي من Meta، وبيتحاسب على الرسالة. من غيره الفاتورة بتفتح في واتساب بتاعك وتدوس إرسال.",
  email: "من إيميل الشركة نفسه (SMTP)، أو من خدمة Resend.",
};

const NEW_SETTINGS = {
  telegram: { botUsername: "", welcome: "أهلًا بيك! هتوصلك رسائلنا هنا. 🌟" },
  whatsapp: { phoneNumberId: "", sendMode: "template" as "template" | "text", template: "", documentTemplate: "", language: "" },
  email: { provider: "smtp" as "smtp" | "resend", host: "", port: 587, user: "", fromName: "", fromEmail: "" },
};

function ChannelWindow({ id: openId, onClose }: { id?: number; onClose: () => void }) {
  const utils = trpc.useUtils();
  const { data: channels = [] } = trpc.messaging.channels.useQuery();
  const [id, setId] = useState(openId);
  const saved = channels.find(c => c.id === id);
  const [channel, setChannel] = useState<ChannelKey>(saved?.channel ?? "telegram");
  const [name, setName] = useState(saved?.name ?? "");
  const [telegram, setTelegram] = useState(saved?.channel === "telegram" ? saved.settings : NEW_SETTINGS.telegram);
  const [whatsapp, setWhatsapp] = useState(saved?.channel === "whatsapp" ? saved.settings : NEW_SETTINGS.whatsapp);
  const [email, setEmail] = useState(saved?.channel === "email" ? saved.settings : NEW_SETTINGS.email);
  const hasSecret = saved?.hasSecret ?? false; const bot = saved?.channel === "telegram" ? saved.settings.botUsername : "";
  const [enabled, setEnabled] = useState(saved?.enabled ?? true);
  const [secret, setSecret] = useState("");
  const check = trpc.messaging.checkChannel.useMutation({ onSuccess: ({ message }) => toast.success(message), onError: failed, onSettled: () => void utils.messaging.channels.invalidate() });
  const save = trpc.messaging.saveChannel.useMutation({ onSuccess: saved => { setId(saved.id); setSecret(""); void utils.messaging.invalidate(); }, onError: failed });
  const secretField = (label: string, hint: ReactNode) => (
    <Field wide label={label} hint={hint}><Input type="password" autoComplete="new-password" dir="ltr" placeholder={hasSecret ? "محفوظ. سيبه فاضي لو مش هتغيره" : ""} value={secret} onChange={e => setSecret(e.target.value)} /></Field>
  );
  /** A test saves first, since it is the saved key that is tested, and stays open to show the result. */
  const submit = (test: boolean) => {
    const rest = { id, name, enabled, secret: secret || undefined };
    save.mutate(channel === "telegram" ? { channel, settings: { ...telegram, botUsername: bot }, ...rest } : channel === "whatsapp" ? { channel, settings: whatsapp, ...rest } : { channel, settings: email, ...rest },
      { onSuccess: saved => { if (test) check.mutate({ id: saved.id }); else { toast.success("تم الحفظ"); onClose(); } } });
  };
  return (
    <FormWindow icon={ICONS[channel]} title={saved?.name ?? "قناة جديدة"} hint={HINTS[channel]} saving={save.isPending} onClose={onClose} onSubmit={() => submit(false)}
      footer={<Button type="button" variant="outline" disabled={save.isPending || check.isPending || (!secret && !hasSecret && channel !== "email")} onClick={e => { if (e.currentTarget.form?.reportValidity()) submit(true); }}>{check.isPending ? "جاري الاختبار..." : "اختبار الاتصال"}</Button>}>
      <FormSection title="القناة">
        <Field label="الاسم"><Input required autoFocus maxLength={150} placeholder={channel === "telegram" ? "مثلًا: بوت تقارير الشركة" : channel === "whatsapp" ? "مثلًا: واتساب المبيعات" : "مثلًا: إيميل الحسابات"} value={name} onChange={e => setName(e.target.value)} /></Field>
        <Field label="النوع"><select className={SELECT} disabled={!!id} value={channel} onChange={e => setChannel(e.target.value as ChannelKey)}>{CHANNELS.map(key => <option key={key} value={key}>{CHANNEL_LABELS[key]}</option>)}</select></Field>
        <label className="col-span-2 flex cursor-pointer items-center gap-3 text-sm"><Switch checked={enabled} onCheckedChange={setEnabled} />{enabled ? "شغالة" : "مقفولة"}</label></FormSection>
      {channel === "telegram" && (
        <FormSection title="البوت">
          <ol className="col-span-2 list-decimal space-y-1 rounded-xl border bg-card p-3 pr-8 text-xs leading-6">
            <li>من تليجرام افتح <b dir="ltr">@BotFather</b> واكتب <b dir="ltr">/newbot</b>، اختار اسم، وانسخ التوكن وحطه تحت.</li>
            <li>دوس «اختبار الاتصال»، فيتحفظ ويظهر اسم البوت ورابطه هنا.</li>
            <li>ابعت الرابط لصاحب الشركة أو العملاء. كل واحد يدوس Start بيتسجل لوحده في «المستلمون».</li>
            <li>لقناة أو مجموعة تليجرام: ضيف البوت مشرف فيها واكتب أي رسالة، وبعدها «تحديث مشتركي تليجرام».</li>
          </ol>
          {secretField("توكن البوت", "بيتحفظ مشفر وما بيظهرش تاني.")}
          <Field label="اسم البوت"><Input readOnly dir="ltr" className="bg-muted/40" placeholder="بيظهر بعد الاختبار" value={bot && `@${bot}`} /></Field>
          <Field label="رابط البوت"><span className="flex gap-1"><Input readOnly dir="ltr" className="bg-muted/40" placeholder="بيظهر بعد الاختبار" value={bot && `https://t.me/${bot}`} /><Button type="button" variant="outline" disabled={!bot} onClick={() => void navigator.clipboard.writeText(`https://t.me/${bot}`).then(() => toast.success("اتنسخ الرابط"), () => toast.error("انسخه يدوي"))}>نسخ</Button></span></Field>
          <Field wide label="رسالة الترحيب (اختياري)" hint="بتتبعت مرة واحدة لأي حد يدوس Start في البوت."><Textarea rows={2} maxLength={1000} value={telegram.welcome} onChange={e => setTelegram({ ...telegram, welcome: e.target.value })} /></Field>
        </FormSection>
      )}
      {channel === "whatsapp" && <>
        <FormSection title="واتساب الرسمي (Cloud API)" hint="من Meta for Developers، ثم WhatsApp، ثم API Setup.">
          <Field label="Phone number ID"><Input required={enabled} dir="ltr" inputMode="numeric" value={whatsapp.phoneNumberId} onChange={e => setWhatsapp({ ...whatsapp, phoneNumberId: e.target.value })} /></Field>
          <Field label="طريقة الإرسال"><select className={SELECT} value={whatsapp.sendMode} onChange={e => setWhatsapp({ ...whatsapp, sendMode: e.target.value as typeof whatsapp.sendMode })}><option value="template">قالب معتمد (لأي حد في أي وقت)</option><option value="text">نص عادي (خلال 24 ساعة من رسالة العميل)</option></select></Field>
          {secretField("Access token", "توكن دائم من System User. بيتحفظ مشفر وما بيظهرش تاني.")}
        </FormSection>
        {whatsapp.sendMode === "template" && (
          <FormSection title="القوالب المعتمدة" hint="كل قالب فيه متغير واحد {{1}} بتتحط مكانه الرسالة.">
            <Field label="قالب الرسائل"><Input required={enabled} dir="ltr" value={whatsapp.template} onChange={e => setWhatsapp({ ...whatsapp, template: e.target.value })} /></Field>
            <Field label="قالب المستندات" hint="للفواتير والملفات. رأسه نوعه «مستند»."><Input dir="ltr" value={whatsapp.documentTemplate} onChange={e => setWhatsapp({ ...whatsapp, documentTemplate: e.target.value })} /></Field>
            <Field label="لغة القالب"><Input dir="ltr" placeholder="ar" value={whatsapp.language} onChange={e => setWhatsapp({ ...whatsapp, language: e.target.value })} /></Field>
          </FormSection>
        )}
      </>}
      {channel === "email" && (
        <FormSection title="الإرسال">
          <Field label="الخدمة"><select className={SELECT} value={email.provider} onChange={e => setEmail({ ...email, provider: e.target.value as typeof email.provider })}><option value="smtp">إيميل الشركة أو Gmail (SMTP)</option><option value="resend">Resend</option></select></Field>
          <Field label="اسم المرسل"><Input placeholder="اسم الشركة" value={email.fromName} onChange={e => setEmail({ ...email, fromName: e.target.value })} /></Field>
          {email.provider === "smtp" && <>
            <Field label="السيرفر"><Input required={enabled} dir="ltr" placeholder="smtp.gmail.com" value={email.host} onChange={e => setEmail({ ...email, host: e.target.value })} /></Field>
            <Field label="المنفذ"><select className={SELECT} value={email.port} onChange={e => setEmail({ ...email, port: Number(e.target.value) })}>{[...new Set([587, 465, 25, email.port])].map(port => <option key={port} value={port}>{port}{port === 465 ? " (SSL)" : port === 587 ? " (TLS)" : ""}</option>)}</select></Field>
            <Field label="اسم المستخدم"><Input dir="ltr" autoComplete="off" placeholder="info@company.com" value={email.user} onChange={e => setEmail({ ...email, user: e.target.value })} /></Field>
          </>}
          <Field label="إيميل المرسل"><Input type="email" required={email.provider === "resend" && enabled} dir="ltr" placeholder={email.user || "info@company.com"} value={email.fromEmail} onChange={e => setEmail({ ...email, fromEmail: e.target.value })} /></Field>
          {secretField(email.provider === "smtp" ? "كلمة المرور" : "API key", email.provider === "smtp" ? "مع Gmail استخدم «كلمة مرور التطبيقات»، مش كلمة مرور الحساب. بتتحفظ مشفرة." : "بيتحفظ مشفر وما بيظهرش تاني.")}
        </FormSection>
      )}
    </FormWindow>
  );
}

function SettingsTab() {
  const utils = trpc.useUtils();
  const { data, error } = trpc.messaging.channels.useQuery();
  const check = trpc.messaging.checkChannel.useMutation({ onSuccess: ({ message }) => toast.success(message), onError: failed, onSettled: () => void utils.messaging.channels.invalidate() });
  const remove = trpc.messaging.removeChannel.useMutation({ onSuccess: () => void utils.messaging.invalidate(), onError: failed });
  const [open, setOpen] = useState<{ id?: number } | null>(null);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2"><Button size="sm" className="h-8 gap-1 text-xs" onClick={() => setOpen({})}><Plus className="h-3 w-3" />إضافة قناة</Button><p className="text-xs text-muted-foreground">ضيف أي عدد: بوت للإدارة وبوت للعملاء مثلًا، وكل واحد له مستلمينه.</p></div>
      <ListTable heads={["الاسم", "النوع", "رابط البوت", "المستلمون", "الحالة", ""]} empty={!data?.length && waiting(data, error, "مفيش قنوات. دوس «إضافة قناة» وابدأ بتليجرام، مجاني.")}>
        {data?.map(c => (
          <tr key={c.id} className="border-t"><td className="p-2 font-semibold">{c.name}</td><td className="p-2">{CHANNEL_LABELS[c.channel]}</td>
            <td className="p-2">{c.channel === "telegram" && c.settings.botUsername && <a className="font-mono text-primary underline" dir="ltr" target="_blank" rel="noreferrer" href={`https://t.me/${c.settings.botUsername}`}>t.me/{c.settings.botUsername}</a>}</td>
            <td className="p-2 font-mono">{c.recipients}</td><td className={`p-2 font-semibold ${c.enabled ? "text-emerald-700" : "text-muted-foreground"}`}>{c.enabled ? "شغالة" : "مقفولة"}</td>
            <td className="whitespace-nowrap p-2"><Act onClick={() => setOpen(c)}>تعديل</Act><Act disabled={check.isPending} onClick={() => check.mutate({ id: c.id })}>{check.isPending && check.variables.id === c.id ? "جاري الاختبار..." : "اختبار الاتصال"}</Act><Act disabled={remove.isPending} onClick={() => { if (window.confirm(`حذف القناة ${c.name}؟ مستلمينها (${c.recipients}) هيتحذفوا معاها.`)) remove.mutate({ id: c.id }); }}>حذف</Act></td></tr>
        ))}
      </ListTable>
      {open && <ChannelWindow id={open.id} onClose={() => setOpen(null)} />}
    </div>
  );
}

// ── Recipients ────────────────────────────────────────────────────────────────

type Recipient = RouterOutputs["messaging"]["recipients"][number];
const KINDS = { person: "شخص", group: "مجموعة", channel: "قناة" };
const ADDRESS: Record<ChannelKey, string> = { telegram: "رقم المحادثة", whatsapp: "رقم الواتساب", email: "الإيميل" };

function RecipientsTab() {
  const utils = trpc.useUtils();
  const { data, error } = trpc.messaging.recipients.useQuery();
  const { data: customers = [] } = trpc.customers.list.useQuery();
  const channelOf = useChannel();
  const [edit, setEdit] = useState<(Omit<Recipient, "id"> & { id?: number }) | null>(null);
  const [search, setSearch] = useState("");
  const done = () => void utils.messaging.invalidate();
  const save = trpc.messaging.saveRecipient.useMutation({ onSuccess: () => { toast.success("تم الحفظ"); done(); setEdit(null); }, onError: failed });
  const remove = trpc.messaging.deleteRecipient.useMutation({ onSuccess: done, onError: failed });
  const refresh = trpc.messaging.refreshSubscribers.useMutation({ onSuccess: ({ added }) => { toast.success(added ? `اتضاف ${added} مشترك جديد` : "مفيش مشتركين جداد"); done(); }, onError: failed });
  const test = trpc.messaging.testRecipient.useMutation({ onSuccess: r => { if (r.status === "sent") toast.success("التجربة اتبعتت"); else toast.error(r.error ?? "هنحاول تاني كمان شوية"); done(); }, onError: failed });
  const shown = data?.filter(r => `${r.name} ${r.customer ?? ""} ${r.address}`.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" className="h-8 gap-1 text-xs" onClick={() => setEdit({ channelId: 0, channel: "telegram", address: "", name: "", kind: "person", customerId: null, customer: null, isInternal: true, isActive: true })}><Plus className="h-3 w-3" />مستلم جديد</Button>
        <Button size="sm" variant="outline" className="h-8 text-xs" disabled={refresh.isPending} onClick={() => refresh.mutate()}>{refresh.isPending ? "جاري التحديث..." : "تحديث مشتركي تليجرام"}</Button>
        <Input className="h-8 w-56 text-xs" aria-label="بحث في المستلمين" placeholder="بحث بالاسم أو الرقم" value={search} onChange={e => setSearch(e.target.value)} />
        <p className="text-xs text-muted-foreground">أي حد يدوس Start في البوت بيظهر هنا لوحده. واللي يبعت ⁦/stop⁩ بيتوقف.</p>
      </div>
      <ListTable heads={["الاسم", "القناة", "العنوان", "العميل", "من الإدارة", "الحالة", ""]} empty={!shown?.length && waiting(data, error, "مفيش مستلمين")}>
        {shown?.map(r => (
          <tr key={r.id} className="border-t"><td className="p-2 font-semibold">{r.name}{r.kind !== "person" && ` (${KINDS[r.kind]})`}</td><td className="p-2">{channelOf(r.channelId)?.name}</td><td className="p-2 text-right font-mono"><span dir="ltr">{r.address}</span></td><td className="p-2">{r.customer}</td><td className="p-2">{r.isInternal && "✓"}</td>
            <td className={`p-2 font-semibold ${r.isActive ? "text-emerald-700" : "text-muted-foreground"}`}>{r.isActive ? "شغال" : "موقوف"}</td>
            <td className="whitespace-nowrap p-2"><Act onClick={() => setEdit(r)}>تعديل</Act><Act disabled={test.isPending || !r.isActive} onClick={() => test.mutate({ id: r.id })}>رسالة تجربة</Act><Act disabled={remove.isPending} onClick={() => { if (window.confirm(`حذف ${r.name} من المستلمين؟`)) remove.mutate({ id: r.id }); }}>حذف</Act></td></tr>
        ))}
      </ListTable>
      {edit && (
        <FormWindow icon={UserRound} title={edit.id ? edit.name : "مستلم جديد"} saving={save.isPending} onClose={() => setEdit(null)} onSubmit={() => save.mutate(edit)}>
          <FormSection title="المستلم">
            <Field label="القناة"><ChannelSelect disabled={!!edit.id} value={edit.channelId} onChange={c => setEdit({ ...edit, channelId: c.id, channel: c.channel })} /></Field>
            <Field label={ADDRESS[edit.channel]} hint={edit.channel === "telegram" ? "بيتملى لوحده لما الشخص يدوس Start في البوت." : undefined}><Input required dir="ltr" value={edit.address} onChange={e => setEdit({ ...edit, address: e.target.value })} /></Field>
            <Field label="الاسم"><Input required maxLength={150} value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label="العميل (اختياري)" hint="عشان الحملات حسب مجموعات العملاء، وإرسال فواتيره على تليجرام."><select className={SELECT} value={edit.customerId ?? ""} onChange={e => setEdit({ ...edit, customerId: Number(e.target.value) || null })}><option value="">مش مربوط بعميل</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
            <Check label="من الإدارة: بتوصله التقارير وتجارب الحملات، ومش الحملات نفسها" checked={edit.isInternal} onChange={isInternal => setEdit({ ...edit, isInternal })} />
            <Check label="شغال (شيل العلامة لو مش عايز رسائل)" checked={edit.isActive} onChange={isActive => setEdit({ ...edit, isActive })} />
          </FormSection>
        </FormWindow>
      )}
    </div>
  );
}

// ── Scheduled reports ─────────────────────────────────────────────────────────

type Report = RouterOutputs["messaging"]["reports"][number];
type ReportSettings = Report["settings"];
const REPORTS: Record<ReportSettings["kind"], string> = { sales: "المبيعات والربح لكل فرع", products: "الأصناف المباعة", alerts: "التنبيهات: الناقص والمستحق والصلاحية", invoice: "إشعار مع كل فاتورة مبيعات" };
const PERIODS: Record<ReportSettings["period"], string> = { yesterday: "امبارح", today: "النهارده لحد وقت الإرسال", last_7: "آخر 7 أيام", last_30: "آخر 30 يوم", this_month: "الشهر الحالي", last_month: "الشهر اللي فات" };
const WEEKDAYS = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const EVERY = [15, 30, 60, 120, 180, 240, 360];
const span = (minutes: number) => (minutes < 60 ? `${minutes} دقيقة` : minutes === 60 ? "ساعة" : minutes === 120 ? "ساعتين" : `${minutes / 60} ساعات`);
const clock = (hour: number, minute = 0) => `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "ص" : "م"}`;
const when = (s: ReportSettings) => s.kind === "invoice" ? "مع كل فاتورة" : s.every === "minutes" ? `كل ${span(s.minutes)} من ${clock(s.fromHour)} لـ${clock(s.toHour, 59)}`
  : `${s.every === "day" ? "كل يوم" : s.every === "week" ? `كل ${WEEKDAYS[s.weekday]}` : `يوم ${s.monthDay} من كل شهر`} ${clock(s.hour, s.minute)}`;
const NEW_REPORT: ReportSettings = { kind: "sales", channelId: 0, recipients: [], period: "yesterday", branches: [], profit: true, returns: false, excel: false, note: "", every: "day", minutes: 60, fromHour: 8, toHour: 23, hour: 8, minute: 0, weekday: 0, monthDay: 1 };

function ReportWindow({ report, onClose }: { report: { id?: number; name: string; isActive: boolean; settings: ReportSettings }; onClose: () => void }) {
  const utils = trpc.useUtils();
  const { data: recipients = [] } = trpc.messaging.recipients.useQuery();
  const { data: branches = [] } = trpc.warehouses.list.useQuery();
  const [form, setForm] = useState(report);
  const s = form.settings;
  const set = (values: Partial<ReportSettings>) => setForm({ ...form, settings: { ...s, ...values } });
  const save = trpc.messaging.saveReport.useMutation({ onSuccess: () => { toast.success("تم حفظ التقرير"); void utils.messaging.invalidate(); onClose(); }, onError: failed });
  const preview = trpc.messaging.previewReport.useMutation({ onError: failed });
  const name = form.name.trim() || REPORTS[s.kind];
  const hours = (value: number, onChange: (hour: number) => void) => <select className={SELECT} value={value} onChange={e => onChange(Number(e.target.value))}>{Array.from({ length: 24 }, (_, hour) => <option key={hour} value={hour}>{clock(hour)}</option>)}</select>;
  return (
    <FormWindow icon={BarChart3} title={report.id ? report.name : "تقرير مجدول جديد"} hint="بيتعمل بصلاحيات وفروع آخر واحد حفظه." saving={save.isPending} onClose={onClose} onSubmit={() => save.mutate({ ...form, name })}
      footer={s.kind !== "invoice" && <Button type="button" variant="outline" disabled={preview.isPending} onClick={() => { if (s.channelId && s.recipients.length) preview.mutate({ name, settings: s }); else toast.error("اختار القناة والمستلمين"); }}>{preview.isPending ? "جاري التجهيز..." : "معاينة"}</Button>}>
      <FormSection title="التقرير">
        <Field label="النوع"><select className={SELECT} value={s.kind} onChange={e => set({ kind: e.target.value as ReportSettings["kind"] })}>{Object.entries(REPORTS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
        <Field label="الاسم"><Input maxLength={150} placeholder={REPORTS[s.kind]} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></Field>
        {(s.kind === "sales" || s.kind === "products") && <Field label="الفترة"><select className={SELECT} value={s.period} onChange={e => set({ period: e.target.value as ReportSettings["period"] })}>{Object.entries(PERIODS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></Field>}
        <ListPicker label="الفروع" empty="كل الفروع" options={branches} value={s.branches} onChange={value => set({ branches: value })} />
        {s.kind === "sales" && <Check label="مع الربح والهامش" checked={s.profit} onChange={profit => set({ profit })} />}
        {s.kind === "invoice" ? <Check label="والمرتجعات كمان" checked={s.returns} onChange={returns => set({ returns })} /> : <Check label="مع ملف Excel" checked={s.excel} onChange={excel => set({ excel })} />}
      </FormSection>
      <FormSection title="يوصل لمين">
        <Field label="القناة"><ChannelSelect value={s.channelId} onChange={c => set({ channelId: c.id, recipients: [] })} /></Field>
        <ListPicker label="المستلمون" empty="اختار المستلمين" options={recipients.filter(r => r.channelId === s.channelId && (r.isActive || s.recipients.includes(r.id)))} value={s.recipients} onChange={value => set({ recipients: value })} />
        {s.kind !== "invoice" && <Field wide label="ملاحظة في أول الرسالة (اختياري)"><Input maxLength={500} value={s.note} onChange={e => set({ note: e.target.value })} /></Field>}
      </FormSection>
      <FormSection title="الميعاد" hint={s.kind === "invoice" ? "بيوصل أول ما الفاتورة تتحفظ. المسودات ما بتتبعتش." : "لو الجهاز كان مقفول وقت الإرسال، بيتبعت أول ما يفتح في نفس اليوم."}>
        {s.kind !== "invoice" && <>
          <Field label="التكرار"><select className={SELECT} value={s.every} onChange={e => set({ every: e.target.value as ReportSettings["every"] })}><option value="day">كل يوم</option><option value="week">كل أسبوع</option><option value="month">كل شهر</option><option value="minutes">على مدار اليوم</option></select></Field>
          {s.every === "minutes" ? <>
            <Field label="كل"><select className={SELECT} value={s.minutes} onChange={e => set({ minutes: Number(e.target.value) })}>{EVERY.map(minutes => <option key={minutes} value={minutes}>{span(minutes)}</option>)}</select></Field>
            <Field label="من الساعة">{hours(s.fromHour, fromHour => set({ fromHour }))}</Field><Field label="لحد آخر الساعة">{hours(s.toHour, toHour => set({ toHour }))}</Field>
          </> : <Field label="الساعة"><Input type="time" required value={`${String(s.hour).padStart(2, "0")}:${String(s.minute).padStart(2, "0")}`} onChange={e => { const [hour, minute] = e.target.value.split(":").map(Number); if (e.target.value) set({ hour, minute }); }} /></Field>}
          {s.every === "week" && <Field label="اليوم"><select className={SELECT} value={s.weekday} onChange={e => set({ weekday: Number(e.target.value) })}>{WEEKDAYS.map((day, i) => <option key={day} value={i}>{day}</option>)}</select></Field>}
          {s.every === "month" && <Field label="يوم الشهر"><select className={SELECT} value={s.monthDay} onChange={e => set({ monthDay: Number(e.target.value) })}>{Array.from({ length: 28 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></Field>}
        </>}
        <label className="col-span-2 flex cursor-pointer items-center gap-3 text-sm"><Switch checked={form.isActive} onCheckedChange={isActive => setForm({ ...form, isActive })} />{form.isActive ? "الإرسال التلقائي شغال" : "الإرسال التلقائي موقوف"}</label>
      </FormSection>
      {preview.data && (
        <Dialog open onOpenChange={open => { if (!open) preview.reset(); }}>
          <DialogContent dir="rtl" className="max-h-[80vh] max-w-lg overflow-y-auto rounded-2xl bg-card p-6">
            <DialogHeader className="text-right"><DialogTitle className="text-base">الرسالة هتوصل كده</DialogTitle></DialogHeader>
            <p className="whitespace-pre-wrap rounded-2xl border bg-muted/30 p-4 text-sm leading-7">{preview.data.body}</p>
            {preview.data.file && <p className="text-xs text-muted-foreground">ومعاها ملف: {preview.data.file}</p>}
          </DialogContent>
        </Dialog>
      )}
    </FormWindow>
  );
}

function ReportsTab() {
  const utils = trpc.useUtils();
  const { data, error } = trpc.messaging.reports.useQuery();
  const channelOf = useChannel();
  const [edit, setEdit] = useState<Parameters<typeof ReportWindow>[0]["report"] | null>(null);
  const done = () => void utils.messaging.invalidate();
  const send = trpc.messaging.sendReport.useMutation({ onSuccess: ({ count }) => { toast.success(`بيتبعت لـ${count}. النتيجة في السجل.`); done(); }, onError: failed });
  const remove = trpc.messaging.deleteReport.useMutation({ onSuccess: done, onError: failed });
  return (
    <div className="space-y-3">
      <Button size="sm" className="h-8 gap-1 text-xs" onClick={() => setEdit({ name: "", isActive: true, settings: NEW_REPORT })}><Plus className="h-3 w-3" />تقرير مجدول</Button>
      <ListTable heads={["التقرير", "النوع", "الميعاد", "القناة", "آخر إرسال", "الحالة", ""]} empty={!data?.length && waiting(data, error, "مفيش تقارير مجدولة. مثال: مبيعات امبارح لكل فرع على تليجرام كل يوم الساعة 8")}>
        {data?.map(r => (
          <tr key={r.id} className="border-t"><td className="p-2 font-semibold">{r.name}<div className="font-normal text-muted-foreground">بصلاحيات {r.owner ?? "مستخدم محذوف"}</div></td><td className="p-2">{REPORTS[r.settings.kind]}</td><td className="p-2">{when(r.settings)}</td><td className="p-2">{channelOf(r.settings.channelId)?.name} ({r.settings.recipients.length})</td>
            <td className="p-2">{r.lastSentAt ?? "لسه"}{r.error && <div className="max-w-60 text-destructive">{r.error}</div>}</td><td className={`p-2 font-semibold ${r.isActive ? "text-emerald-700" : "text-muted-foreground"}`}>{r.isActive ? "شغال" : "موقوف"}</td>
            <td className="whitespace-nowrap p-2"><Act onClick={() => setEdit(r)}>تعديل</Act>{r.settings.kind !== "invoice" && <Act disabled={send.isPending} onClick={() => send.mutate({ id: r.id })}>إرسال الآن</Act>}<Act disabled={remove.isPending} onClick={() => { if (window.confirm(`حذف التقرير ${r.name}؟`)) remove.mutate({ id: r.id }); }}>حذف</Act></td></tr>
        ))}
      </ListTable>
      {edit && <ReportWindow report={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

// ── Campaigns ─────────────────────────────────────────────────────────────────

type Campaign = RouterOutputs["messaging"]["campaigns"][number];
type CampaignForm = { id?: number; name: string; settings: Campaign["settings"] };
const TARGETS: Record<Campaign["settings"]["target"], string> = { all: "كل العملاء والمشتركين", groups: "مجموعات عملاء", customers: "عملاء مختارين", recipients: "مستلمين مختارين" };

function CampaignWindow({ campaign, onClose }: { campaign: CampaignForm; onClose: () => void }) {
  const utils = trpc.useUtils();
  const { data: recipients = [] } = trpc.messaging.recipients.useQuery();
  const { data: customers = [] } = trpc.customers.list.useQuery();
  const { data: groups = [] } = trpc.customerGroups.list.useQuery();
  const [form, setForm] = useState(campaign);
  const s = form.settings; const kind = useChannel()(s.channelId)?.channel;
  const set = (values: Partial<Campaign["settings"]>) => setForm({ ...form, settings: { ...s, ...values } });
  const save = trpc.messaging.saveCampaign.useMutation({ onSuccess: () => { toast.success("تم حفظ الحملة. لسه ما اتبعتتش."); void utils.messaging.invalidate(); onClose(); }, onError: failed });
  return (
    <FormWindow icon={Megaphone} title={campaign.id ? campaign.name : "حملة جديدة"} hint="الحفظ ما بيبعتش. الإرسال من القائمة بعد ما تشوف العدد." saving={save.isPending} onClose={onClose} onSubmit={() => save.mutate(form)}>
      <FormSection title="لمين">
        <Field label="اسم الحملة"><Input required maxLength={150} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label="القناة"><ChannelSelect value={s.channelId} onChange={c => set({ channelId: c.id, recipients: [] })} /></Field>
        <Field label="المستهدفون"><select className={SELECT} value={s.target} onChange={e => set({ target: e.target.value as typeof s.target })}>{Object.entries(TARGETS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
        {s.target === "groups" && <ListPicker label="المجموعات" empty="اختار المجموعات" options={groups} value={s.groups} onChange={value => set({ groups: value })} />}
        {s.target === "customers" && <ListPicker label="العملاء" empty="اختار العملاء" options={customers} value={s.customers} onChange={value => set({ customers: value })} />}
        {s.target === "recipients" && <ListPicker label="المستلمون" empty="اختار المستلمين" options={recipients.filter(r => r.channelId === s.channelId && r.isActive)} value={s.recipients} onChange={value => set({ recipients: value })} />}
      </FormSection>
      <FormSection title="الرسالة">
        {kind === "email" && <Field wide label="عنوان الإيميل"><Input maxLength={200} placeholder={form.name} value={s.subject} onChange={e => set({ subject: e.target.value })} /></Field>}
        <Field wide label="النص" hint="{name} بيتبدل باسم العميل."><Textarea required rows={6} maxLength={3500} placeholder={"أهلاً {name}، خصم 10% لحد يوم الخميس."} value={s.body} onChange={e => set({ body: e.target.value })} /></Field>
      </FormSection>
    </FormWindow>
  );
}

function LaunchWindow({ campaign, onClose }: { campaign: Campaign; onClose: () => void }) {
  const utils = trpc.useUtils();
  const { data, error } = trpc.messaging.audience.useQuery({ id: campaign.id }, { staleTime: 0, gcTime: 0 });
  const channel = useChannel()(campaign.settings.channelId);
  const launch = trpc.messaging.launchCampaign.useMutation({
    onSuccess: ({ count }, { test }) => { toast.success(test ? `التجربة رايحة لـ${count} من الإدارة` : `الحملة بدأت لـ${count}`); void utils.messaging.invalidate(); if (!test) onClose(); }, onError: failed,
  });
  return (
    <FormWindow icon={Megaphone} title={`إرسال ${campaign.name}`} hint={`على ${channel?.name ?? "قناة محذوفة"}. بعد الإرسال ما ينفعش ترجع في اللي وصل.`} saving={launch.isPending} disabled={!data?.count} submitLabel={`إرسال لـ${data?.count ?? "..."}`} onClose={onClose} onSubmit={() => launch.mutate({ id: campaign.id, test: false })}
      footer={<Button type="button" variant="outline" disabled={launch.isPending} onClick={() => launch.mutate({ id: campaign.id, test: true })}>تجربة للإدارة الأول</Button>}>
      <FormSection title={TARGETS[campaign.settings.target]}>
        <p className="col-span-2 text-sm">{error?.message ?? (!data ? "جاري الحساب..." : !data.count ? "مفيش حد هتوصله. اتأكد إن العملاء ليهم رقم أو إيميل للقناة دي." : `هتوصل لـ${data.count}: ${data.names.join("، ")}${data.count > data.names.length ? " وغيرهم" : ""}`)}</p>
      </FormSection>
      <FormSection title="الرسالة"><p className="col-span-2 whitespace-pre-wrap text-sm leading-7">{campaign.settings.body.replaceAll("{name}", () => data?.names[0] ?? "{name}")}</p></FormSection>
    </FormWindow>
  );
}

function CampaignsTab() {
  const utils = trpc.useUtils();
  const { data, error } = trpc.messaging.campaigns.useQuery(undefined, { refetchInterval: query => (query.state.data?.some(c => c.waiting) ? 5000 : false) });
  const channelOf = useChannel();
  const [edit, setEdit] = useState<CampaignForm | null>(null);
  const [launch, setLaunch] = useState<Campaign | null>(null);
  const done = () => void utils.messaging.invalidate();
  const cancel = trpc.messaging.cancelCampaign.useMutation({ onSuccess: ({ count }) => { toast.success(`اتوقفت قبل ${count} رسالة`); done(); }, onError: failed });
  const remove = trpc.messaging.deleteCampaign.useMutation({ onSuccess: done, onError: failed });
  return (
    <div className="space-y-3">
      <Button size="sm" className="h-8 gap-1 text-xs" onClick={() => setEdit({ name: "", settings: { channelId: 0, target: "all", groups: [], customers: [], recipients: [], subject: "", body: "" } })}><Plus className="h-3 w-3" />حملة جديدة</Button>
      <ListTable heads={["الحملة", "القناة", "المستهدفون", "الميعاد", "اتبعتت", "فشلت", "مستنية", ""]} empty={!data?.length && waiting(data, error, "مفيش حملات")}>
        {data?.map(c => (
          <tr key={c.id} className="border-t"><td className="p-2 font-semibold">{c.name}</td><td className="p-2">{channelOf(c.settings.channelId)?.name ?? "محذوفة"}</td><td className="p-2">{TARGETS[c.settings.target]}</td><td className="p-2">{c.sentAt ?? "مسودة"}</td>
            <td className="p-2 font-mono text-emerald-700">{c.sentAt && c.sent}</td><td className="p-2 font-mono text-destructive">{c.sentAt && c.failed}</td><td className="p-2 font-mono">{c.sentAt && c.waiting}</td>
            <td className="whitespace-nowrap p-2">
              {!c.sentAt && <><Act onClick={() => setLaunch(c)}>إرسال</Act><Act onClick={() => setEdit(c)}>تعديل</Act><Act disabled={remove.isPending} onClick={() => { if (window.confirm(`حذف الحملة ${c.name}؟`)) remove.mutate({ id: c.id }); }}>حذف</Act></>}
              {c.waiting > 0 && <Act disabled={cancel.isPending} onClick={() => cancel.mutate({ id: c.id })}>إيقاف</Act>}
              {c.sentAt && <Act onClick={() => setEdit({ name: `${c.name} (نسخة)`, settings: c.settings })}>نسخة</Act>}
            </td></tr>
        ))}
      </ListTable>
      {edit && <CampaignWindow campaign={edit} onClose={() => setEdit(null)} />}
      {launch && <LaunchWindow campaign={launch} onClose={() => setLaunch(null)} />}
    </div>
  );
}

// ── Saved messages ────────────────────────────────────────────────────────────

function TemplatesTab() {
  const utils = trpc.useUtils();
  const { data, error } = trpc.messaging.templates.useQuery();
  const [edited, setEdited] = useState<Partial<Record<NonNullable<typeof data>[number]["key"], string>>>({});
  const save = trpc.messaging.saveTemplates.useMutation({ onSuccess: async () => { toast.success("تم حفظ النصوص"); await utils.messaging.invalidate(); setEdited({}); }, onError: failed });
  if (!data) return <p className="text-sm text-muted-foreground">{error?.message ?? "جاري التحميل..."}</p>;
  return (
    <form className="space-y-4" onSubmit={e => { e.preventDefault(); save.mutate(edited); }}>
      <FormSection title="نص الرسالة مع كل مستند" hint="بيظهر جاهز لما تدوس «إرسال» في الفاتورة، وتقدر تعدله قبل الإرسال. الكلمات اللي بتتبدل: {customer} العميل، {document} نوع المستند، {number} رقمه، {amount} المبلغ، {currency} العملة، {company} الشركة، {portal} رابط العميل في البوابة لو له رابط.">
        {data.map(t => (
          <div key={t.key} className="space-y-1">
            <Field label={t.label}><Textarea required rows={5} maxLength={2000} value={edited[t.key] ?? t.text} onChange={e => setEdited({ ...edited, [t.key]: e.target.value })} /></Field>
            {(edited[t.key] ?? t.text) !== t.standard && <button type="button" className="text-xs text-primary underline" onClick={() => setEdited({ ...edited, [t.key]: t.standard })}>رجّع النص الأصلي</button>}
          </div>
        ))}
      </FormSection>
      <Button type="submit" disabled={!Object.keys(edited).length || save.isPending}>{save.isPending ? "جاري الحفظ..." : "حفظ"}</Button>
    </form>
  );
}

// ── Log ───────────────────────────────────────────────────────────────────────

const ORIGINS = { document: "فواتير ومستندات", report: "تقارير مجدولة", campaign: "حملات", test: "تجارب" };
function LogTab() {
  const [filter, setFilter] = useState<{ channel?: ChannelKey; origin?: keyof typeof ORIGINS; status?: "sent" | "failed" | "queued" | "opened"; search: string }>({ search: "" });
  const { data, error } = trpc.messaging.log.useQuery(filter, { staleTime: 0, refetchInterval: 15_000, placeholderData: previous => previous });
  const [show, setShow] = useState<NonNullable<typeof data>[number] | null>(null);
  const pick = (key: "channel" | "origin" | "status", all: string, options: Record<string, string>) => (
    <select aria-label={all} className="h-8 rounded-md border border-input bg-background px-2 text-xs" value={filter[key] ?? ""} onChange={e => setFilter({ ...filter, [key]: e.target.value || undefined })}><option value="">{all}</option>{Object.entries(options).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {pick("channel", "كل القنوات", CHANNEL_LABELS)}{pick("origin", "كل المصادر", ORIGINS)}{pick("status", "كل الحالات", { sent: STATUS.sent[0], failed: STATUS.failed[0], queued: STATUS.queued[0], opened: STATUS.opened[0] })}
        <Input className="h-8 w-56 text-xs" aria-label="بحث في السجل" placeholder="بحث بالاسم أو الرقم" value={filter.search} onChange={e => setFilter({ ...filter, search: e.target.value })} />
        <p className="text-xs text-muted-foreground">آخر 200 رسالة.</p>
      </div>
      <ListTable heads={["الوقت", "المصدر", "القناة", "المستلم", "الحالة", "المستخدم", ""]} empty={!data?.length && waiting(data, error, "مفيش رسائل")}>
        {data?.map(m => (
          <tr key={m.id} className="border-t"><td className="whitespace-nowrap p-2 font-mono">{m.at}</td><td className="p-2">{ORIGINS[m.docType as keyof typeof ORIGINS] ?? "مستند"}{m.docNumber && `: ${m.docNumber}`}</td><td className="p-2">{m.channelName ?? CHANNEL_LABELS[m.channel] ?? m.channel}</td><td className="p-2">{m.name} <span className="font-mono text-muted-foreground" dir="ltr">{m.contact}</span></td>
            <td className="p-2"><span className={`font-semibold ${STATUS[m.status]?.[1] ?? ""}`}>{STATUS[m.status]?.[0] ?? m.status}</span>{m.error && <div className="max-w-64 text-muted-foreground">{m.error}</div>}</td><td className="p-2">{m.user}</td><td className="p-2"><Act onClick={() => setShow(m)}>الرسالة</Act></td></tr>
        ))}
      </ListTable>
      {show && (
        <Dialog open onOpenChange={open => { if (!open) setShow(null); }}>
          <DialogContent dir="rtl" className="max-h-[80vh] max-w-lg overflow-y-auto rounded-2xl bg-card p-6"><DialogHeader className="text-right"><DialogTitle className="text-base">{show.name || show.contact}، {show.at}</DialogTitle></DialogHeader>
            <p className="whitespace-pre-wrap rounded-2xl border bg-muted/30 p-4 text-sm leading-7">{show.body}</p>{show.file && <p className="text-xs text-muted-foreground">الملف: {show.file}</p>}</DialogContent>
        </Dialog>
      )}
    </div>
  );
}

const TABS = { reports: ["التقارير المجدولة", ReportsTab], campaigns: ["الحملات", CampaignsTab], recipients: ["المستلمون", RecipientsTab], templates: ["نصوص الرسائل", TemplatesTab], log: ["سجل الرسائل", LogTab], settings: ["الإعدادات", SettingsTab] } as const;
export default function MessagingPage() {
  const { data: channels } = trpc.messaging.channels.useQuery();
  const [picked, setTab] = useState<keyof typeof TABS>();
  // Nothing works without a channel, so it starts there until one is added.
  const tab = picked ?? (channels && !channels.length ? "settings" : "reports"); const Tab = TABS[tab][1];
  return (
    <div className="p-4" dir="rtl">
      <div className="mx-auto w-full max-w-6xl rounded-2xl border border-border bg-card shadow-lg">
        <div className="border-b px-6 py-4"><FormTitle icon={MessagesSquare} title={<h2 className="text-xl font-semibold leading-none">مركز الرسائل</h2>} hint="التقارير للإدارة، والفواتير والعروض للعملاء، على تليجرام وواتساب والإيميل." /></div>
        <div className="space-y-4 px-6 py-5">
          <div role="tablist" className="flex flex-wrap gap-1">{(Object.keys(TABS) as Array<keyof typeof TABS>).map(key => <Button key={key} type="button" role="tab" aria-selected={tab === key} size="sm" variant={tab === key ? "default" : "outline"} className="h-8 text-xs" onClick={() => setTab(key)}>{TABS[key][0]}</Button>)}</div>
          <Tab />
        </div>
      </div>
    </div>
  );
}
