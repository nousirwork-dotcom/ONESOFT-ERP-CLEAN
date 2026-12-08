import { Fragment, useMemo, useState, type ReactNode } from "react";
import { Shield, User } from "lucide-react";
import { toast } from "sonner";
import type { inferRouterOutputs } from "@trpc/server";
import { Button } from "@/core/ui/button";
import { Input } from "@/core/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/core/ui/tabs";
import { DesktopWorkWindow } from "@/components/work-window";
import { trpc } from "@/shared/lib/trpc";
import type { AppRouter } from "../../../../../server-app/src/routers/index";

type Outputs = inferRouterOutputs<AppRouter>["permissions"];
type Catalog = Outputs["catalog"];
type Target = Outputs["targets"][number];
type Rights = Catalog["templates"][number]["rights"];
type Right = Catalog["rights"][number];
type ScreenKey = keyof Rights["screens"];

const LABELS: Record<Right, string> = { view: "عرض", add: "إضافة", edit: "تعديل", delete: "حذف", print: "طباعة", post: "اعتماد وترحيل", unpost: "فك الترحيل" };
const EMPTY: Rights = { screens: {}, actions: [], approval: [], approvalFrom: 0, maxLineDiscount: 0, maxDocDiscount: 0, tiers: [], branches: [], books: [], hidden: [], off: [] };
const toggle = <T,>(list: readonly T[], value: T) => list.includes(value) ? list.filter(item => item !== value) : [...list, value];

const Check = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) => (
  <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-muted/50">
    <input type="checkbox" checked={checked} onChange={onChange} />{label}
  </label>
);
const Hint = ({ children }: { children: ReactNode }) => <p className="text-xs leading-relaxed text-muted-foreground">{children}</p>;

/** Opened by this set, or by the user's groups or role and not taken away. */
const isOpen = (rights: Rights, inherited: Rights["screens"], key: ScreenKey) => !rights.off.includes(key) && !!(rights.screens[key]?.length || inherited[key]?.length);

/** The programs and their screens: an open one shows in the other tabs, a closed one disappears from the user's menus. */
function AppsTab({ catalog, rights, change, inherited, stored, personal }: { catalog: Catalog; rights: Rights; change: (rights: Rights) => void; inherited: Rights["screens"]; stored: Rights; personal: boolean }) {
  const set = (keys: ScreenKey[], open: boolean) => {
    const screens = { ...rights.screens };
    for (const key of keys) {
      if (!open) delete screens[key];
      // Closed by mistake and opened again: the saved rights come back.
      else if (!screens[key]?.length && !inherited[key]?.length) screens[key] = stored.screens[key]?.length ? stored.screens[key] : ["view"];
    }
    const off = rights.off.filter(key => !keys.includes(key));
    change({ ...rights, screens, off: open || !personal ? off : [...off, ...keys] });
  };
  return (
    <div className="space-y-3">
      <Hint>
        علّم على التطبيق أو الشاشة اللي تظهر. المعلَّم يفتح في باقي التبويبات، ومن تبويب «الشاشات» تحدد الإضافة والتعديل والباقي. اللي من غير علامة <b>يختفي من القوائم</b> وما يتفتحش
        {personal ? "، حتى لو مجموعته بتفتحه." : " لأعضاء المجموعة، إلا لو مجموعة تانية ليهم بتفتحه."}
      </Hint>
      <div className="grid grid-cols-2 items-start gap-3 lg:grid-cols-3">
        {[...new Set(catalog.screens.map(s => s.section))].map(section => {
          const screens = catalog.screens.filter(s => s.section === section);
          const keys = screens.map(s => s.key as ScreenKey);
          const open = keys.filter(key => isOpen(rights, inherited, key));
          return (
            <section key={section} className={`rounded-xl border p-2 ${open.length ? "border-primary/40" : "bg-muted/30"}`}>
              <label className="flex cursor-pointer items-center gap-2 px-2 py-1.5 text-sm font-semibold">
                <input type="checkbox" checked={open.length > 0} ref={box => { if (box) box.indeterminate = open.length > 0 && open.length < keys.length; }} onChange={() => set(keys, !open.length)} />
                {section}
                {keys.length > 1 && <span className="mr-auto text-[11px] font-normal text-muted-foreground">{open.length} من {keys.length}</span>}
              </label>
              {screens.length > 1 && screens.map(s => <Check key={s.key} label={s.label} checked={open.includes(s.key as ScreenKey)} onChange={() => set([s.key as ScreenKey], !open.includes(s.key as ScreenKey))} />)}
            </section>
          );
        })}
      </div>
    </div>
  );
}

