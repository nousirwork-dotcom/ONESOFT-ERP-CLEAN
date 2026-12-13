import { Children, isValidElement, useEffect, useRef, useState, type ElementType, type FormEvent, type ReactElement, type ReactNode } from "react";
import { UnifiedBottomToolbar } from "@/components/unified-toolbar/UnifiedBottomToolbar";
import type { ToolbarActionMap } from "@/components/unified-toolbar/toolbar.types";
import { UnsavedChangesDialog } from "./UnsavedChangesDialog";
import { ChevronDown, X } from "lucide-react";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { Input } from "@/core/ui/input";

/**
 * Stepping to another record swaps the window for the next one's: while it does, windows neither
 * fade nor zoom, so the swap is not seen as a close and an open.
 */
let steppingTimer: ReturnType<typeof setTimeout> | undefined;
/** The tab a window was on, so the next record opens on it too. */
const lastTab = new Map<string, string>(); let steppedAt = 0;
function stepping() {
  steppedAt = Date.now();
  document.body.classList.add("form-stepping"); clearTimeout(steppingTimer);
  steppingTimer = setTimeout(() => document.body.classList.remove("form-stepping"), 800);
}

/** The records a window can step through, in the order of the list it was opened from. */
export type FormRecords = { ids: number[]; current?: number | null; onOpen: (id: number) => void };

/**
 * The form window: a title with its icon, sections that scroll, and the program's
 * command bar at the bottom: save, new, delete, the record arrows, print and exit.
 */
