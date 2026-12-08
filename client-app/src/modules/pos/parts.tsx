import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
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
