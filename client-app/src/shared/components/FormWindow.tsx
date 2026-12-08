import { useState, type ElementType, type ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "@/core/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/core/ui/dialog";
import { Input } from "@/core/ui/input";

/** The settings form window: a title with its icon, sections that scroll, and save at the bottom. */
export function FormWindow({ icon: Icon, title, hint, saving, onClose, onSubmit, children }: {
  icon: ElementType; title: string; hint?: string; saving: boolean; onClose: () => void; onSubmit: () => void; children: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={open => { if (!open && !saving) onClose(); }}>
      <DialogContent dir="rtl" showCloseButton={false} className="w-[720px] max-w-[calc(100vw-32px)] overflow-hidden rounded-2xl border-border bg-card p-0 shadow-2xl sm:max-w-[720px]">
        <div className="flex max-h-[calc(100vh-32px)] flex-col">
          <DialogHeader className="shrink-0 border-b px-6 py-4 text-right">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary"><Icon className="h-5 w-5" /></div>
                <div>
                  <DialogTitle className="text-xl">{title}</DialogTitle>
                  {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
                </div>
              </div>
              <Button type="button" variant="ghost" size="icon" aria-label="إغلاق" className="shrink-0 text-muted-foreground hover:text-foreground" onClick={onClose}><X className="h-4 w-4" /></Button>
            </div>
          </DialogHeader>
          <form className="flex min-h-0 flex-col" onSubmit={e => { e.preventDefault(); onSubmit(); }}>
            <div className="min-h-0 space-y-4 overflow-y-auto px-6 py-5">{children}</div>
            <div className="flex shrink-0 gap-2 border-t px-6 py-4">
              <Button type="submit" disabled={saving}>{saving ? "جاري الحفظ..." : "حفظ"}</Button>
              <Button type="button" variant="outline" disabled={saving} onClick={onClose}>إلغاء</Button>
            </div>
          </form>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function FormSection({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border bg-muted/20 p-4">
      <div className="mb-3">
        <h3 className="text-sm font-semibold">{title}</h3>
        {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
      </div>
      <div className="grid grid-cols-2 items-start gap-4">{children}</div>
    </section>
  );
}

/** Choose several: the list opens under the field and narrows while typing; the chosen show as removable chips. */
export function ListPicker({ label, empty, options, value, onChange }: { label: string; empty: string; options: Array<{ id: number; name: string }>; value: number[]; onChange: (value: number[]) => void }) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const found = open ? options.filter(o => !value.includes(o.id) && o.name.toLowerCase().includes(search.trim().toLowerCase())).slice(0, 100) : [];
  const add = (id: number) => { onChange([...value, id]); setSearch(""); };
  return (
    <div className="space-y-1.5 text-sm">
      <span>{label}</span>
      {value.length > 0 && (
        <div className="flex max-h-20 flex-wrap gap-1 overflow-y-auto text-xs">
          {value.map(id => {
            const name = options.find(o => o.id === id)?.name ?? `#${id}`;
            return <button key={id} type="button" aria-label={`شيل ${name}`} className="flex items-center gap-1 rounded-full border bg-background px-2 py-0.5" onClick={() => onChange(value.filter(x => x !== id))}>{name}<X className="h-3 w-3" /></button>;
          })}
        </div>
      )}
      <Input aria-label={label} placeholder={value.length ? "ضيف كمان ▾" : `${empty} ▾`} value={search} onChange={e => { setSearch(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onBlur={() => setOpen(false)}
        onKeyDown={e => {
          if (e.key === "Enter") { e.preventDefault(); if (search.trim() && found[0]) add(found[0].id); }
          if (e.key === "Escape" && open) { e.stopPropagation(); e.nativeEvent.stopImmediatePropagation(); setOpen(false); }
        }} />
      {open && (
        // Part of the page, so the window never cuts it; choosing keeps the field focused for the next.
        <div className="max-h-40 overflow-y-auto rounded-md border bg-popover text-xs shadow-sm" onMouseDown={e => e.preventDefault()}>
          {found.map(o => <button key={o.id} type="button" className="block w-full px-3 py-2 text-right hover:bg-accent" onClick={() => add(o.id)}>{o.name}</button>)}
          {!found.length && <p className="px-3 py-2 text-muted-foreground">{!options.length ? "القائمة فاضية" : search.trim() ? "مفيش نتيجة" : "كلهم متضافين"}</p>}
        </div>
      )}
    </div>
  );
}