const NoApps = () => <p className="rounded-xl border p-6 text-center text-xs text-muted-foreground">علّم الأول على التطبيقات اللي تظهر من تبويب «التطبيقات».</p>;

/** Screens down, rights across; the first box of a row gives them all. What the groups or role give shows ticked and locked. */
function ScreensTab({ catalog, rights, change, inherited }: { catalog: Catalog; rights: Rights; change: (rights: Rights) => void; inherited: Rights["screens"] }) {
  const set = (key: ScreenKey, next: Right[]) => {
    const screens = { ...rights.screens, [key]: next };
    if (!next.length) delete screens[key];
    change({ ...rights, screens });
  };
  const all = () => change({ ...rights, screens: { ...rights.screens, ...Object.fromEntries(catalog.screens.map(s => [s.key, s.rights])) } as Rights["screens"] });
  if (!catalog.screens.length) return <NoApps />;
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Button variant="outline" className="h-7 text-xs" onClick={all}>تحديد الكل</Button>
        <Button variant="outline" className="h-7 text-xs" onClick={() => change({ ...rights, screens: {} })}>إلغاء الكل</Button>
      </div>
      <table className="w-full text-xs">
        <thead className="sticky top-0 z-10 bg-card">
          <tr className="border-b">
            <th className="py-2 text-right">الشاشة</th>
            <th className="w-20 text-center">حقوق كاملة</th>
            {catalog.rights.map(right => <th key={right} className="w-[72px] text-center">{LABELS[right]}</th>)}
          </tr>
        </thead>
        <tbody>
          {catalog.screens.map((screen, index) => {
            const key = screen.key as ScreenKey;
            const mine = rights.screens[key] ?? [];
            const given = inherited[key] ?? [];
            const full = screen.rights.every(right => mine.includes(right) || given.includes(right));
            return (
              <Fragment key={key}>
                {screen.section !== catalog.screens[index - 1]?.section && (
                  <tr className="bg-muted/40"><td colSpan={catalog.rights.length + 2} className="px-2 py-1.5 font-bold text-primary">{screen.section}</td></tr>
                )}
                <tr className="border-b border-border/40 hover:bg-muted/20">
                  <td className="px-3 py-1.5">{screen.label}</td>
                  <td className="text-center"><input type="checkbox" aria-label={`${screen.label}: حقوق كاملة`} checked={full} disabled={screen.rights.every(right => given.includes(right))} onChange={() => set(key, full ? [] : [...screen.rights])} /></td>
                  {catalog.rights.map(right => (
                    <td key={right} className="text-center">
                      {screen.rights.includes(right) && <input type="checkbox" aria-label={`${screen.label}: ${LABELS[right]}`} checked={mine.includes(right) || given.includes(right)}
                        disabled={given.includes(right)} title={given.includes(right) ? "من مجموعته أو دوره" : undefined}
                        onChange={() => {
                          const next = toggle(mine, right);
                          // Nothing can be done in a screen that cannot be seen.
                          set(key, right === "view" ? (next.includes("view") ? next : []) : next.includes("view") || !next.length ? next : ["view", ...next]);
                        }} />}
                    </td>
                  ))}
                </tr>
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ScopeTab({ rights, change }: { rights: Rights; change: (rights: Rights) => void }) {
  const { data: branches = [] } = trpc.warehouses.list.useQuery();
  const { data: books = [] } = trpc.documentJournals.list.useQuery();
  const [search, setSearch] = useState("");
  const shown = books.filter(b => `${b.code} ${b.name}`.includes(search.trim()));
  const ofBranches = books.filter(b => b.warehouseId && rights.branches.includes(b.warehouseId)).map(b => b.id);
  return (
    <div className="space-y-4">
      <section className="rounded-xl border p-3">
        <h4 className="mb-1 text-sm font-semibold">الفروع</h4>
        <Hint>من غير تحديد = كل الفروع. لو حددت فرع، يشوف ويسجّل على فرعه بس.</Hint>
        <div className="mt-2 grid grid-cols-3">
          {branches.map(b => <Check key={b.id} label={b.name} checked={rights.branches.includes(b.id)} onChange={() => change({ ...rights, branches: toggle(rights.branches, b.id) })} />)}
        </div>
      </section>
      <section className="rounded-xl border p-3">
        <div className="mb-1 flex items-center gap-2">
          <h4 className="text-sm font-semibold">الدفاتر</h4>
          <span className="text-xs text-muted-foreground">({rights.books.length || "الكل"})</span>
          {ofBranches.length > 0 && <Button variant="outline" className="h-7 text-xs" onClick={() => change({ ...rights, books: [...new Set([...rights.books, ...ofBranches])] })}>علّم دفاتر الفرع</Button>}
          {rights.books.length > 0 && <Button variant="outline" className="h-7 text-xs" onClick={() => change({ ...rights, books: [] })}>كل الدفاتر</Button>}
          <Input className="mr-auto h-7 w-48 text-xs" placeholder="بحث في الدفاتر" value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <Hint>
          الدفتر اللي تعلّمه هنا <b>يبقى للمعلَّمين عليه بس</b>، زي ما تحدده من «حدود الاستخدام» جوه الدفتر، والاتنين بيتجمعوا. غيرهم ما يشوفوهوش.
          من غير تحديد، يشوف الدفاتر المفتوحة للكل في فروعه. ودفتر الفرع بيتسجل فيه من قاعدة بيانات الفرع نفسه بس.
        </Hint>
        <div className="mt-2 grid max-h-56 grid-cols-3 overflow-y-auto">
          {shown.map(b => <Check key={b.id} label={`${b.code} ${b.name}`} checked={rights.books.includes(b.id)} onChange={() => change({ ...rights, books: toggle(rights.books, b.id) })} />)}
        </div>
      </section>
    </div>
  );
}

const Percent = ({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) => (
  <label className="flex items-center gap-2 text-xs">{label}
    <Input type="number" min={0} max={100} className="h-8 w-20 text-xs" value={value} onChange={e => onChange(Math.min(100, Math.max(0, Number(e.target.value) || 0)))} />%
  </label>
);

function SellingTab({ catalog, rights, change, selling }: { catalog: Catalog; selling: boolean; rights: Rights; change: (rights: Rights) => void }) {
  const tier = (index: number, values: Partial<Rights["tiers"][number]>) => change({ ...rights, tiers: rights.tiers.map((t, i) => i === index ? { ...t, ...values } : t) });
  return (
    <div className="space-y-4">
      <section className="rounded-xl border p-3">
        <h4 className="mb-1 text-sm font-semibold">الإجراءات المسموحة</h4>
        <div className="grid grid-cols-2">
          {catalog.actions.filter(a => selling || a.key === "backdate").map(a => <Check key={a.key} label={a.label} checked={(rights.actions as string[]).includes(a.key)} onChange={() => change({ ...rights, actions: toggle(rights.actions as string[], a.key) as Rights["actions"] })} />)}
        </div>
      </section>
      {selling && <section className="space-y-3 rounded-xl border p-3">
        <h4 className="text-sm font-semibold">حدود الخصم</h4>
        <div className="flex flex-wrap gap-6">
          <Percent label="أقصى خصم على الصنف" value={rights.maxLineDiscount} onChange={maxLineDiscount => change({ ...rights, maxLineDiscount })} />
          <Percent label="أقصى خصم على الفاتورة" value={rights.maxDocDiscount} onChange={maxDocDiscount => change({ ...rights, maxDocDiscount })} />
        </div>
        <Hint>0 = ممنوع الخصم، و100 = من غير حد. لو العميل له حد خصم في كارته، يتطبق الأقل.</Hint>
        <div className="flex items-center gap-2">
          <h5 className="text-xs font-semibold">شرائح حسب قيمة الفاتورة</h5>
          <Button variant="outline" className="h-7 text-xs" onClick={() => change({ ...rights, tiers: [...rights.tiers, { minAmount: 1000, maxLineDiscount: rights.maxLineDiscount, maxDocDiscount: rights.maxDocDiscount }] })}>إضافة شريحة</Button>
        </div>
        {rights.tiers.map((t, index) => (
          <div key={index} className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2 text-xs">لما الفاتورة توصل
              <Input type="number" min={0} className="h-8 w-28 text-xs" value={t.minAmount} onChange={e => tier(index, { minAmount: Math.max(0, Number(e.target.value) || 0) })} />
            </label>
            <Percent label="الصنف" value={t.maxLineDiscount} onChange={maxLineDiscount => tier(index, { maxLineDiscount })} />
            <Percent label="الفاتورة" value={t.maxDocDiscount} onChange={maxDocDiscount => tier(index, { maxDocDiscount })} />
            <button className="text-xs text-destructive hover:underline" onClick={() => change({ ...rights, tiers: rights.tiers.filter((_, i) => i !== index) })}>حذف</button>
          </div>
        ))}
      </section>}
    </div>
  );
}

function ApprovalTab({ catalog, rights, change }: { catalog: Catalog; rights: Rights; change: (rights: Rights) => void }) {
  if (!catalog.screens.some(s => s.approvable)) return <NoApps />;
  return (
    <div className="space-y-3">
      <Hint>
        المستند المعلَّم يتحفظ «بانتظار الاعتماد»، ولا يأثر على الحسابات ولا المخزون لحد ما حد معاه صلاحية «اعتماد وترحيل» للشاشة دي يعتمده من شاشة الاعتمادات. لو رفضه يرجع لصاحبه بالسبب.
        محدش يعتمد مستنده بنفسه. وفاتورة المبيعات ومردودها وإشعاراتها بتأثر فورًا لأنها اتسلمت للعميل، واللي بيستنى ترحيلها بس.
      </Hint>
      <label className="flex items-center gap-2 text-xs">يحتاج اعتماد من مبلغ
        <Input type="number" min={0} className="h-8 w-32 text-xs" value={rights.approvalFrom} onChange={e => change({ ...rights, approvalFrom: Math.max(0, Number(e.target.value) || 0) })} />
        <span className="text-muted-foreground">بالعملة الأساسية. 0 = كل المبالغ</span>
      </label>
      <div className="grid grid-cols-2 rounded-xl border p-3">
        {catalog.screens.filter(s => s.approvable).map(s => (
          <Check key={s.key} label={`${s.label}: يستنى اعتماد`} checked={(rights.approval as string[]).includes(s.key)}
            onChange={() => change({ ...rights, approval: toggle(rights.approval as string[], s.key) as Rights["approval"] })} />
        ))}
      </div>
    </div>
  );
}

function FieldsTab({ catalog, rights, change, personal }: { catalog: Catalog; rights: Rights; change: (rights: Rights) => void; personal: boolean }) {
  const sections = [...new Set(catalog.fields.map(f => f.section))];
  if (!sections.length) return <NoApps />;
  return (
    <div className="space-y-3">
      <Hint>المعلَّم ظاهر. شيل العلامة عن اللي عايزه يختفي. {personal ? "بيختفي عنه هو، حتى لو مجموعته بتشوفه." : "لو المستخدم في أكتر من مجموعة، بيختفي لما كلهم يخفوه."}</Hint>
      {sections.map(section => (
        <section key={section} className="rounded-xl border p-3">
          <h4 className="mb-1 text-sm font-semibold">{section}</h4>
          <div className="grid grid-cols-2">
            {catalog.fields.filter(f => f.section === section).map(f => (
              <Check key={f.key} label={f.label} checked={!(rights.hidden as string[]).includes(f.key)} onChange={() => change({ ...rights, hidden: toggle(rights.hidden as string[], f.key) as Rights["hidden"] })} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function RightsWindow({ target, targets, catalog, onClose }: { target: Target; targets: Target[]; catalog: Catalog; onClose: () => void }) {
  const utils = trpc.useUtils();
  const id = { kind: target.kind, id: target.id };
  const { data, error } = trpc.permissions.get.useQuery(id, { staleTime: 0, refetchOnWindowFocus: false });
  const [edited, setEdited] = useState<Rights | null>(null);
  const stored = useMemo(() => data?.rights ? { ...EMPTY, ...data.rights } as Rights : EMPTY, [data?.rights]);
  const rights = edited ?? stored;
  const inherited = (data?.inherited ?? {}) as Rights["screens"];
  // The other tabs show only what is open in the apps tab.
  const open = { ...catalog, screens: catalog.screens.filter(s => isOpen(rights, inherited, s.key as ScreenKey)) };
  const inApps = (...apps: string[]) => open.screens.some(s => apps.includes(s.section));
  const fieldApps: Record<string, string[]> = { "الفواتير": ["المبيعات", "المشتريات"], "كارت الصنف": ["المبيعات", "المشتريات", "المخزون", "التقارير"], "كارت العميل": ["المبيعات"] };
  const fields = { ...open, fields: catalog.fields.filter(f => inApps(...(fieldApps[f.section] ?? []))) };
  const dirty = edited !== null && JSON.stringify(edited) !== JSON.stringify(stored);
  const done = (message: string) => ({
    onSuccess: async () => { toast.success(message); await utils.permissions.invalidate(); setEdited(null); },
    onError: (e: { message: string }) => { toast.error(e.message); },
  });
  const save = trpc.permissions.save.useMutation(done("تم حفظ الصلاحيات"));
  const clear = trpc.permissions.clear.useMutation(done("رجعت للصلاحيات الافتراضية"));
  const close = () => { if (!dirty || window.confirm("فيه تعديلات مش محفوظة. تقفل من غير حفظ؟")) onClose(); };
  const copy = async (value: string) => {
    const template = catalog.templates.find(t => t.key === value);
    if (template) { setEdited(template.rights); return; }
    const other = targets.find(t => `${t.kind}:${t.id}` === value);
    if (!other) return;
    const from = await utils.permissions.get.fetch({ kind: other.kind, id: other.id });
    // Taking a screen away belongs to one user; a group just does not give it.
    const copied = { ...EMPTY, ...(from.rights ?? from.effective ?? {}) } as Rights;
    setEdited(target.kind === "user" ? copied : { ...copied, off: [] });
  };
  return (
    <DesktopWorkWindow title={`صلاحيات ${target.kind === "group" ? "مجموعة" : "المستخدم"}: ${target.name}`} preset="standard" defaultSize={{ width: 1080, height: 650 }}
      autoMaximize={false} fitMode="clamp" minWidth={900} minHeight={500} widthPad={40} heightPad={32} onClose={close}>
      <div className="flex min-h-0 flex-1 flex-col" dir="rtl">
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2">
          <Button className="h-8 text-xs" disabled={!data || !dirty || save.isPending} onClick={() => save.mutate({ ...id, rights })}>{save.isPending ? "جاري الحفظ..." : "حفظ الصلاحيات"}</Button>
          <select aria-label="انسخ من" className="h-8 rounded-md border border-input bg-background px-2 text-xs" value="" onChange={e => void copy(e.target.value)}>
            <option value="">ابدأ من / انسخ من...</option>
            <optgroup label="جاهزة">{catalog.templates.map(t => <option key={t.key} value={t.key}>{t.label}</option>)}</optgroup>
            <optgroup label="مجموعة أو مستخدم">{targets.filter(t => t.configured && t !== target).map(t => <option key={`${t.kind}:${t.id}`} value={`${t.kind}:${t.id}`}>{t.name}</option>)}</optgroup>
          </select>
          {data?.rights && <Button variant="outline" className="h-8 text-xs" disabled={clear.isPending} onClick={() => { if (window.confirm("مسح الصلاحيات دي والرجوع للافتراضي؟")) clear.mutate(id); }}>مسح</Button>}
          {dirty && <span className="text-xs text-amber-700">● تعديلات غير محفوظة</span>}
        </div>
        <div className="shrink-0 space-y-1 px-4 pt-2 text-xs">
          {error && <p className="text-destructive">{error.message}</p>}
          {data?.isAdmin && <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">ده مدير نظام: معاه كل الصلاحيات، والقيود هنا مش بتتطبق عليه. عشان تقيّده غيّر دوره من شاشة المستخدمين.</p>}
          {target.kind === "user" && data && !data.isAdmin && <Hint>اللي تعلّمه هنا <b>بيتضاف</b> على صلاحيات مجموعاته، واللي تشيله من «التطبيقات» يتقفل عليه هو{data.groups.length ? ` (${data.groups.join("، ")})` : ""}. {data.groups.length ? "" : "هو مش في أي مجموعة، فبياخد صلاحيات دوره."}</Hint>}
          {target.kind === "group" && data && !data.rights && <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900">المجموعة لسه مالهاش صلاحيات، وأعضاؤها ماشيين على دور كل واحد. ابدأ من شكل جاهز فوق وعدّل عليه.</p>}
        </div>
        {!data ? <p className="p-6 text-center text-xs text-muted-foreground">{error ? "" : "جاري التحميل..."}</p> : (
          <Tabs defaultValue="apps" dir="rtl" className="flex min-h-0 flex-1 flex-col px-4 py-2">
            <TabsList className="shrink-0 self-start">
              <TabsTrigger value="apps">التطبيقات</TabsTrigger>
              <TabsTrigger value="screens">الشاشات</TabsTrigger>
              <TabsTrigger value="scope">الفروع والدفاتر</TabsTrigger>
              <TabsTrigger value="selling">الإجراءات والخصومات</TabsTrigger>
              <TabsTrigger value="approval">الاعتمادات</TabsTrigger>
              <TabsTrigger value="fields">إخفاء الحقول</TabsTrigger>
            </TabsList>
            <div className="min-h-0 flex-1 overflow-y-auto py-2">
              <TabsContent value="apps" className="m-0"><AppsTab catalog={catalog} rights={rights} change={setEdited} inherited={inherited} stored={stored} personal={target.kind === "user"} /></TabsContent>
              <TabsContent value="screens" className="m-0"><ScreensTab catalog={open} rights={rights} change={setEdited} inherited={inherited} /></TabsContent>
              <TabsContent value="scope" className="m-0"><ScopeTab rights={rights} change={setEdited} /></TabsContent>
              <TabsContent value="selling" className="m-0">{open.screens.length ? <SellingTab catalog={catalog} selling={inApps("المبيعات")} rights={rights} change={setEdited} /> : <NoApps />}</TabsContent>
              <TabsContent value="approval" className="m-0"><ApprovalTab catalog={open} rights={rights} change={setEdited} /></TabsContent>
              <TabsContent value="fields" className="m-0"><FieldsTab catalog={fields} rights={rights} change={setEdited} personal={target.kind === "user"} /></TabsContent>
            </div>
          </Tabs>
        )}
      </div>
    </DesktopWorkWindow>
  );
}

/** Choose a group or a user, then what they may do. */
export default function PermissionsPage() {
  const { data: targets, error } = trpc.permissions.targets.useQuery(undefined, { staleTime: 0 });
  const { data: catalog } = trpc.permissions.catalog.useQuery();
  const [open, setOpen] = useState<Target | null>(null);
  if (error) return <p className="text-sm text-destructive">{error.message}</p>;
  if (!targets || !catalog) return <p className="text-sm text-muted-foreground">جاري التحميل...</p>;
  const cards = (kind: Target["kind"], title: string, empty: string) => {
    const rows = targets.filter(t => t.kind === kind);
    return (
      <section className="space-y-2">
        <h4 className="text-xs font-semibold text-muted-foreground">{title}</h4>
        {!rows.length && <p className="text-sm text-muted-foreground">{empty}</p>}
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
          {rows.map(t => (
            <button key={t.id} type="button" onClick={() => setOpen(t)} className="flex items-center gap-3 rounded-lg border border-border bg-card p-3 text-right transition-all hover:border-primary/40 hover:shadow-md">
              {kind === "group" ? <Shield className="h-4 w-4 shrink-0 text-purple-500" /> : <User className="h-4 w-4 shrink-0 text-primary" />}
              <span className="min-w-0 flex-1 truncate text-sm font-semibold">{t.name}</span>
              <span className={`text-[11px] ${t.isAdmin ? "text-amber-700" : t.configured ? "text-emerald-700" : "text-muted-foreground"}`}>
                {t.isAdmin ? "مدير: كل الصلاحيات" : t.configured ? "محددة" : kind === "group" ? "لسه ما اتحددتش" : "من مجموعته أو دوره"}
              </span>
            </button>
          ))}
        </div>
      </section>
    );
  };
  return (
    <div className="space-y-5" dir="rtl">
      <div>
        <h3 className="text-sm font-semibold">الصلاحيات</h3>
        <Hint>حدد صلاحيات المجموعة، وكل اللي فيها ياخدوها. ولو مستخدم محتاج حاجة زيادة، افتحه وضيفها له لوحده.</Hint>
      </div>
      {cards("group", "المجموعات", "لا توجد مجموعات. ضيفها من شاشة «مجموعات المستخدمين».")}
      {cards("user", "المستخدمين", "")}
      {open && <RightsWindow key={`${open.kind}:${open.id}`} target={open} targets={targets} catalog={catalog} onClose={() => setOpen(null)} />}
    </div>
  );
}