export function FormWindow({ icon: Icon, title, hint, saving, disabled, submitLabel = "حفظ", wide, footer, records, dirty: unsaved, onTab, onNew, onDelete, onPrint, onDuplicate, onClose, onSubmit, children }: {
  icon: ElementType; title: string; hint?: string; saving: boolean; disabled?: boolean; submitLabel?: string; /** For tabs and tables, at one height whatever is in them. */ wide?: boolean;
  /** Above the command bar. */ footer?: ReactNode; records?: FormRecords; /** The page knows better than the fields whether something is unsaved. */ dirty?: boolean; /** The tab in front, as it changes. */ onTab?: (id: string) => void; onNew?: () => void; onDelete?: () => void; onPrint?: () => void; /** «نسخة»: the record shown, as a new one to change and save. */ onDuplicate?: () => void;
  onClose: () => void; onSubmit: () => void; children: ReactNode;
}) {
  const form = useRef<HTMLFormElement>(null); const body = useRef<HTMLDivElement>(null);
  const tabs = Children.toArray(children).filter((c): c is ReactElement<FormTabProps> => isValidElement(c) && c.type === FormTab);
  const tabsKey = tabs.map((t) => t.props.id).join("|");
  const [tab, setTab] = useState(() => (Date.now() - steppedAt < 1500 && tabs.some((t) => t.props.id === lastTab.get(tabsKey)) ? lastTab.get(tabsKey)! : tabs[0]?.props.id ?? ""));
  const choose = (id: string) => { setTab(id); lastTab.set(tabsKey, id); onTab?.(id); body.current?.scrollTo(0, 0); };
  /** A required field left empty on a tab not in front: that tab comes forward, and the field is pointed out. */
  const onInvalid = (e: FormEvent<HTMLFormElement>) => {
    const panel = (e.target as HTMLElement).closest<HTMLElement>("[data-form-tab]"); const id = panel?.dataset.formTab;
    if (!id || id === tab) return;
    choose(id); setTimeout(() => form.current?.reportValidity(), 0);
  };
  const [dirty, setDirty] = useState(false);
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  // A record opened in this window starts clean.
  useEffect(() => setDirty(false), [records?.current]);
  const away = (go: () => void) => (unsaved ?? dirty ? setLeaving(() => go) : go());
  const ids = records?.ids ?? []; const at = records?.current != null ? ids.indexOf(records.current) : -1;
  const step = (index: number) => { const id = ids[index]; if (id != null && records) away(() => { stepping(); records.onOpen(id); }); };
  const noRecords = "لا توجد سجلات للتنقل بينها";
  const nav = (enabled: boolean, onClick: () => void, reason: string) => ({ supported: !!records, stateEnabled: enabled && !saving, disabledReason: records ? reason : noRecords, onClick });
  const actions: ToolbarActionMap = {
    save: { stateEnabled: !saving && !disabled, loading: saving, disabledReason: disabled ? "السجل لا يقبل التعديل" : undefined, onClick: () => form.current?.requestSubmit() },
    ...(onNew && { new: { stateEnabled: !saving, onClick: () => away(onNew) } }),
    ...(onDelete && { delete: { stateEnabled: !saving && !!records?.current, disabledReason: "لم يُحفظ السجل بعد", onClick: onDelete } }),
    first: nav(at !== 0 && ids.length > 0, () => step(0), "هذا أول سجل"),
    previous: nav(at > 0 || (at < 0 && ids.length > 0), () => step(at < 0 ? ids.length - 1 : at - 1), "هذا أول سجل"),
    next: nav(at >= 0 && at < ids.length - 1, () => step(at + 1), "هذا آخر سجل"),
    last: nav(at !== ids.length - 1 && ids.length > 0, () => step(ids.length - 1), "هذا آخر سجل"),
    ...(onPrint && { print: { stateEnabled: !saving, onClick: onPrint } }),
    ...(onDuplicate && { duplicate: { stateEnabled: !saving && !!records?.current, disabledReason: "لم يُحفظ السجل بعد", onClick: onDuplicate } }),
    exit: { stateEnabled: !saving, onClick: () => away(onClose) },
  };
  return (
    <Dialog open onOpenChange={open => { if (!open && !saving) away(onClose); }}>
      <DialogContent dir="rtl" showCloseButton={false} className={`${wide ? "w-[960px]" : "w-[820px]"} max-w-[calc(100vw-32px)] overflow-hidden rounded-2xl border-border bg-card p-0 shadow-2xl`}>
        <div className={`flex max-h-[min(var(--window-max-h),calc(100vh-120px))] flex-col ${wide ? "h-[620px]" : ""}`}>
          <DialogHeader className="shrink-0 border-b px-6 py-4 text-right">
            <div className="flex items-center justify-between gap-4">
              <FormTitle icon={Icon} title={<DialogTitle className="text-xl">{title}</DialogTitle>} hint={hint} />
              <Button type="button" variant="ghost" size="icon" aria-label="إغلاق" className="shrink-0 text-muted-foreground hover:text-foreground" onClick={() => away(onClose)}><X className="h-4 w-4" /></Button>
            </div>
          </DialogHeader>
          {/* Windows opened from this one submit their own form only. */}
          <form ref={form} className="flex min-h-0 flex-1 flex-col" onInvalidCapture={onInvalid} onChange={() => setDirty(true)} onSubmit={e => { e.preventDefault(); e.stopPropagation(); if (saving || disabled) return; setDirty(false); onSubmit(); }}>
            {tabs.length > 0 && (
              <div role="tablist" aria-label={title} className="flex shrink-0 gap-1 overflow-x-auto overflow-y-hidden border-b bg-muted/30 px-4 pt-2 [scrollbar-width:none]">
                {tabs.map((t) => <button key={t.props.id} type="button" role="tab" id={`tab-${t.props.id}`} aria-selected={tab === t.props.id} aria-controls={`panel-${t.props.id}`}
                  onClick={() => choose(t.props.id)} className={`-mb-px whitespace-nowrap rounded-t-lg border px-4 py-2 text-sm ${tab === t.props.id ? "border-border border-b-card bg-card font-semibold text-foreground" : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground"}`}>{t.props.label}</button>)}
              </div>
            )}
            <div ref={body} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">{tabs.length > 0 ? tabs.map((t) => (
              <div key={t.props.id} role="tabpanel" id={`panel-${t.props.id}`} aria-labelledby={`tab-${t.props.id}`} data-form-tab={t.props.id} hidden={tab !== t.props.id} className="space-y-4">{t.props.children}</div>
            )) : children}</div>
            {footer && <div className="flex shrink-0 flex-wrap items-center gap-2 border-t px-6 py-2">{footer}</div>}
            <div className="shrink-0 overflow-x-auto border-t bg-muted/30 px-2 py-1.5" title={submitLabel === "حفظ" ? undefined : `حفظ: ${submitLabel}`}>
              <UnifiedBottomToolbar compact actions={actions} activeAction={saving ? "save" : undefined} />
            </div>
          </form>
        </div>
      </DialogContent>
      <UnsavedChangesDialog open={!!leaving} onDiscard={() => { const go = leaving; setLeaving(null); setDirty(false); go?.(); }} onCancel={() => setLeaving(null)}
        onSave={disabled ? undefined : () => { setLeaving(null); form.current?.requestSubmit(); }} />
    </Dialog>
  );
}

type FormTabProps = { id: string; label: string; children: ReactNode };
/** A tab of a form window: give the window several, each with its sections, in place of one long page. */
export function FormTab(props: FormTabProps) { return <>{props.children}</>; }

export const FormTitle = ({ icon: Icon, title, hint }: { icon: ElementType; title: ReactNode; hint?: string }) => (
  <div className="flex items-center gap-3">
    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Icon className="h-5 w-5" /></div>
    <div>{title}{hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}</div>
  </div>
);

/** The same look for a form that is a page of its own. */
export function FormPage({ icon, title, hint, saving, disabled, onSubmit, children }: {
  icon: ElementType; title: string; hint?: string; saving: boolean; disabled?: boolean; onSubmit: () => void; children: ReactNode;
}) {
  return (
    <form dir="rtl" className="mx-auto w-full max-w-4xl overflow-clip rounded-2xl border border-border bg-card shadow-lg" onSubmit={e => { e.preventDefault(); onSubmit(); }}>
      <div className="border-b px-6 py-4"><FormTitle icon={icon} title={<h2 className="text-xl font-semibold leading-none">{title}</h2>} hint={hint} /></div>
      <div className="space-y-4 px-6 py-5">{children}</div>
      <div className="sticky bottom-0 border-t bg-card px-6 py-4"><Button type="submit" disabled={saving || disabled}>{saving ? "جاري الحفظ..." : "حفظ"}</Button></div>
    </form>
  );
}

