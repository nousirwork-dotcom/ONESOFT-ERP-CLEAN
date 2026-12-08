import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, X } from "lucide-react";
import { Button } from "@/core/ui/button";

export const FIELD = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";
export const money = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const when = (at: Date | string | null) => (at ? new Date(at).toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(",", "") : "");
export const today = () => new Date().toLocaleDateString("en-CA");
// crypto.randomUUID is only there on https and localhost; tills also open by the server's address.
export const newUuid = () => { const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128; return [...b].map(x => x.toString(16).padStart(2, "0")).join("").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5"); };

/** A window over the point of sale. */
export function Box({ title, wide, onClose, children, foot }: { title: string; wide?: boolean; onClose: () => void; children: ReactNode; foot?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const before = document.activeElement as HTMLElement | null; if (!box.current?.contains(document.activeElement)) box.current?.focus(); return () => before?.focus?.(); }, []);
  return (
    <div className="fixed inset-x-0 bottom-0 top-[var(--titlebar-h)] z-[9000] flex items-center justify-center bg-black/40 p-4" onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} dir="rtl" className={`flex max-h-full w-full flex-col rounded-2xl bg-card shadow-2xl outline-none ${wide ? "max-w-5xl" : "max-w-lg"}`}>
        <div className="flex items-center border-b px-5 py-3"><h2 className="flex-1 text-base font-semibold">{title}</h2><Button type="button" size="icon" variant="ghost" aria-label="إغلاق" onClick={onClose}><X className="h-5 w-5" /></Button></div>
        <div className="flex-1 space-y-4 overflow-auto p-5">{children}</div>{foot && <div className="flex flex-wrap gap-2 border-t px-5 py-3">{foot}</div>}
      </div>
    </div>);
}
export function Table({ head, rows, empty = "لا توجد بيانات" }: { head: string[]; rows: ReactNode[][]; empty?: string }) {
  return <div className="overflow-auto rounded-xl border bg-card"><table className="w-full text-sm"><thead className="bg-muted/60"><tr>{head.map((one, i) => <th key={i} className="whitespace-nowrap px-3 py-2 text-right font-semibold">{one}</th>)}</tr></thead><tbody>{rows.map((row, i) => <tr key={i} className="border-t">{row.map((cell, x) => <td key={x} className="px-3 py-2">{cell}</td>)}</tr>)}{!rows.length && <tr><td colSpan={head.length} className="p-8 text-center text-muted-foreground">{empty}</td></tr>}</tbody></table></div>;
}

let unsaved = false;
/** Marks a form here as changed, for the menu that would leave it. */
export function useUnsaved(on: boolean) { useEffect(() => { unsaved = on; return () => { unsaved = false; }; }, [on]); }
export const mayLeave = () => !unsaved || window.confirm("توجد تعديلات غير محفوظة. هل تريد المتابعة دون حفظ؟");

export type MenuItem = { label: string; on?: boolean; run: () => void };
/** A heading of the top bar. Its list opens under it when it is touched or pressed. */
export function NavMenu({ label, on, items }: { label: string; on: boolean; items: MenuItem[] }) {
  const [open, setOpen] = useState(false); const box = useRef<HTMLDivElement>(null); const later = useRef<ReturnType<typeof setTimeout>>(undefined); const show = () => { clearTimeout(later.current); setOpen(true); }; useEffect(() => () => clearTimeout(later.current), []);
  useEffect(() => { if (!open) return; const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); }; document.addEventListener("pointerdown", away); return () => document.removeEventListener("pointerdown", away); }, [open]);
  const step = (by: number) => { const all = [...(box.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])]; const at = all.indexOf(document.activeElement as HTMLElement); all[(at + by + all.length) % all.length]?.focus(); };
  return <div ref={box} className="relative" onPointerEnter={e => { if (e.pointerType === "mouse") show(); }} onPointerLeave={e => { if (e.pointerType === "mouse") later.current = setTimeout(() => setOpen(false), 200); }} onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); }} onKeyDown={e => { if (e.key === "Escape" && open) { setOpen(false); box.current?.querySelector("button")?.focus(); } else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (open) step(e.key === "ArrowDown" ? 1 : -1); else { show(); setTimeout(() => step(1)); } } }}>
    <Button type="button" variant="ghost" aria-haspopup="menu" aria-expanded={open} aria-current={on ? "page" : undefined} className={`!text-white hover:bg-white/15 ${on ? "bg-white/20" : ""}`} onClick={show}>{label}<ChevronDown className="mr-1 h-4 w-4" /></Button>
    {open && <div className="absolute right-0 top-full z-50 pt-1"><div role="menu" aria-label={label} className="min-w-52 overflow-hidden rounded-xl border bg-background py-1 text-card-foreground shadow-xl">{items.map(item => <button key={item.label} type="button" role="menuitem" className={`block w-full border-b border-border/60 px-4 py-2.5 text-right text-sm last:border-b-0 hover:bg-muted focus-visible:bg-muted focus-visible:outline-none ${item.on ? "font-semibold text-primary" : ""}`} onClick={() => { setOpen(false); item.run(); }}>{item.label}</button>)}</div></div>}
  </div>;
}