export function FormSection({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section data-ui="card" className="rounded-2xl border bg-muted/20 p-4">
      <div className="mb-3">
        <h3 className="text-sm font-semibold">{title}</h3>
        {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
      </div>
      <div className="grid grid-cols-2 items-start gap-4">{children}</div>
    </section>
  );
}

export function ListTable({ heads, empty, children }: { heads: string[]; empty?: string | false; children: ReactNode }) {
  return (
    <div data-ui="list" className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full text-xs">
        <thead className="bg-muted/40"><tr data-ui="grid-head">{heads.map((head, i) => <th key={i} className="p-2 text-right">{head}</th>)}</tr></thead>
        <tbody className="[&>tr:nth-child(even)]:bg-gray-100/70 dark:[&>tr:nth-child(even)]:bg-white/5">{empty ? <tr><td colSpan={heads.length} className="p-8 text-center text-muted-foreground">{empty}</td></tr> : children}</tbody>
      </table>
    </div>
  );
}

type Option = { id: number; name: string };
const SHOWN = 300;

/** The list in its own window: search, tick, tick all that the search found. */
function PickWindow({ label, options, value, onDone, onClose }: { label: string; options: Option[]; value: number[]; onDone: (value: number[]) => void; onClose: () => void }) {
  const [chosen, setChosen] = useState(() => new Set(value));
  const [search, setSearch] = useState("");
  const found = options.filter(o => o.name.toLowerCase().includes(search.trim().toLowerCase()));
  const all = found.length > 0 && found.every(o => chosen.has(o.id));
  const tick = (ids: number[], on: boolean) => setChosen(current => { const next = new Set(current); ids.forEach(id => (on ? next.add(id) : next.delete(id))); return next; });
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent dir="rtl" showCloseButton={false} className="flex max-h-[80vh] w-[520px] rounded-2xl bg-card p-6 max-w-[calc(100vw-32px)] flex-col gap-3 sm:max-w-[520px]">
        <DialogHeader><DialogTitle className="text-base">{label}</DialogTitle></DialogHeader>
        <Input autoFocus aria-label={`بحث في ${label}`} placeholder="بحث..." value={search} onChange={e => setSearch(e.target.value)} />
        <label className="flex cursor-pointer items-center gap-2 border-b pb-2 text-sm font-semibold">
          <input type="checkbox" checked={all} disabled={!found.length} onChange={() => tick(found.map(o => o.id), !all)} />
          {search.trim() ? "تحديد كل نتائج البحث" : "تحديد الكل"} <span className="mr-auto text-xs font-normal text-muted-foreground">{chosen.size} من {options.length}</span>
        </label>
        <div className="min-h-24 flex-1 overflow-y-auto">
          {found.slice(0, SHOWN).map(o => (
            <label key={o.id} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1.5 text-sm hover:bg-muted/50"><input type="checkbox" checked={chosen.has(o.id)} onChange={e => tick([o.id], e.target.checked)} />{o.name}</label>
          ))}
          {found.length > SHOWN && <p className="p-2 text-xs text-muted-foreground">و{found.length - SHOWN} أخرى. استخدم البحث للوصول إليها.</p>}
          {!found.length && <p className="p-4 text-center text-xs text-muted-foreground">{options.length ? "لا توجد نتائج" : "القائمة فارغة"}</p>}
        </div>
        <div className="flex gap-2"><Button type="button" onClick={() => onDone([...chosen])}>تم</Button><Button type="button" variant="outline" onClick={onClose}>إلغاء</Button></div>
      </DialogContent>
    </Dialog>
  );
}

/** Choose several from a window; the chosen show as removable chips. */
export function ListPicker({ label, empty, options, value, onChange }: { label: string; empty: string; options: Option[]; value: number[]; onChange: (value: number[]) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-1.5 text-sm">
      <span>{label}</span>
      <button type="button" aria-label={label} aria-haspopup="dialog" className="flex h-10 w-full items-center justify-between rounded-md border border-input bg-background px-3 text-sm" onClick={() => setOpen(true)}>
        <span className={value.length ? "" : "text-muted-foreground"}>{value.length ? `${value.length} محدد` : empty}</span><ChevronDown className="h-4 w-4 opacity-60" />
      </button>
      {value.length > 0 && (
        <div className="flex max-h-20 flex-wrap gap-1 overflow-y-auto text-xs">
          {value.slice(0, 50).map(id => {
            const name = options.find(o => o.id === id)?.name ?? `#${id}`;
            return <button key={id} type="button" aria-label={`إزالة ${name}`} className="flex items-center gap-1 rounded-full border bg-background px-2 py-0.5" onClick={() => onChange(value.filter(x => x !== id))}>{name}<X className="h-3 w-3" /></button>;
          })}
          {value.length > 50 && <span className="px-2 py-0.5 text-muted-foreground">و{value.length - 50} أخرى</span>}
        </div>
      )}
      {open && <PickWindow label={label} options={options} value={value} onClose={() => setOpen(false)} onDone={next => { onChange(next); setOpen(false); }} />}
    </div>
  );
}
